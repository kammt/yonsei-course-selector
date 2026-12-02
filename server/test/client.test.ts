import { describe, expect, it } from 'vitest';
import { Semaphore, YonseiClient, YonseiError, buildBody, encodeData } from '../src/yonsei/client.ts';
import { SLOW_SEARCH_TIMEOUT_MS, YonseiApi } from '../src/yonsei/api.ts';
import { MENU_ID, PGM_ID, aesDecrypt } from '../src/yonsei/crypto.ts';

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: URLSearchParams | null;
}

type Responder = (request: Recorded, index: number) => Response | Promise<Response>;

const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });
const page = (cookies = ['JSESSIONID=abc; Path=/; HttpOnly', 'WMONID=xyz; Path=/']) => {
  const headers = new Headers({ 'Content-Type': 'text/html' });
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response('<html></html>', { headers });
};

function mockFetch(responder: Responder) {
  const requests: Recorded[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const request: Recorded = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: init?.body instanceof URLSearchParams ? init.body : null,
    };
    requests.push(request);
    return responder(request, requests.length - 1);
  }) as typeof fetch;
  return { fetchImpl, requests };
}

const isBootstrap = (r: Recorded) => r.method === 'GET' && r.url.includes('initExtPageWork.do');
const isClock = (r: Recorded) => r.url.endsWith('findCurrTimeMillis.do');

/** A healthy fake Yonsei. */
const healthy = (answer: unknown = { ok: true }, serverTime = 1_800_000_000_000): Responder => (request) => {
  if (isBootstrap(request)) return page();
  if (isClock(request)) return json({ _METADATA_: { curr: serverTime, success: true } });
  return json(answer);
};

const client = (fetchImpl: typeof fetch, extra = {}) => new YonseiClient({ fetch: fetchImpl, backoffMs: 1, ...extra });

describe('form encoding', () => {
  it('encodes a data map and a data set like eXBuilder6', () => {
    expect(encodeData({ a: '1', b: '' }, 'dmCond')).toEqual([
      ['@d1#a', '1'],
      ['@d1#b', ''],
      ['@d#', '@d1#'],
      ['@d1#', 'dmCond'],
      ['@d1#tp', 'dm'],
    ]);
    expect(encodeData({ cmmnCd: 'SLES0880' }, 'dsCommExbuilderCodeParam', 'ds').at(-1)).toEqual(['@d1#tp', 'ds']);
  });

  it('prepends _menuId, _menuNm and _pgmId', () => {
    const body = buildBody([['x', 'y']]);
    expect([...body.entries()]).toEqual([
      ['_menuId', MENU_ID],
      ['_menuNm', ''],
      ['_pgmId', PGM_ID],
      ['x', 'y'],
    ]);
    expect(body.get('_menuId')).toBe('MTA5MzM2MTI3MjkzMTI2NzYwMDA=');
    expect(body.get('_pgmId')).toBe('NDE0MDA4NTU1NjY=');
  });
});

