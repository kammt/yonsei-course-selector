# Yonsei course catalog API (reverse-engineered)

Source page: <https://underwood1.yonsei.ac.kr/com/lgin/SsoCtr/initExtPageWork.do?link=handbList&locale=en>
(an eXBuilder6 app; page script `/ui/contents/sch/sles/slessy/slessy0180.clx.js`, helpers in `/ui/cpr-lib/user-modules.js`).

Everything below was verified with real requests on 2026-12-01. Recorded responses are in
`docs/yonsei-api-samples/`, and `docs/yonsei-api-samples/reference-client.mjs` is a working
Node client (session, encoding, encryption, token).

## Basics

- Base URL `https://underwood1.yonsei.ac.kr`. No login needed.
- No `Access-Control-Allow-Origin` header → browsers cannot call it cross-origin; a server-side proxy is required.
- Session: `GET` the source page first and keep its cookies (`JSESSIONID`, `WMONID`). The `locale=en`
  in that URL makes every later response English. Send `Referer: <source page>` and a browser `User-Agent`.
- Every call is `POST` with `Content-Type: application/x-www-form-urlencoded; charset=UTF-8`, JSON response.
- Every call carries `_menuId`, `_menuNm` (empty) and `_pgmId`:
  - `_menuId = btoa(String(((105675*3+46)*7)**3 + 78))` → `MTA5MzM2MTI3MjkzMTI2NzYwMDA=`
  - `_pgmId  = btoa(String(((4512*5+48)*9)**2 + 782))` → `NDE0MDA4NTU1NjY=`
- A request "data map" named `dmCond` with fields `a`, `b` is encoded as form fields
  `@d1#a=…`, `@d1#b=…`, then `@d#=@d1#`, `@d1#=dmCond`, `@d1#tp=dm`.
  A one-row "data set" uses the same shape with `@d1#tp=ds`.
- Errors come back as HTTP 200 with `{"_METADATA_":{"success":false,"msg":"…"}}`.
- Be polite: keep concurrency ≤ 4 and cache aggressively. One search takes about 1 s.

## Lookups (plain parameters)

| Purpose | Endpoint | Request | Response |
|---|---|---|---|
| Server time | `/com/cnst/PropCtr/findCurrTimeMillis.do` | none | `_METADATA_.curr` (ms) |
| Default term | `/sch/sles/SlessyCtr/findSlesYySmtScheList.do` | dmCond `{syy:"",smtDivCd:""}` | `dmSyySmt.{syy,smtDivCd}` (2027 / 10 right now) |
| Semester codes | `/com/csys/sscm/CodeCtr/findGroupCodeComboList.do` | ds `dsCommExbuilderCodeGrpParam` `{cmmnCd:"CSYS0090",grpCd:"01",useYn:"1",outDS:"dsSmtDivCd"}` | `dsSmtDivCd[].{code,fullNm}` → 10 1st, 11 Summer, 20 2nd, 21 Winter |
| Grade / credit / campus codes | `/com/csys/sscm/CodeCtr/findCodeComboList.do` | ds `dsCommExbuilderCodeParam` `{cmmnCd, useYn:"", textMode:"", outDS}` with `SLES0880`→`dsHyDivCd`, `SLES0890`→`dsCdt`, `CSYS0220`→`dsCampsDivCd` | `[].{code,fullNm}`; grade and credit lists start with the "all" entry `%`; credits include `*` = other |
| Category / college / department | `/sch/sles/SlescsCtr/findSchSlesHandbList.do` | dmCond `{dsNm, level:"B", lv1, lv2, lv3:"%", sysinstDivCd:"%", univGbn:"A", findAuthGbn:"8", syy, smtDivCd}` | `<dsNm>[].{deptCd,deptNm,sysinstDivCd}` |

Category/college/department cascade (`dsNm`, `lv1`, `lv2`):
`dsCampsBusnsCd`, `%`, `%` → categories (s1 Undergraduate Programs, s3 Graduate Programs, s7 Medicine, s2/s4 Mirae);
`dsUnivCd`, `<category>`, `%` → colleges; `dsFaclyCd`, `<category>`, `<college>` → departments.
The lists depend on the term.

The keyword-type list is hard-coded in the page: 1 Course code (학정번호), 2 Course title (교과목명),
3 Professor (담당교수), 4 Class time (강의시간), 5 English lecture (영어강의), 6 Course overview (교과목개요).

## Course search — `/sch/sles/SlessyCtr/findAtnlcHandbList.do`

dmCond fields: `syy, smtDivCd, campsBusnsCd, univCd, faclyCd, hy, cdt, kwdDivCd, searchGbn, kwd, allKwd,
engChg, prnGbn("false"), lang, campsDivCd, stuno, xSlessyToken`. Response: `dsSles251[]`.

**Each non-empty value must be encrypted** (plain values → `decodeUI` error):
`CryptoJS.AES.encrypt(curr + "^[this]^" + value + "^[this]^" + (curr + 300000), "vdqc6ukwc09hlwwsxxhisuwagfr0u2")`
i.e. OpenSSL-compatible passphrase mode (`Salted__` + 8-byte salt, MD5 EVP_BytesToKey, AES-256-CBC, base64).
`curr` is the server time in ms; the page fetches it per value, but one fetch reused for all values
(or local clock + measured skew) works. Empty values stay empty.

