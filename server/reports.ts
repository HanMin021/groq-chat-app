import ExcelJS from 'exceljs';
import sql from 'mssql';
import { getPool } from './db.js';
import { caseFilterSql, type CaseFilter } from './cases.js';

// The case report agents download as an Excel file: one row per case on
// the "Cases" sheet, and totals per agent, category and status on "Summary".
// The same filters as the case list decide which cases are included.

// More than this is too much for one download; the summary says so.
export const MAX_REPORT_CASES = 10000;

export type ReportRow = {
  id: number;
  title: string;
  customer_email: string;
  category: string;
  severity: string;
  status: string;
  assigned_email: string | null;
  created_at: Date;
  first_reply_at: Date | null;
  // When the case was last marked resolved or closed (null when it is still
  // being worked on, or was closed before the case history existed).
  finished_at: Date | null;
  rating: number | null;
  rating_comment: string | null;
  customer_messages: number;
  agent_messages: number;
  files: number;
  // The language the customer writes in, when it is not English.
  language: string | null;
  merged_into: number | null;
};

export async function loadReportRows(filter: CaseFilter): Promise<ReportRow[]> {
  const pool = await getPool();
  const request = pool.request();
  const where = caseFilterSql(request, filter);
  const result = await request.input('max', sql.Int, MAX_REPORT_CASES + 1).query(
    `SELECT TOP (@max) c.id, c.title, u.email AS customer_email, c.category, c.severity,
            c.status, a.email AS assigned_email, c.created_at, c.rating, c.rating_comment,
            c.merged_into,
            (SELECT MIN(m.created_at) FROM case_messages m
             WHERE m.case_id = c.id AND m.sender_role = 'agent') AS first_reply_at,
            CASE WHEN c.status IN ('resolved', 'closed') THEN
              (SELECT MAX(e.created_at) FROM case_events e
               WHERE e.case_id = c.id AND e.kind = 'status'
                 AND (e.detail LIKE '%>resolved' OR e.detail LIKE '%>closed'))
            END AS finished_at,
            (SELECT COUNT(*) FROM case_messages m
             WHERE m.case_id = c.id AND m.sender_role = 'customer') AS customer_messages,
            (SELECT COUNT(*) FROM case_messages m
             WHERE m.case_id = c.id AND m.sender_role = 'agent') AS agent_messages,
            (SELECT COUNT(*) FROM case_attachments f
             WHERE f.case_id = c.id AND f.message_id IS NOT NULL) AS files,
            (SELECT TOP 1 m.language FROM case_messages m
             WHERE m.case_id = c.id AND m.sender_role = 'customer'
               AND m.language IS NOT NULL AND m.language NOT LIKE 'English%'
             ORDER BY m.id DESC) AS language
     FROM cases c
     JOIN users u ON u.id = c.user_id
     LEFT JOIN users a ON a.id = c.assigned_to
     WHERE ${where}
     ORDER BY c.id DESC`
  );
  return result.recordset as ReportRow[];
}

// ---------- Working out the numbers (no database: easy to test) ----------

export function hoursBetween(from: Date, to: Date | null): number | null {
  if (!to) return null;
  const hours = (new Date(to).getTime() - new Date(from).getTime()) / 3600000;
  return hours < 0 ? null : Math.round(hours * 10) / 10;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}

export type SummaryLine = {
  name: string;
  cases: number;
  active: number; // open or in progress
  finished: number; // resolved or closed
  avgFirstReplyHours: number | null;
  avgRating: number | null;
  ratings: number;
};

function summarise(name: string, rows: ReportRow[]): SummaryLine {
  const replyHours = rows
    .map((r) => hoursBetween(r.created_at, r.first_reply_at))
    .filter((h): h is number => h !== null);
  const ratings = rows.map((r) => r.rating).filter((x): x is number => x !== null);
  return {
    name,
    cases: rows.length,
    active: rows.filter((r) => r.status === 'open' || r.status === 'in_progress').length,
    finished: rows.filter((r) => r.status === 'resolved' || r.status === 'closed').length,
    avgFirstReplyHours: average(replyHours),
    avgRating: average(ratings),
    ratings: ratings.length,
  };
}