describe('YonseiClient sessions', () => {
  it('bootstraps once with locale=en and sends the cookies, referer and form headers', async () => {
    const { fetchImpl, requests } = mockFetch(healthy({ rows: [1] }));
    const c = client(fetchImpl);
    expect(await c.post('/a.do', [['k', 'v']])).toEqual({ rows: [1] });
    await c.post('/b.do', []);

    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST', 'POST']);
    expect(requests[0]!.url).toBe('https://underwood1.yonsei.ac.kr/com/lgin/SsoCtr/initExtPageWork.do?link=handbList&locale=en');
    const post = requests[1]!;
    expect(post.url).toBe('https://underwood1.yonsei.ac.kr/a.do');
    expect(post.headers.Cookie).toBe('JSESSIONID=abc; WMONID=xyz');
    expect(post.headers.Referer).toBe(requests[0]!.url);
    expect(post.headers['Content-Type']).toBe('application/x-www-form-urlencoded; charset=UTF-8');
    expect(post.headers['User-Agent']).toMatch(/Mozilla/);
    expect(post.body?.get('k')).toBe('v');
    expect(post.body?.get('_pgmId')).toBe(PGM_ID);
  });

  it('shares one bootstrap between concurrent first requests', async () => {
    const { fetchImpl, requests } = mockFetch(healthy());
    const c = client(fetchImpl);
    await Promise.all([c.post('/a.do', []), c.post('/b.do', []), c.post('/c.do', [])]);
    expect(requests.filter(isBootstrap)).toHaveLength(1);
  });

  for (const [name, bad] of [
    ['_METADATA_.success === false', () => json({ _METADATA_: { success: false, msg: 'session expired' } })],
    ['a non-JSON response', () => new Response('<html>login</html>')],
    ['an HTTP error', () => new Response('oops', { status: 500 })],
  ] as const) {
    it(`re-bootstraps and retries once on ${name}`, async () => {
      let posts = 0;
      const { fetchImpl, requests } = mockFetch((request) => {
        if (isBootstrap(request)) return page([`JSESSIONID=s${requests.filter(isBootstrap).length}; Path=/`]);
        return ++posts === 1 ? bad() : json({ fine: true });
      });
      const c = client(fetchImpl);
      expect(await c.post('/a.do', [])).toEqual({ fine: true });
      expect(requests.map((r) => r.method)).toEqual(['GET', 'POST', 'GET', 'POST']);
      expect(requests[1]!.headers.Cookie).toBe('JSESSIONID=s1');
      expect(requests[3]!.headers.Cookie).toBe('JSESSIONID=s2');
    });
  }

  it('gives up after the single retry and reports Yonsei\'s message', async () => {
    const { fetchImpl, requests } = mockFetch((request) =>
      isBootstrap(request) ? page() : json({ _METADATA_: { success: false, msg: 'decodeUI error' } }),
    );
    const c = client(fetchImpl);
    await expect(c.post('/a.do', [])).rejects.toThrow(/decodeUI error/);
    await expect(c.post('/a.do', [])).rejects.toBeInstanceOf(YonseiError);
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(4); // 2 calls × (1 try + 1 retry)
  });

  it('retries network errors with backoff before touching the session', async () => {
    let failures = 2;
    const { fetchImpl, requests } = mockFetch((request) => {
      if (isBootstrap(request)) return page();
      if (failures-- > 0) throw new TypeError('fetch failed');
      return json({ ok: 1 });
    });
    const c = client(fetchImpl, { networkRetries: 2 });
    expect(await c.post('/a.do', [])).toEqual({ ok: 1 });
    expect(requests.filter(isBootstrap)).toHaveLength(1);
    expect(requests.filter((r) => r.method === 'POST')).toHaveLength(3);
  });

  it('fails with a readable error when Yonsei is unreachable', async () => {
    const { fetchImpl, requests } = mockFetch(() => {
      throw new TypeError('fetch failed');
    });
    const c = client(fetchImpl, { networkRetries: 1 });
    await expect(c.post('/a.do', [])).rejects.toThrow(/Could not reach Yonsei/);
    expect(requests.length).toBe(4); // bootstrap tried twice per attempt, two attempts
  });

  it('gives up on a request that exceeds the timeout, without retrying it', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    const { fetchImpl, requests } = mockFetch((request) => {
      if (isBootstrap(request)) return page();
      return new Promise<Response>(() => {}); // never answers
    });
    const hanging = ((input: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return Promise.race([
        fetchImpl(input, init),
        new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))),
      ]);
    }) as typeof fetch;
    const c = client(hanging, { timeoutMs: 20, networkRetries: 2 });
    const error = await c.post('/slow.do', []).catch((e) => e);
    expect(error).toBeInstanceOf(YonseiError);
    expect(error.timedOut).toBe(true);
    expect(error.message).toBe('Yonsei did not answer within 0 seconds');
    // one bootstrap + one POST: no network retry, no second attempt
    expect(requests.map((r) => r.method)).toEqual(['GET', 'POST']);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  });

  it('gives slow searches more time than other requests', async () => {
    const timeouts: number[] = [];
    const original = AbortSignal.timeout;
    AbortSignal.timeout = (ms: number) => {
      timeouts.push(ms);
      return original.call(AbortSignal, ms);
    };
    try {
      const { fetchImpl } = mockFetch(healthy({ dsSles251: [] }));
      const api = new YonseiApi(client(fetchImpl));
      const term = { syy: '2026', smtDivCd: '20' };
      await api.search({ ...term, searchGbn: '1', campsBusnsCd: 's3' }); // bootstrap, clock, search: 30 s each
      expect(timeouts).toEqual([30_000, 30_000, 30_000]);
      timeouts.length = 0;
      await api.search({ ...term, searchGbn: '3' });
      await api.search({ ...term, searchGbn: '2', kwdDivCd: '3', kwd: 'Kim' });
      await api.search({ ...term, searchGbn: '1', campsBusnsCd: 's3', allKwd: 'data' });
      expect(timeouts).toEqual([SLOW_SEARCH_TIMEOUT_MS, SLOW_SEARCH_TIMEOUT_MS, SLOW_SEARCH_TIMEOUT_MS]);
      expect(SLOW_SEARCH_TIMEOUT_MS).toBeGreaterThanOrEqual(90_000);
    } finally {
      AbortSignal.timeout = original;
    }
  });
});

