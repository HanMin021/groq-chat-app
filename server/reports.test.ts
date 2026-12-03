import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  buildReportWorkbook,
  buildSummary,
  hoursBetween,
  localTime,
  reportFileName,
  type ReportRow,
} from './reports.js';

function row(overrides: Partial<ReportRow>): ReportRow {
  return {
    id: 1,
    title: 'Case',
    customer_email: 'c@example.com',
    category: 'audio',
    severity: 'medium',
    status: 'open',
    assigned_email: 'agent@example.com',
    created_at: new Date('2026-12-01T00:00:00Z'),
    first_reply_at: null,
    finished_at: null,
    rating: null,
    rating_comment: null,
    customer_messages: 1,
    agent_messages: 0,
    files: 0,
    language: null,
    merged_into: null,
    ...overrides,
  };
}

describe('hoursBetween', () => {
  it('counts hours with one decimal', () => {
    expect(hoursBetween(new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T01:30:00Z'))).toBe(1.5);
  });
  it('is empty without an end, or when the end is before the start', () => {
    expect(hoursBetween(new Date(), null)).toBeNull();
    expect(hoursBetween(new Date('2026-12-02'), new Date('2026-12-01'))).toBeNull();
  });
});

describe('buildSummary', () => {
  const rows = [
    row({ id: 1, first_reply_at: new Date('2026-12-01T02:00:00Z'), rating: 5, status: 'resolved' }),
    row({ id: 2, first_reply_at: new Date('2026-12-01T04:00:00Z'), rating: 3, status: 'closed' }),
    row({ id: 3, assigned_email: null, category: 'login', status: 'in_progress' }),
    row({ id: 4, status: 'closed', merged_into: 1 }),
  ];
  const s = buildSummary(rows);

  it('leaves merged duplicates out of the totals', () => {
    expect(s.merged).toBe(1);
    expect(s.total.cases).toBe(3);
  });

  it('works out averages from the cases that have a value', () => {
    expect(s.total.avgFirstReplyHours).toBe(3);
    expect(s.total.avgRating).toBe(4);
    expect(s.total.ratings).toBe(2);
    expect(s.total.active).toBe(1);
    expect(s.total.finished).toBe(2);
  });

  it('groups per agent (with Unassigned), category and status', () => {
    expect(s.byAgent.map((l) => [l.name, l.cases])).toEqual([
      ['agent@example.com', 2],
      ['Unassigned', 1],
    ]);
    expect(s.byCategory.map((l) => l.name)).toEqual(['Audio & call quality', 'Login & accounts']);
    expect(s.byStatus.map((l) => [l.name, l.cases])).toEqual([
      ['In progress', 1],
      ['Resolved', 1],
      ['Closed', 1],
    ]);
  });

  it('has no averages when nothing was replied to or rated', () => {
    const empty = buildSummary([row({})]);
    expect(empty.total.avgFirstReplyHours).toBeNull();
    expect(empty.total.avgRating).toBeNull();
  });
});

describe('dates', () => {
  it('moves times into the viewer time zone', () => {
    expect(localTime(new Date('2026-12-01T20:00:00Z'), 480)!.toISOString()).toBe('2026-12-02T04:00:00.000Z');
    expect(localTime(null, 480)).toBeNull();
  });
  it('names the file after the viewer local date', () => {
    expect(reportFileName(new Date('2026-12-01T20:00:00Z'), 480)).toBe('cases-2026-12-02.xlsx');
    expect(reportFileName(new Date('2026-12-01T20:00:00Z'), 0)).toBe('cases-2026-12-01.xlsx');
  });
});

describe('buildReportWorkbook', () => {
  async function read(buffer: Buffer) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    return wb;
  }

  it('has a Cases sheet with one row per case and a Summary sheet', async () => {
    const wb = await read(
      await buildReportWorkbook(
        [
          row({ id: 7, title: 'No audio', first_reply_at: new Date('2026-12-01T01:00:00Z'), language: 'Malay' }),
          row({ id: 6, merged_into: 7, status: 'closed' }),
        ],
        { filters: 'Status: Open', tzOffsetMinutes: 480, now: new Date('2026-12-03T00:00:00Z') }
      )
    );
    const cases = wb.getWorksheet('Cases')!;
    expect(cases.getRow(1).getCell(1).value).toBe('Case #');
    expect(cases.rowCount).toBe(3);
    const first = cases.getRow(2);
    expect(first.getCell(1).value).toBe(7);
    expect(first.getCell(2).value).toBe('No audio');
    expect(first.getCell(4).value).toBe('Audio & call quality');
    expect(first.getCell(10).value).toBe(1);
    expect(first.getCell(18).value).toBe('Malay');
    expect(cases.getRow(3).getCell(19).value).toBe('#7');
    // Opened 2026-12-01 00:00 UTC is 08:00 in Malaysia.
    expect((first.getCell(8).value as Date).toISOString()).toBe('2026-12-01T08:00:00.000Z');

    const summary = wb.getWorksheet('Summary')!;
    const text = summary.getSheetValues().flat().map(String).join(' | ');
    expect(text).toContain('Status: Open');
    expect(text).toContain('UTC+08:00');
    expect(text).toContain('1 merged duplicate case is left out');
  });

  it('keeps text that looks like a formula as plain text', async () => {
    const wb = await read(
      await buildReportWorkbook([row({ title: '=HYPERLINK("http://evil","x")' })], {
        filters: 'None',
        tzOffsetMinutes: 0,
        now: new Date(),
      })
    );
    const cell = wb.getWorksheet('Cases')!.getRow(2).getCell(2);
    expect(cell.type).toBe(ExcelJS.ValueType.String);
    expect(cell.value).toBe('=HYPERLINK("http://evil","x")');
  });
});