function groupBy(rows: ReportRow[], key: (r: ReportRow) => string): Map<string, ReportRow[]> {
  const groups = new Map<string, ReportRow[]>();
  for (const r of rows) {
    const k = key(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return groups;
}

export const CATEGORY_NAMES: Record<string, string> = {
  login: 'Login & accounts',
  audio: 'Audio & call quality',
  routing: 'Routing & queues',
  reports: 'Reports & dashboards',
  upgrades: 'Upgrades & patches',
  licences: 'Licences & contracts',
  other: 'Other',
};

export const STATUS_NAMES: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

export type ReportSummary = {
  total: SummaryLine;
  byAgent: SummaryLine[];
  byCategory: SummaryLine[];
  byStatus: SummaryLine[];
  // Duplicates merged into another case: left out of the totals.
  merged: number;
};

// Totals for the Summary sheet. Merged duplicates are left out: their
// messages are counted on the case they were merged into.
export function buildSummary(all: ReportRow[]): ReportSummary {
  const rows = all.filter((r) => r.merged_into === null);
  const byName = (a: SummaryLine, b: SummaryLine) => b.cases - a.cases || a.name.localeCompare(b.name);
  return {
    total: summarise('All cases', rows),
    byAgent: [...groupBy(rows, (r) => r.assigned_email ?? 'Unassigned')]
      .map(([name, g]) => summarise(name, g))
      .sort(byName),
    byCategory: [...groupBy(rows, (r) => CATEGORY_NAMES[r.category] ?? r.category)]
      .map(([name, g]) => summarise(name, g))
      .sort(byName),
    byStatus: Object.keys(STATUS_NAMES)
      .map((s) => summarise(STATUS_NAMES[s]!, rows.filter((r) => r.status === s)))
      .filter((l) => l.cases > 0),
    merged: all.length - rows.length,
  };
}

// ---------- The Excel file ----------

// Excel has no time zones: dates are written as the viewer's local time.
export function localTime(date: Date | null, tzOffsetMinutes: number): Date | null {
  return date ? new Date(new Date(date).getTime() + tzOffsetMinutes * 60000) : null;
}

// The file name, e.g. cases-2026-12-03.xlsx (the viewer's own date).
export function reportFileName(now: Date, tzOffsetMinutes: number): string {
  return `cases-${localTime(now, tzOffsetMinutes)!.toISOString().slice(0, 10)}.xlsx`;
}

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E293B' },
};
const DATE_FORMAT = 'yyyy-mm-dd hh:mm';

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = HEADER_FILL;
  row.alignment = { vertical: 'middle' };
  row.height = 20;
}

