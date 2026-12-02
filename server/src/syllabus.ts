/**
 * GET /api/syllabus — reproduces what Yonsei's page does when the syllabus
 * icon is clicked (`function L` in slessy0180.clx.js + `Report.callReport` in
 * user-modules.js): an auto-submitting form POSTs encrypted report parameters
 * to Yonsei's ClipReport viewer, which then renders the syllabus in the
 * user's browser. Verified 2026-12-01: the viewer needs no prior session.
 *
 * Files uploaded with a syllabus (`attflUuid`): like the page, a download link
 * is passed in the report parameters, and the report then shows a link to the
 * file. Yonsei only serves the file to browsers signed in to its portal
 * (verified 2026-12-02: anonymous requests, also from its own catalog page,
 * get "this file can be downloaded after login"), so this server cannot fetch
 * the file on the user's behalf.
 */
import crypto from 'node:crypto';
import type { CourseRef } from '../../shared/types.ts';
import { TTL } from './config.ts';
import type { Service } from './service.ts';
import { HttpError, parseCourseRef, parseFileId } from './validate.ts';
import type { Params } from './validate.ts';
import { BASE_URL } from './yonsei/client.ts';

export const DEFAULT_REPORT_URL = `${BASE_URL}/report/createJSPReport.jsp`;
const REPORT_FILE_PREFIX = 'sch/sles/slessy/slessy0020_prn';

