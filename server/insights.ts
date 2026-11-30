// Numbers for the supervisor dashboard ("Insights"), for cases opened in the
// last N days. Days are counted in the viewer's own time zone.

import sql from 'mssql';
import { getPool } from './db.js';

export const INSIGHT_RANGES = [7, 30, 90] as const;

// The calendar day (YYYY-MM-DD) of a moment, in a time zone given as minutes
// ahead of UTC (Malaysia is +480).
export function localDay(moment: Date, tzOffsetMinutes: number): string {
  return new Date(moment.getTime() + tzOffsetMinutes * 60_000)
    .toISOString()
    .slice(0, 10);
}

// Adds whole days to a YYYY-MM-DD date.
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// One entry per day from the first day to today, oldest first. Days with no
// cases get 0, so the chart has no gaps.
export function buildDailySeries(
  rows: { day: string; count: number }[],
  days: number,
  today: string
): { day: string; count: number }[] {
  const counts = new Map(rows.map((r) => [r.day, r.count]));
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(today, -i);
    series.push({ day, count: counts.get(day) ?? 0 });
  }
  return series;
}

export type Insights = {
  days: number;
  totalCases: number;
  byStatus: Record<string, number>;
  bySeverity: Record<string, number>;
  perDay: { day: string; count: number }[];
  firstReply: {
    averageSeconds: number | null; // null when no case has had a reply yet
    replied: number;
    waiting: number; // open or in progress, no agent reply yet
  };
  answerFeedback: { up: number; down: number };
  caseRatings: { average: number | null; count: number };
  openKnowledgeGaps: number;
};

function countsBy(rows: { key: string; count: number }[]): Record<string, number> {
  return Object.fromEntries(rows.map((r) => [r.key, r.count]));
}

export async function getInsights(
  days: number,
  tzOffsetMinutes: number
): Promise<Insights> {
  const today = localDay(new Date(), tzOffsetMinutes);
  const since = addDays(today, -(days - 1));
  const pool = await getPool();

  // A row counts when its local day is on or after the first day of the range.
  const inRange = (column: string) =>
    `CAST(DATEADD(MINUTE, @tz, ${column}) AS DATE) >= @since`;

  const request = () =>
    pool
      .request()
      .input('tz', sql.Int, tzOffsetMinutes)
      .input('since', sql.Date, new Date(`${since}T00:00:00Z`));

  const [status, severity, perDay, firstReply, feedback, ratings, gaps] =
    await Promise.all([
      request().query(
        `SELECT status AS [key], COUNT(*) AS count FROM cases
         WHERE ${inRange('created_at')} GROUP BY status`
      ),
      request().query(
        `SELECT severity AS [key], COUNT(*) AS count FROM cases
         WHERE ${inRange('created_at')} GROUP BY severity`
      ),
      request().query(
        `SELECT CONVERT(CHAR(10), CAST(DATEADD(MINUTE, @tz, created_at) AS DATE), 23) AS day,
                COUNT(*) AS count
         FROM cases WHERE ${inRange('created_at')}
         GROUP BY CAST(DATEADD(MINUTE, @tz, created_at) AS DATE)`
      ),
      // Time from opening a case to the first message an agent sent on it.
      request().query(
        `SELECT
           AVG(CASE WHEN fr.first_reply IS NOT NULL
                    THEN CAST(DATEDIFF(SECOND, c.created_at, fr.first_reply) AS FLOAT) END)
             AS averageSeconds,
           SUM(CASE WHEN fr.first_reply IS NOT NULL THEN 1 ELSE 0 END) AS replied,
           SUM(CASE WHEN fr.first_reply IS NULL AND c.status IN ('open', 'in_progress')
                    THEN 1 ELSE 0 END) AS waiting
         FROM cases c
         OUTER APPLY (
           SELECT MIN(m.created_at) AS first_reply FROM case_messages m
           WHERE m.case_id = c.id AND m.sender_role = 'agent'
         ) fr
         WHERE ${inRange('c.created_at')}`
      ),
      request().query(
        `SELECT
           SUM(CASE WHEN f.rating = 1 THEN 1 ELSE 0 END) AS up,
           SUM(CASE WHEN f.rating = -1 THEN 1 ELSE 0 END) AS down
         FROM message_feedback f
         JOIN messages m ON m.id = f.message_id
         WHERE ${inRange('m.created_at')}`
      ),
      request().query(
        `SELECT AVG(CAST(rating AS FLOAT)) AS average, COUNT(*) AS count
         FROM cases WHERE rating IS NOT NULL AND ${inRange('rated_at')}`
      ),
      pool
        .request()
        .query('SELECT COUNT(*) AS count FROM knowledge_gaps WHERE resolved_at IS NULL'),
    ]);

  const byStatus = countsBy(status.recordset);
  const fr = firstReply.recordset[0] ?? {};
  const fb = feedback.recordset[0] ?? {};
  const rt = ratings.recordset[0] ?? {};

  return {
    days,
    totalCases: Object.values(byStatus).reduce((a, b) => a + b, 0),
    byStatus,
    bySeverity: countsBy(severity.recordset),
    perDay: buildDailySeries(perDay.recordset, days, today),
    firstReply: {
      averageSeconds: fr.averageSeconds ?? null,
      replied: fr.replied ?? 0,
      waiting: fr.waiting ?? 0,
    },
    answerFeedback: { up: fb.up ?? 0, down: fb.down ?? 0 },
    caseRatings: { average: rt.average ?? null, count: rt.count ?? 0 },
    openKnowledgeGaps: gaps.recordset[0]?.count ?? 0,
  };
}