function tzLabel(tzOffsetMinutes: number): string {
  const sign = tzOffsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(tzOffsetMinutes);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

export async function buildReportWorkbook(
  all: ReportRow[],
  info: { filters: string; tzOffsetMinutes: number; now: Date }
): Promise<Buffer> {
  const tz = info.tzOffsetMinutes;
  const truncated = all.length > MAX_REPORT_CASES;
  const rows = truncated ? all.slice(0, MAX_REPORT_CASES) : all;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Avaya Support Assistant';
  wb.created = info.now;

  // ----- Sheet 1: one row per case -----
  const sheet = wb.addWorksheet('Cases', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = [
    { header: 'Case #', key: 'id', width: 9 },
    { header: 'Title', key: 'title', width: 40 },
    { header: 'Customer', key: 'customer', width: 30 },
    { header: 'Category', key: 'category', width: 22 },
    { header: 'Severity', key: 'severity', width: 10 },
    { header: 'Status', key: 'status', width: 12 },
    { header: 'Assigned to', key: 'agent', width: 30 },
    { header: 'Opened', key: 'opened', width: 17, style: { numFmt: DATE_FORMAT } },
    { header: 'First reply', key: 'firstReply', width: 17, style: { numFmt: DATE_FORMAT } },
    { header: 'Hours to first reply', key: 'replyHours', width: 12, style: { numFmt: '0.0' } },
    { header: 'Resolved / closed', key: 'finished', width: 17, style: { numFmt: DATE_FORMAT } },
    { header: 'Hours to resolve', key: 'finishHours', width: 12, style: { numFmt: '0.0' } },
    { header: 'Rating (1-5)', key: 'rating', width: 9 },
    { header: 'Rating comment', key: 'ratingComment', width: 36 },
    { header: 'Customer messages', key: 'customerMessages', width: 11 },
    { header: 'Agent replies', key: 'agentMessages', width: 10 },
    { header: 'Files', key: 'files', width: 7 },
    { header: 'Language', key: 'language', width: 12 },
    { header: 'Merged into', key: 'mergedInto', width: 10 },
  ];
  styleHeader(sheet.getRow(1));
  sheet.getRow(1).alignment = { vertical: 'middle', wrapText: true };
  sheet.getRow(1).height = 32;

  for (const r of rows) {
    sheet.addRow({
      id: r.id,
      title: r.title,
      customer: r.customer_email,
      category: CATEGORY_NAMES[r.category] ?? r.category,
      severity: r.severity.charAt(0).toUpperCase() + r.severity.slice(1),
      status: STATUS_NAMES[r.status] ?? r.status,
      agent: r.assigned_email ?? 'Unassigned',
      opened: localTime(r.created_at, tz),
      firstReply: localTime(r.first_reply_at, tz),
      replyHours: hoursBetween(r.created_at, r.first_reply_at),
      finished: localTime(r.finished_at, tz),
      finishHours: hoursBetween(r.created_at, r.finished_at),
      rating: r.rating,
      ratingComment: r.rating_comment ?? '',
      customerMessages: r.customer_messages,
      agentMessages: r.agent_messages,
      files: r.files,
      language: r.language ?? 'English',
      mergedInto: r.merged_into ? `#${r.merged_into}` : '',
    });
  }
  if (rows.length > 0) {
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sheet.columnCount } };
  }

  // ----- Sheet 2: totals -----
  const summary = buildSummary(rows);
  const s = wb.addWorksheet('Summary');
  s.columns = [
    { key: 'name', width: 34 },
    { key: 'cases', width: 10 },
    { key: 'active', width: 14 },
    { key: 'finished', width: 16 },
    { key: 'reply', width: 20 },
    { key: 'rating', width: 14 },
    { key: 'ratings', width: 10 },
  ];
  s.addRow(['Case report']).font = { bold: true, size: 14 };
  s.addRow(['Made on', localTime(info.now, tz)]).getCell(2).numFmt = DATE_FORMAT;
  s.addRow(['Times are in', tzLabel(tz)]);
  s.addRow(['Filters', info.filters]);
  s.addRow(['Cases in the file', rows.length]);
  if (truncated) {
    s.addRow([`Only the newest ${MAX_REPORT_CASES} cases are included. Use the filters to narrow the report.`]).font = {
      bold: true,
      color: { argb: 'FFB91C1C' },
    };
  }
  if (summary.merged > 0) {
    s.addRow([
      `${summary.merged} merged duplicate ${summary.merged === 1 ? 'case is' : 'cases are'} left out of the totals below.`,
    ]);
  }

  const table = (title: string, first: string, lines: SummaryLine[]) => {
    s.addRow([]);
    s.addRow([title]).font = { bold: true, size: 12 };
    styleHeader(
      s.addRow([first, 'Cases', 'Open / in progress', 'Resolved / closed', 'Avg hours to first reply', 'Avg rating', 'Ratings'])
    );
    for (const l of lines) {
      const row = s.addRow([l.name, l.cases, l.active, l.finished, l.avgFirstReplyHours, l.avgRating, l.ratings]);
      row.getCell(5).numFmt = '0.0';
      row.getCell(6).numFmt = '0.0';
    }
  };
  table('Overall', '', [summary.total]);
  table('Per agent', 'Agent', summary.byAgent);
  table('Per category', 'Category', summary.byCategory);
  table('Per status', 'Status', summary.byStatus);
  s.addRow([]);
  s.addRow([
    'Hours are counted from when the case was opened. "Resolved / closed" is empty for cases closed before the case history was recorded.',
  ]).font = { italic: true, color: { argb: 'FF64748B' } };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