/** Report template for the English page, as chosen by `function L`. */
export function reportTemplate(year: string, semester: string, category: string, sysinst: string): string {
  if (!(year + semester > '202221')) return '11';
  if (category === 's2') return '07';
  if (category === 's3' || category === 's4') return '08';
  if (['H7', 'H8', 'H9'].includes(sysinst)) return '09';
  if (['W7', 'W8', 'W9'].includes(sysinst)) return '10';
  return '06';
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** "yyyy-MM-dd HH:mm:ss" in Korean time, like the page prints in the report footer. */
function koreanTimestamp(now: number): string {
  return new Date(now + 9 * 3_600_000).toISOString().replace('T', ' ').slice(0, 19);
}

export interface ReportForm {
  action: string;
  fields: Record<string, string>;
}

export function renderForwardPage(form: ReportForm, title: string): string {
  const inputs = Object.entries(form.fields)
    .map(([name, value]) => `      <input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`)
    .join('\n');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="referrer" content="no-referrer">
    <title>${escapeHtml(title)}</title>
    <style>
      body { font-family: system-ui, sans-serif; margin: 4rem auto; max-width: 32rem; padding: 0 1rem; text-align: center; color: #1f2937; }
      button { font: inherit; padding: 0.5rem 1rem; cursor: pointer; }
      p { color: #6b7280; }
    </style>
  </head>
  <body>
    <h1>${escapeHtml(title)}</h1>
    <p>Opening the syllabus on Yonsei's report viewer…</p>
    <form id="report" method="post" action="${escapeHtml(form.action)}" accept-charset="utf-8">
${inputs}
      <button type="submit">Open syllabus</button>
    </form>
    <script>document.getElementById('report').submit();</script>
  </body>
</html>
`;
}

export class SyllabusBuilder {
  private readonly service: Service;
  private readonly now: () => number;
  constructor(service: Service, now: () => number = Date.now) {
    this.service = service;
    this.now = now;
  }

  /** Yonsei's report viewer URL from its page settings; falls back to the known one. */
  private async reportUrl(): Promise<string> {
    try {
      const result = await this.service.cache.fetch('base-info', {}, { ttlMs: TTL.codeLists }, async () => {
        const info = await this.service.upstream.baseInfo();
        return { reportDataServerUrl: String(info?.gdmBaseInfo?.reportDataServerUrl ?? '') };
      });
      const url = new URL(result.value.reportDataServerUrl);
      // Never send the browser anywhere but Yonsei's own host.
      if (url.protocol === 'https:' && url.origin === BASE_URL) return url.toString();
    } catch {
      // fall through
    }
    return DEFAULT_REPORT_URL;
  }

  /** The course's category (campsBusnsCd) decides the template; CourseRef does not carry it. */
  private async resolveCategory(ref: CourseRef, hint: string): Promise<string> {
    if (/^[A-Za-z0-9]{1,12}$/.test(hint)) return hint;
    try {
      const found = await this.service.courses({
        mode: 'keyword',
        year: ref.year,
        semester: ref.semester,
        keywordType: '1',
        keyword: ref.code,
        category: '',
        college: '',
        department: '',
        grade: '',
        credits: '',
        campus: '',
        totalSearch: '',
      });
      const sameCourse = found.courses.filter((course) => course.code === ref.code && course.sysinst === ref.sysinst);
      const exact = sameCourse.find((course) => course.section === ref.section && course.lab === ref.lab);
      return (exact ?? sameCourse[0])?.category ?? '';
    } catch {
      return ''; // the default template still works for most courses
    }
  }

  /** `fileId` is the course's uploaded syllabus file, if it has one. */
  async form(ref: CourseRef, categoryHint = '', fileId = ''): Promise<ReportForm> {
    const [action, category, meta, fileLink] = await Promise.all([
      this.reportUrl(),
      this.resolveCategory(ref, categoryHint),
      this.service.meta().catch(() => null),
      // Without the link the report is still complete; it only lacks the link to the file.
      fileId === '' ? null : this.service.syllabusFileLink(fileId).catch(() => null),
    ]);
    const semesterName = meta?.value.semesters.find((item) => item.code === ref.semester)?.name ?? '';
    const params: Record<string, string> = {
      sysinstDivCd: ref.sysinst,
      syy: ref.year,
      smtDivCd: ref.semester,
      syllaLangDivCd: 'ko',
      subjtnb: ref.code,
      corseDvclsNo: ref.section,
      prctsCorseDvclsNo: ref.lab,
      smtDivNm: semesterName,
      pdfFileNm: '',
      attflUuid: fileLink?.url ?? '',
      lang: 'en',
      campsBusnsCd: category,
      // "g_" values the page adds for every report (there is no logged-in user).
      g_reportLog: koreanTimestamp(this.now()),
      g_wrkUuid: crypto.randomUUID().replaceAll('-', ''),
      g_imgPath_cert_symbol: `${BASE_URL}/report/img/yonsei/cert_symbol.jpg`,
      g_imgPath_cert_logo: `${BASE_URL}/report/img/yonsei/cert_logo.bmp`,
      g_imgPath_cert_symbol_non: `${BASE_URL}/report/img/yonsei/cert_symbol_non.png`,
    };
    const template = reportTemplate(ref.year, ref.semester, category, ref.sysinst);
    return {
      action,
      fields: {
        // Valid for 5 minutes from Yonsei's clock, hence generated per request.
        reportParams: await this.service.upstream.encryptForReport(JSON.stringify(params)),
        paramType: 'query',
        filePath: `${REPORT_FILE_PREFIX}${template}.crf`,
        reportBtn: 'P',
        saveBtn: 'EPHWTSC',
        useGlio: 'false',
        toolbar: 'true',
        ratio: '100',
        privacy: 'false',
        dbName: 'YI3',
      },
    };
  }

  /** Handler for GET /api/syllabus. */
  async page(params: Params): Promise<string> {
    const ref = parseCourseRef(params);
    const category = (params.category ?? '').trim();
    if (category !== '' && !/^[A-Za-z0-9]{1,12}$/.test(category)) throw new HttpError(400, '"category" is not a valid code');
    const fileId = (params.file ?? '').trim() === '' ? '' : parseFileId(params, 'file');
    const form = await this.form(ref, category, fileId);
    return renderForwardPage(form, `Syllabus ${ref.code}-${ref.section}-${ref.lab}`);
  }
}
