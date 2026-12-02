/**
 * Typed wrappers around the individual Yonsei endpoints (docs/yonsei-api.md).
 * Everything here returns raw upstream rows; mapping to the app's contract
 * lives in ../normalize.ts.
 */
import { encryptValue } from './crypto.ts';
import { YonseiClient, YonseiError, encodeData } from './client.ts';
import type { Json } from './client.ts';

export type RawRow = Record<string, unknown>;

/** Fields of the course-search dmCond that callers may set. */
export interface SearchCond {
  syy: string;
  smtDivCd: string;
  /** 1 main form, 2 keyword, 3 all English lectures, 4 all online lectures */
  searchGbn: '1' | '2' | '3' | '4';
  campsBusnsCd?: string;
  univCd?: string;
  faclyCd?: string;
  hy?: string;
  cdt?: string;
  kwdDivCd?: string;
  kwd?: string;
  allKwd?: string;
  campsDivCd?: string;
}

/** Yonsei returns at most this many rows for searchGbn 1 and 2. */
export const ROW_CAP = 200;

/**
 * Whole-term and free-text searches are slow on Yonsei's side: all English
 * lectures takes 13–25 s and a professor search for "Kim" 69 s (measured
 * 2026-12-01), so they get more time than the client's default 30 s.
 */
export const SLOW_SEARCH_TIMEOUT_MS = 120_000;

/** The subset of upstream calls the rest of the server depends on (mockable in tests). */
export interface Upstream {
  defaultTerm(): Promise<{ syy: string; smtDivCd: string }>;
  semesterCodes(): Promise<RawRow[]>;
  codeList(cmmnCd: string, outDS: string): Promise<RawRow[]>;
  categories(syy: string, smtDivCd: string): Promise<RawRow[]>;
  colleges(syy: string, smtDivCd: string, category: string): Promise<RawRow[]>;
  departments(syy: string, smtDivCd: string, category: string, college: string): Promise<RawRow[]>;
  search(cond: SearchCond): Promise<RawRow[]>;
  description(p: { syy: string; smtDivCd: string; sysinstDivCd: string; subjtnb: string; subjtNm: string }): Promise<string>;
  notes(p: SectionParams): Promise<RawRow[]>;
  equivalents(p: { sysinstDivCd: string; usubjtnb: string; subjtnb: string }): Promise<RawRow[]>;
  mileageTerms(p: SectionParams): Promise<RawRow[]>;
  mileageResult(p: SectionParams): Promise<RawRow[]>;
  mileageRanks(p: SectionParams): Promise<RawRow[]>;
  baseInfo(): Promise<Json>;
  encryptForReport(value: string): Promise<string>;
  attachmentLink(attflUuid: string): Promise<AttachmentLink>;
}

/** What Yonsei returns for an uploaded file: its name and a download link that expires. */
export interface AttachmentLink {
  fileName: string | null;
  url: string;
}

export interface SectionParams {
  syy: string;
  smtDivCd: string;
  sysinstDivCd: string;
  subjtnb: string;
  corseDvclsNo: string;
  prctsCorseDvclsNo: string;
}

function rows(json: Json, name: string): RawRow[] {
  const value = json[name];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new YonseiError(`Yonsei response is missing the "${name}" list`);
  return value as RawRow[];
}

export class YonseiApi implements Upstream {
  readonly client: YonseiClient;
  constructor(client: YonseiClient = new YonseiClient()) {
    this.client = client;
  }

  async defaultTerm(): Promise<{ syy: string; smtDivCd: string }> {
    const json = await this.client.post(
      '/sch/sles/SlessyCtr/findSlesYySmtScheList.do',
      encodeData({ syy: '', smtDivCd: '' }, 'dmCond'),
    );
    const term = json.dmSyySmt ?? {};
    const syy = String(term.syy ?? '').trim();
    const smtDivCd = String(term.smtDivCd ?? '').trim();
    if (!/^\d{4}$/.test(syy) || !smtDivCd) throw new YonseiError('Yonsei did not return a default term');
    return { syy, smtDivCd };
  }

