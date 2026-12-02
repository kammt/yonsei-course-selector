import crypto from 'node:crypto';
import fs from 'node:fs';
const B = 'https://underwood1.yonsei.ac.kr';
const REF = B + '/com/lgin/SsoCtr/initExtPageWork.do?link=handbList&locale=en';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
let cookie = '';
const encMenu = (m) => { let J = Number(m.replace('M', '')); J = J * 3; J += 46; J *= 7; J = J * J * J; J += 78; return btoa(String(J)); };
const encPgm = (p) => { let K = Number(p.replace('P', '')); K *= 5; K += 48; K *= 9; K = K * K; K += 782; return btoa(String(K)); };
const MENU = encMenu('M105675'), PGM = encPgm('P004512');
async function init() {
  const r = await fetch(REF, { headers: { 'User-Agent': UA } });
  cookie = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  await r.text();
}
export async function post(path, pairs) {
  const body = new URLSearchParams();
  body.append('_menuId', MENU); body.append('_menuNm', ''); body.append('_pgmId', PGM);
  for (const [k, v] of pairs) body.append(k, v);
  const r = await fetch(B + path, { method: 'POST', headers: { 'User-Agent': UA, Referer: REF, Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body });
  const t = await r.text();
  return { status: r.status, ct: r.headers.get('content-type'), text: t };
}
function aesEncrypt(plain, pass) {
  const salt = crypto.randomBytes(8);
  let d = Buffer.alloc(0), prev = Buffer.alloc(0);
  while (d.length < 48) { prev = crypto.createHash('md5').update(Buffer.concat([prev, Buffer.from(pass), salt])).digest(); d = Buffer.concat([d, prev]); }
  const c = crypto.createCipheriv('aes-256-cbc', d.subarray(0, 32), d.subarray(32, 48));
  return Buffer.concat([Buffer.from('Salted__'), salt, c.update(plain, 'utf8'), c.final()]).toString('base64');
}
async function enc(v) {
  const r = await post('/com/cnst/PropCtr/findCurrTimeMillis.do', []);
  const curr = JSON.parse(r.text)._METADATA_.curr;
  return aesEncrypt(curr + '^[this]^' + String(v) + '^[this]^' + (Number(curr) + 300000), 'vdqc6ukwc09hlwwsxxhisuwagfr0u2');
}
function token() {
  const F = ')Tn%Gu!SLQKWrR@';
  let ak = ''; for (let i = 0; i < 16; i++) ak += Math.floor(Math.random() * 16).toString(16);
  let h = 0; const s = F + ak; for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
  return btoa(F + '|' + ak + '|' + String(h % 100000000));
}
export function dm(obj, alias = 'dmCond') {
  const p = []; for (const [k, v] of Object.entries(obj)) p.push(['@d1#' + k, v ?? '']);
  p.push(['@d#', '@d1#'], ['@d1#', alias], ['@d1#tp', 'dm']); return p;
}
export async function search(cond, { encrypt = true } = {}) {
  const c = { syy: '', smtDivCd: '', campsBusnsCd: '', univCd: '', faclyCd: '', hy: '', cdt: '', kwdDivCd: '', searchGbn: '', kwd: '', allKwd: '', engChg: '', prnGbn: 'false', lang: '', campsDivCd: '', stuno: '', ...cond, xSlessyToken: token() };
  const out = {};
  for (const [k, v] of Object.entries(c)) out[k] = (encrypt && v !== '' && v != null) ? await enc(v) : v;
  return post('/sch/sles/SlessyCtr/findAtnlcHandbList.do', dm(out));
}
export { init };
if (process.argv[1].endsWith('probe.mjs')) {
  await init();
  const mode = process.argv[2];
  const cond = JSON.parse(process.argv[3]);
  const r = await search(cond, { encrypt: mode !== 'plain' });
  console.log(r.status, r.ct, r.text.length);
  if (process.argv[4]) fs.writeFileSync(process.argv[4], r.text);
  console.log(r.text.slice(0, 2500));
}