describe('concurrency limit', () => {
  it('never runs more than 4 upstream requests at once', async () => {
    let running = 0;
    let peak = 0;
    const { fetchImpl } = mockFetch(async (request) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return isBootstrap(request) ? page() : json({ ok: true });
    });
    const c = client(fetchImpl);
    await Promise.all(Array.from({ length: 20 }, (_, i) => c.post(`/q${i}.do`, [])));
    expect(peak).toBe(4);
    expect(c.requestCount).toBe(21);
  });

  it('Semaphore runs tasks in FIFO order and releases on failure', async () => {
    const semaphore = new Semaphore(1);
    const order: number[] = [];
    const tasks = [1, 2, 3].map((n) =>
      semaphore.run(async () => {
        order.push(n);
        if (n === 2) throw new Error('fail');
        return n;
      }),
    );
    const results = await Promise.allSettled(tasks);
    expect(order).toEqual([1, 2, 3]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  });
});

describe('server clock and encrypted search', () => {
  it('fetches the server time once and reuses it for every field and request', async () => {
    const serverTime = 1_800_000_000_000;
    let localNow = 1_000_000;
    const { fetchImpl, requests } = mockFetch(healthy({ dsSles251: [] }, serverTime));
    const api = new YonseiApi(client(fetchImpl, { now: () => localNow }));

    await api.search({ syy: '2026', smtDivCd: '20', searchGbn: '1', campsBusnsCd: 's3', hy: '%', cdt: '%' });
    localNow += 30_000;
    await api.search({ syy: '2026', smtDivCd: '20', searchGbn: '3' });
    expect(requests.filter(isClock)).toHaveLength(1);

    const [first, second] = requests.filter((r) => r.url.endsWith('findAtnlcHandbList.do'));
    const field = (r: Recorded, name: string) => r.body!.get(`@d1#${name}`)!;
    const decode = (r: Recorded, name: string) => aesDecrypt(field(r, name)).split('^[this]^');

    // every non-empty value is encrypted with the same server time, empty ones stay empty
    for (const name of ['syy', 'smtDivCd', 'campsBusnsCd', 'hy', 'cdt', 'searchGbn', 'prnGbn', 'xSlessyToken']) {
      const [start, , end] = decode(first!, name);
      expect(Number(start)).toBe(serverTime);
      expect(Number(end)).toBe(serverTime + 300_000);
    }
    expect(decode(first!, 'syy')[1]).toBe('2026');
    expect(decode(first!, 'campsBusnsCd')[1]).toBe('s3');
    expect(decode(first!, 'hy')[1]).toBe('%');
    expect(decode(first!, 'prnGbn')[1]).toBe('false');
    for (const name of ['univCd', 'faclyCd', 'kwdDivCd', 'kwd', 'allKwd', 'engChg', 'lang', 'campsDivCd', 'stuno']) {
      expect(field(first!, name)).toBe('');
    }
    expect(first!.body!.get('@d1#')).toBe('dmCond');
    expect(first!.body!.get('@d1#tp')).toBe('dm');

    // the token is a fresh, valid one per request
    const token = atob(decode(first!, 'xSlessyToken')[1]!);
    expect(token).toMatch(/^\)Tn%Gu!SLQKWrR@\|[0-9a-f]{16}\|\d+$/);
    expect(decode(second!, 'xSlessyToken')[1]).not.toBe(decode(first!, 'xSlessyToken')[1]);

    // 30 s later the clock offset is reused: server time advanced by the local delta
    expect(Number(decode(second!, 'searchGbn')[0])).toBe(serverTime + 30_000);
    expect(decode(second!, 'searchGbn')[1]).toBe('3');
  });

  it('re-measures the clock after a minute', async () => {
    let localNow = 0;
    const { fetchImpl, requests } = mockFetch(healthy({ dsSles251: [] }));
    const c = client(fetchImpl, { now: () => localNow });
    await c.serverTime();
    localNow += 59_000;
    await c.serverTime();
    expect(requests.filter(isClock)).toHaveLength(1);
    localNow += 2_000;
    await c.serverTime();
    expect(requests.filter(isClock)).toHaveLength(2);
  });

  it('re-measures the clock and re-encrypts when the search is rejected', async () => {
    let searches = 0;
    const { fetchImpl, requests } = mockFetch((request) => {
      if (isBootstrap(request)) return page();
      if (isClock(request)) return json({ _METADATA_: { curr: 5_000 + requests.filter(isClock).length, success: true } });
      return ++searches === 1 ? json({ _METADATA_: { success: false, msg: 'decodeUI' } }) : json({ dsSles251: [{ subjtnb: 'X' }] });
    });
    const api = new YonseiApi(client(fetchImpl, { now: () => 0 }));
    expect(await api.search({ syy: '2026', smtDivCd: '20', searchGbn: '3' })).toEqual([{ subjtnb: 'X' }]);
    expect(requests.filter(isClock)).toHaveLength(2);
    const [a, b] = requests.filter((r) => r.url.endsWith('findAtnlcHandbList.do'));
    expect(a!.body!.get('@d1#syy')).not.toBe(b!.body!.get('@d1#syy'));
  });
});