  async semesterCodes(): Promise<RawRow[]> {
    const json = await this.client.post(
      '/com/csys/sscm/CodeCtr/findGroupCodeComboList.do',
      encodeData({ cmmnCd: 'CSYS0090', grpCd: '01', useYn: '1', outDS: 'dsSmtDivCd' }, 'dsCommExbuilderCodeGrpParam', 'ds'),
    );
    return rows(json, 'dsSmtDivCd');
  }

  async codeList(cmmnCd: string, outDS: string): Promise<RawRow[]> {
    const json = await this.client.post(
      '/com/csys/sscm/CodeCtr/findCodeComboList.do',
      encodeData({ cmmnCd, useYn: '', textMode: '', outDS }, 'dsCommExbuilderCodeParam', 'ds'),
    );
    return rows(json, outDS);
  }

  private async handbList(dsNm: string, lv1: string, lv2: string, syy: string, smtDivCd: string): Promise<RawRow[]> {
    const json = await this.client.post(
      '/sch/sles/SlescsCtr/findSchSlesHandbList.do',
      encodeData(
        { dsNm, level: 'B', lv1, lv2, lv3: '%', sysinstDivCd: '%', univGbn: 'A', findAuthGbn: '8', syy, smtDivCd },
        'dmCond',
      ),
    );
    return rows(json, dsNm);
  }

  categories(syy: string, smtDivCd: string): Promise<RawRow[]> {
    return this.handbList('dsCampsBusnsCd', '%', '%', syy, smtDivCd);
  }

  colleges(syy: string, smtDivCd: string, category: string): Promise<RawRow[]> {
    return this.handbList('dsUnivCd', category, '%', syy, smtDivCd);
  }

  departments(syy: string, smtDivCd: string, category: string, college: string): Promise<RawRow[]> {
    return this.handbList('dsFaclyCd', category, college, syy, smtDivCd);
  }

  async search(cond: SearchCond): Promise<RawRow[]> {
    const fields: Record<string, string> = {
      syy: cond.syy,
      smtDivCd: cond.smtDivCd,
      campsBusnsCd: cond.campsBusnsCd ?? '',
      univCd: cond.univCd ?? '',
      faclyCd: cond.faclyCd ?? '',
      hy: cond.hy ?? '',
      cdt: cond.cdt ?? '',
      kwdDivCd: cond.kwdDivCd ?? '',
      searchGbn: cond.searchGbn,
      kwd: cond.kwd ?? '',
      allKwd: cond.allKwd ?? '',
      engChg: '',
      prnGbn: 'false',
      lang: '',
      campsDivCd: cond.campsDivCd ?? '',
      stuno: '',
    };
    const slow = cond.searchGbn !== '1' || (cond.allKwd ?? '') !== '';
    const json = await this.client.postEncrypted(
      '/sch/sles/SlessyCtr/findAtnlcHandbList.do',
      fields,
      'dmCond',
      slow ? { timeoutMs: SLOW_SEARCH_TIMEOUT_MS } : {},
    );
    return rows(json, 'dsSles251');
  }

  async description(p: { syy: string; smtDivCd: string; sysinstDivCd: string; subjtnb: string; subjtNm: string }): Promise<string> {
    const json = await this.client.post('/sch/sles/SlessyCtr/findSubjtDescList.do', encodeData({ ...p }, 'dmCond'));
    const result = json?._METADATA_?.result;
    return typeof result === 'string' ? result : '';
  }

  async notes(p: SectionParams): Promise<RawRow[]> {
    const json = await this.client.post(
      '/sch/sles/SlessyCtr/findAtntnMattrList.do',
      encodeData(
        {
          sysinstDivCd: p.sysinstDivCd,
          syy: p.syy,
          smtDivCd: p.smtDivCd,
          subjtnb: p.subjtnb,
          corseDvclsNo: p.corseDvclsNo,
          prctsCorseDvclsNo: p.prctsCorseDvclsNo,
        },
        'dmCond',
      ),
    );
    return rows(json, 'dsSles261');
  }