`xSlessyToken` (also encrypted afterwards): `btoa(F + "|" + nonce + "|" + (hash31(F + nonce) % 100000000))`
with `F = ")Tn%Gu!SLQKWrR@"`, `nonce` = 16 random hex chars, `hash31` = `h = (h*31 + charCode) >>> 0`.

`searchGbn` selects the mode:

| searchGbn | Mode | Notes |
|---|---|---|
| `1` | Main form: category (`campsBusnsCd`, required), college `univCd`, department `faclyCd`, grade `hy`, credits `cdt` (`%` = all), campus `campsDivCd`, total search `allKwd` | **Capped at 200 rows.** Narrow by college → department → credits/grade to get everything |
| `2` | Keyword search: `kwdDivCd` + `kwd` (≥ 2 chars; digits rejected by the page except for types 1, 2, 4, 5) | Capped at 200 rows, **ignores the term** |
| `3` | "Look up all English lectures" | **Not capped**: 2,166 rows for 2026-2 in one ~3 MB response, all categories |
| `4` | "Look up all online lectures" | Returned 0 rows for every term tried (2025-2 … 2027-1, summer and winter included) |

Behaviour that is easy to miss (all verified 2026-12-01):

- **Keyword search ignores `syy` / `smtDivCd`.** Rows of every term come back, newest first, and the 200-row cap
  applies to that mixed list — a common keyword can fill it without a single row of the wanted term. Filter by
  the rows' own `syy` / `smtDivCd`. The course-code type needs the full code (`ISM6018`, not `ISM60`). Professor
  and "English lecture" keyword searches take 50–60 s.
- **A total search (`allKwd`) ignores `univCd` and `faclyCd`.** It looks through the whole category (it does respect
  category, credits, grade and campus), so the college/department have to be applied to the rows (`estblDeprtCd`),
  and splitting a capped total search by college or department only repeats the same query.
- **Grade `0`** ("any grade") is not in the grade list but is a valid filter value, and such rows match none of
  the grades 1–6 — a split by grade has to include it.
- **A query that stays capped is not stable**: the same department query returns a different 200-row subset
  each time (seen with Graduate School › Ewha Womans University, which lists more than 200 courses with the
  same credits and grade).

Row fields that matter (see `s_eng_all.json`):
`syy, smtDivCd, syySmtDivNm, sysinstDivCd, campsBusnsCd, subjtnb, corseDvclsNo, prctsCorseDvclsNo,
subjtnbCorsePrcts, subjtNm, subjtSbtlNm, estblDeprtCd, estblDeprtNm, subsrtDivNm (course type), hy (grade, "0" = any),
cdt (credits), rcognHrs, cgprfNm (professor), lctreTimeNm, lecrmNm, atntnMattrDesc (notes), campsDivNm,
srclnLctreLangDivNm (language), excstPercpFg ("1" = overseas exchange students may enrol),
gradeEvlMthdDivNm, subjtClNm (delivery mode), lessnSessnDivNm, rmvlcYn ("1" = cancelled), usubjtnb (equivalent-course group),
subjtChngGudncDivCdTm / Pl / Pr ("1" = time / room / professor changed)`.

The same course section can be returned several times, once per department listing (different `estblDeprt*`,
`subsrtDivNm`, `hy`).

### Time and room strings

- Time: `Tue8,9,Thu7` = Tuesday periods 8–9 and Thursday period 7. Period *n* is (8+n):00–(8+n):50,
  so period 1 = 09:00; periods 0 and -1 exist (`Wed-1,0`, `Sat-1,0,1`).
- `/` separates blocks held in different rooms (`Mon8,9/Wed12` with room `A/B`).
- Parentheses mark secondary sessions: `Wed2,3(Wed4,5)`, `(Tue1,2)/Thu1,2`, `(Mon9)Wed4,5,6`,
  `(Mon6,7,8,9,10,11,Thu6,7,8,9,10,11)`. Rooms mirror the structure: `IVHB301/(ILHB506)`, `SSH307(SSH307)`.
- Rooms can be text such as `Pre-recorded lecture` or `Pre-recorded lecture(Unable to take other class)/YHH313`.
- All distinct pairs seen in one term are in `time-room-pairs.json` (1,418 pairs) — use them to test the parser.

## Detail endpoints (plain parameters, dmCond)