describe('YonseiApi request shapes', () => {
  it('sends the documented parameters for lookups and details', async () => {
    const { fetchImpl, requests } = mockFetch((request) => {
      if (isBootstrap(request)) return page();
      if (request.url.endsWith('findSlesYySmtScheList.do')) return json({ dmSyySmt: { syy: '2027', smtDivCd: '10' } });
      if (request.url.endsWith('findSubjtDescList.do')) return json({ _METADATA_: { result: 'text', success: true } });
      return json({});
    });
    const api = new YonseiApi(client(fetchImpl));
    const section = { syy: '2026', smtDivCd: '20', sysinstDivCd: 'H1', subjtnb: 'CLC3101', corseDvclsNo: '01', prctsCorseDvclsNo: '00' };

    expect(await api.defaultTerm()).toEqual({ syy: '2027', smtDivCd: '10' });
    expect(await api.semesterCodes()).toEqual([]);
    await api.codeList('SLES0880', 'dsHyDivCd');
    await api.categories('2026', '20');
    await api.colleges('2026', '20', 's3');
    await api.departments('2026', '20', 's3', 's3201');
    expect(await api.description({ syy: '2026', smtDivCd: '20', sysinstDivCd: 'H1', subjtnb: 'CLC3101', subjtNm: 'N' })).toBe('text');
    await api.notes(section);
    await api.equivalents({ sysinstDivCd: 'H1', usubjtnb: 'K00674', subjtnb: 'CLC3101' });
    await api.mileageTerms(section);
    await api.mileageResult(section);
    await api.mileageRanks(section);

    const posts = requests.filter((r) => r.method === 'POST');
    const fields = (r: Recorded) =>
      Object.fromEntries([...r.body!.entries()].filter(([k]) => k.startsWith('@d1#') && k.length > 4).map(([k, v]) => [k.slice(4), v]));
    const byPath = (suffix: string) => posts.filter((r) => r.url.endsWith(suffix)).map(fields);

    expect(byPath('findSlesYySmtScheList.do')).toEqual([{ syy: '', smtDivCd: '', tp: 'dm' }]);
    expect(byPath('findGroupCodeComboList.do')).toEqual([{ cmmnCd: 'CSYS0090', grpCd: '01', useYn: '1', outDS: 'dsSmtDivCd', tp: 'ds' }]);
    expect(byPath('findCodeComboList.do')).toEqual([{ cmmnCd: 'SLES0880', useYn: '', textMode: '', outDS: 'dsHyDivCd', tp: 'ds' }]);
    const handb = { level: 'B', lv3: '%', sysinstDivCd: '%', univGbn: 'A', findAuthGbn: '8', syy: '2026', smtDivCd: '20', tp: 'dm' };
    expect(byPath('findSchSlesHandbList.do')).toEqual([
      { dsNm: 'dsCampsBusnsCd', lv1: '%', lv2: '%', ...handb },
      { dsNm: 'dsUnivCd', lv1: 's3', lv2: '%', ...handb },
      { dsNm: 'dsFaclyCd', lv1: 's3', lv2: 's3201', ...handb },
    ]);
    expect(byPath('findSubjtDescList.do')).toEqual([{ syy: '2026', smtDivCd: '20', sysinstDivCd: 'H1', subjtnb: 'CLC3101', subjtNm: 'N', tp: 'dm' }]);
    expect(byPath('findAtntnMattrList.do')).toEqual([{ ...section, tp: 'dm' }]);
    expect(byPath('findSameSubjtList.do')).toEqual([{ sysinstDivCd: 'H1', usubjtnb: 'K00674', subjtnb: 'CLC3101', tp: 'dm' }]);
    expect(byPath('findMlgSyySmtDivCdList.do')).toEqual([{ ...section, syy: '', smtDivCd: '', syySmtDivCd: '', tp: 'dm' }]);
    expect(byPath('findMlgAppcsResltList.do')).toEqual([{ ...section, syySmtDivCd: '', tp: 'dm' }]);
    expect(byPath('findMlgRankResltList.do')).toEqual([{ ...section, stuno: '', appcsSchdlCd: '', tp: 'dm' }]);
    for (const post of posts) expect(post.body!.get('@d#')).toBe('@d1#');
  });

  it('rejects a response whose list is not a list', async () => {
    const { fetchImpl } = mockFetch((request) => (isBootstrap(request) ? page() : json({ dsSles261: 'nope' })));
    const api = new YonseiApi(client(fetchImpl));
    await expect(
      api.notes({ syy: '2026', smtDivCd: '20', sysinstDivCd: 'H1', subjtnb: 'X', corseDvclsNo: '01', prctsCorseDvclsNo: '00' }),
    ).rejects.toThrow(/dsSles261/);
  });
});