  async equivalents(p: { sysinstDivCd: string; usubjtnb: string; subjtnb: string }): Promise<RawRow[]> {
    const json = await this.client.post('/sch/sles/SlessyCtr/findSameSubjtList.do', encodeData({ ...p }, 'dmCond'));
    return rows(json, 'dsSles086');
  }

  async mileageTerms(p: SectionParams): Promise<RawRow[]> {
    const json = await this.client.post(
      '/sch/sles/SlessyCtr/findMlgSyySmtDivCdList.do',
      encodeData(
        {
          syy: '',
          smtDivCd: '',
          sysinstDivCd: p.sysinstDivCd,
          subjtnb: p.subjtnb,
          corseDvclsNo: p.corseDvclsNo,
          prctsCorseDvclsNo: p.prctsCorseDvclsNo,
          syySmtDivCd: '',
        },
        'dmCond',
      ),
    );
    return rows(json, 'dsSyySmtDivCd');
  }

  async mileageResult(p: SectionParams): Promise<RawRow[]> {
    const json = await this.client.post(
      '/sch/sles/SlessyCtr/findMlgAppcsResltList.do',
      encodeData(
        {
          syy: p.syy,
          smtDivCd: p.smtDivCd,
          sysinstDivCd: p.sysinstDivCd,
          subjtnb: p.subjtnb,
          corseDvclsNo: p.corseDvclsNo,
          prctsCorseDvclsNo: p.prctsCorseDvclsNo,
          syySmtDivCd: '',
        },
        'dmCond',
      ),
    );
    return rows(json, 'dsSles251');
  }

  async mileageRanks(p: SectionParams): Promise<RawRow[]> {
    const json = await this.client.post(
      '/sch/sles/SlessyCtr/findMlgRankResltList.do',
      encodeData(
        {
          sysinstDivCd: p.sysinstDivCd,
          syy: p.syy,
          smtDivCd: p.smtDivCd,
          stuno: '',
          subjtnb: p.subjtnb,
          appcsSchdlCd: '',
          corseDvclsNo: p.corseDvclsNo,
          prctsCorseDvclsNo: p.prctsCorseDvclsNo,
        },
        'dmCond',
      ),
    );
    return rows(json, 'dsSles440');
  }

  /** Global page settings (report server URLs etc.). */
  async baseInfo(): Promise<Json> {
    return this.client.post('/com/cnst/PropCtr/findBaseInfo.do', []);
  }

  /** Same encryption the page applies to report parameters (`Submit._encode`). */
  async encryptForReport(value: string): Promise<string> {
    return encryptValue(value, await this.client.serverTime());
  }

  /**
   * `File.genDownloadLink` in user-modules.js. The page asks for a link bound
   * to its own session (`sessnUseYn` 1); this one is for the user's browser,
   * which has another session, so it is asked for unbound. Valid for one day.
   */
  async attachmentLink(attflUuid: string): Promise<AttachmentLink> {
    const json = await this.client.post('/com/cmsv/FileCtr/findDownloadLink.do', async () => {
      const time = await this.client.serverTime();
      return [
        ['attflUuid', encryptValue(attflUuid, time)],
        ['dueDay', encryptValue('1', time)],
        ['sessnUseYn', encryptValue('0', time)],
      ];
    });
    const meta = json._METADATA_ ?? {};
    const url = typeof meta.downLink === 'string' ? meta.downLink.trim() : '';
    if (url === '') throw new YonseiError('Yonsei did not return a download link for this file');
    const fileName = typeof meta.fileNm === 'string' && meta.fileNm.trim() !== '' ? meta.fileNm.trim() : null;
    return { fileName, url };
  }
}