| Purpose | Endpoint | dmCond | Response |
|---|---|---|---|
| Course overview | `/sch/sles/SlessyCtr/findSubjtDescList.do` | `{syy, smtDivCd, sysinstDivCd, subjtnb, subjtNm}` | `_METADATA_.result` (text) |
| Notes | `/sch/sles/SlessyCtr/findAtntnMattrList.do` | `{sysinstDivCd, syy, smtDivCd, subjtnb, corseDvclsNo, prctsCorseDvclsNo}` | `dsSles261[].{atntnMattrCd, atntnMattrDesc}` |
| Equivalent courses | `/sch/sles/SlessyCtr/findSameSubjtList.do` | `{sysinstDivCd, usubjtnb, subjtnb}` | `dsSles086[].{subjtnb, subjtNm, cdt}` |
| Terms with mileage data | `/sch/sles/SlessyCtr/findMlgSyySmtDivCdList.do` | `{syy:"", smtDivCd:"", sysinstDivCd, subjtnb, corseDvclsNo, prctsCorseDvclsNo, syySmtDivCd:""}` | `dsSyySmtDivCd[].{syy, smtDivCd, fullNm}` |
| Mileage result | `/sch/sles/SlessyCtr/findMlgAppcsResltList.do` | `{syy, smtDivCd, sysinstDivCd, subjtnb, corseDvclsNo, prctsCorseDvclsNo, syySmtDivCd:""}` | `dsSles251[]`: `atnlcPercpCnt` capacity, `cnt` applicants, `mjrprPercpCnt` major quota, `sy1..6PercpCnt` per-grade quota, `excstPosblYn`, `usePosblMaxMlgVal` max bid, `minMlg/maxMlg/avgMlg` |
| Mileage ranking | `/sch/sles/SlessyCtr/findMlgRankResltList.do` | `{sysinstDivCd, syy, smtDivCd, stuno:"", subjtnb, appcsSchdlCd:"", corseDvclsNo, prctsCorseDvclsNo}` | `dsSles440[]`: `mlgRank, mlgVal, mjsbjYn, aplySubjcCnt, grdtnAplyYn, fratlcYn, ttCmpsjGrdtnCmpsjCdt, jstbfSmtCmpsjAtnlcPosblCdt, ttCmpsjCdtRto, jstbfSmtCmpsjCdtRto, hy, mlgAppcsPrcesDivNm, remrk` |

Notes on these (verified 2026-12-01):

- The course overview answers `result: null` unless `subjtNm` is the course's exact name — and most courses
  simply have no overview (`CLC3101` has one).
- The equivalent-course list repeats identical rows (once per curriculum year); de-duplicate them.
- The list note of a course (`atntnMattrDesc` in the search row) is usually the detailed notes joined with `, `.
- The mileage result covers only the given section. Graduate courses (`sysinstDivCd` G…/A…) have mileage data too.
  Terms without bidding come back as an empty list, and ranking rows can have rank `0` (no rank).

## Syllabus

The page builds a form POST to a report server (`Prop.getBaseInfo().reportDataServerUrl`, which is
`https://underwood1.yonsei.ac.kr/report/createJSPReport.jsp`) with
`filePath=/sch/sles/slessy/slessy0020_prn<NN>.crf`, `paramType=query`, and `reportParams` = the encrypted JSON of
`dmParam2` (`sysinstDivCd, syy, smtDivCd, syllaLangDivCd:"ko", subjtnb, corseDvclsNo, prctsCorseDvclsNo, smtDivNm,
attflUuid, lang, campsBusnsCd`). See `function L` in `slessy0180.clx.js` and `callReport` in `user-modules.js`.
`<NN>` for English: `07` for s2, `08` for s3/s4, `09` for sysinst H7–H9, `10` for W7–W9, else `06`;
`11` for terms up to 2022 winter.

The report viewer needs no prior session, so the local server reproduces this (`server/src/syllabus.ts`,
`GET /api/syllabus`): it answers with a page whose form posts the encrypted parameters straight from the user's
browser to the viewer. The category (`campsBusnsCd`) decides the template, so the course's own category has to
be passed along (verified with a graduate course: template `08` renders its three-page syllabus).

### Files uploaded with a syllabus

A course row carries `attflUuid` when the professor uploaded a file (the report then often just says "See the
attachment"). The page turns the id into a download link with `File.genDownloadLink` (`user-modules.js`):

`POST /com/cmsv/FileCtr/findDownloadLink.do` with the plain form fields `attflUuid`, `dueDay` and `sessnUseYn`
(optionally `attflSeqno`), each encrypted like a search value. The answer's `_METADATA_` has `fileNm` and
`downLink` (`…/com/cmsv/FileCtr/fileExtentalDownload.do?info=<encrypted>`). The page sends `dueDay` 1 and
`sessnUseYn` 1 (link bound to its session) and passes `downLink` to the report as the parameter `attflUuid`;
the report then shows a link that posts to that address.

Verified 2026-12-02: the link is issued to an anonymous session, with `sessnUseYn` 0 as well as 1, but the
download itself is not. `fileExtentalDownload.do` (GET or POST, with or without the session's cookies, also from
a real browser on the catalog page) and `fileDefaultDownload.do` answer with an HTML error page whose script
says "이 파일은 로그인 이후 다운받을 수 있습니다" (this file can be downloaded after login). The local server
therefore cannot fetch the file. It names it (`GET /api/syllabus/file`), redirects the user's browser to a link
with `sessnUseYn` 0 (`GET /api/syllabus/file/open`) and passes the same link to the report. Whether the download
then works for a browser that is signed in to the portal has not been tried.
