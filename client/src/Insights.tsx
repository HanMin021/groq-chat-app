import { useEffect, useState, type ReactNode } from 'react';
import { getInsights, type Insights as InsightsData } from './api';

type Props = {
  token: string;
  onBack: () => void;
  onLogout: () => void;
  onOpenKb: () => void;
};

const RANGES = [7, 30, 90] as const;

const STATUS_ROWS = [
  ['open', 'Open'],
  ['in_progress', 'In progress'],
  ['resolved', 'Resolved'],
  ['closed', 'Closed'],
] as const;

const SEVERITY_ROWS = [
  ['urgent', 'Urgent'],
  ['high', 'High'],
  ['medium', 'Medium'],
  ['low', 'Low'],
] as const;

// "45s", "12m", "3h 20m", "2d 4h"
function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

function shortDate(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
}

// A round number just above the largest value, for the chart's top line.
function niceMax(value: number): number {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * step >= value) return m * step;
  }
  return value;
}

function Tile({
  label,
  value,
  detail,
  children,
}: {
  label: string;
  value: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
        {label}
      </p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
        {value}
      </p>
      {detail && (
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{detail}</p>
      )}
      {children}
    </div>
  );
}

// Horizontal bars with the number written beside each bar.
function BarList({
  title,
  rows,
  counts,
}: {
  title: string;
  rows: readonly (readonly [string, string])[];
  counts: Record<string, number | undefined>;
}) {
  const max = Math.max(1, ...rows.map(([key]) => counts[key] ?? 0));
  return (
    <section className="viz rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
      <h2 className="mb-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
        {title}
      </h2>
      <ul className="space-y-2.5">
        {rows.map(([key, label]) => {
          const count = counts[key] ?? 0;
          return (
            <li key={key} className="grid grid-cols-[6.5rem_1fr_2.5rem] items-center gap-3 text-sm">
              <span className="text-slate-600 dark:text-slate-300">{label}</span>
              <span className="h-3 rounded-r bg-slate-100 dark:bg-slate-700/60">
                <span
                  className="block h-full rounded-r-[4px] bg-[var(--series-1)] transition-all"
                  style={{ width: `${(count / max) * 100}%` }}
                />
              </span>
              <span className="text-right tabular-nums text-slate-900 dark:text-slate-100">
                {count}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Column chart of cases opened per day, with a tooltip on hover and a table view.
function PerDayChart({ perDay }: { perDay: InsightsData['perDay'] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const top = niceMax(Math.max(0, ...perDay.map((d) => d.count)));
  const gap = perDay.length > 40 ? 1 : 2;
  const labelEvery = Math.ceil(perDay.length / 7);
  const point = hovered === null ? null : perDay[hovered];

  return (
    <section className="viz rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Cases opened per day
        </h2>
        <button
          type="button"
          onClick={() => setAsTable(!asTable)}
          className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700"
        >
          {asTable ? 'Show chart' : 'Show as table'}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-64 overflow-y-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 dark:text-slate-400">
                <th className="py-1 font-medium">Day</th>
                <th className="py-1 text-right font-medium">Cases</th>
              </tr>
            </thead>
            <tbody className="tabular-nums text-slate-800 dark:text-slate-200">
              {[...perDay].reverse().map((d) => (
                <tr key={d.day} className="border-t border-slate-100 dark:border-slate-700">
                  <td className="py-1">{shortDate(d.day)}</td>
                  <td className="py-1 text-right">{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-[2rem_1fr] gap-2">
          {/* Y axis: 0, half and top */}
          <div className="relative h-48 text-right text-[11px] tabular-nums text-slate-400">
            <span className="absolute top-0 right-0 -translate-y-1/2">{top}</span>
            <span className="absolute top-1/2 right-0 -translate-y-1/2">{top / 2}</span>
            <span className="absolute bottom-0 right-0 translate-y-1/2">0</span>
          </div>

          <div>
            <div
              className="relative flex h-48 items-end border-b border-slate-300 dark:border-slate-600"
              style={{ gap }}
              onMouseLeave={() => setHovered(null)}
            >
              {/* Recessive grid lines at the top and half way */}
              <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-slate-200 dark:border-slate-700" />
              <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-slate-200 dark:border-slate-700" />

              {perDay.map((d, i) => (
                <button
                  key={d.day}
                  type="button"
                  onMouseEnter={() => setHovered(i)}
                  onFocus={() => setHovered(i)}
                  onBlur={() => setHovered(null)}
                  aria-label={`${shortDate(d.day)}: ${d.count} case${d.count === 1 ? '' : 's'}`}
                  className="relative flex h-full flex-1 items-end outline-none"
                >
                  <span
                    className={`block w-full rounded-t-[4px] transition-opacity ${
                      hovered !== null && hovered !== i ? 'opacity-50' : ''
                    } ${d.count > 0 ? 'bg-[var(--series-1)]' : ''}`}
                    style={{ height: `${(d.count / top) * 100}%` }}
                  />
                </button>
              ))}

              {point && hovered !== null && (
                <div
                  className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-white shadow-lg dark:bg-slate-100 dark:text-slate-900"
                  style={{ left: `${((hovered + 0.5) / perDay.length) * 100}%` }}
                >
                  <span className="font-medium">{shortDate(point.day)}</span>
                  {' · '}
                  {point.count} case{point.count === 1 ? '' : 's'}
                </div>
              )}
            </div>

            {/* X axis: a few dates only, so they never overlap */}
            <div className="mt-1 flex text-[11px] text-slate-400" style={{ gap }}>
              {perDay.map((d, i) => (
                <span key={d.day} className="flex-1 text-center">
                  {(perDay.length - 1 - i) % labelEvery === 0 ? (
                    <span className="inline-block whitespace-nowrap">{shortDate(d.day)}</span>
                  ) : null}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default function Insights({ token, onBack, onLogout, onOpenKb }: Props) {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<InsightsData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    getInsights(token, days)
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : 'Could not load insights');
      });
    return () => {
      cancelled = true;
    };
  }, [token, days]);

  const fb = data?.answerFeedback;
  const fbTotal = fb ? fb.up + fb.down : 0;
  const openNow = data
    ? (data.byStatus.open ?? 0) + (data.byStatus.in_progress ?? 0)
    : 0;

  return (
    <div className="flex h-screen flex-col bg-slate-50 dark:bg-slate-900">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3 dark:border-slate-700 dark:bg-slate-800">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Insights
        </h1>
        <div className="flex items-center gap-4">
          <button
            onClick={onBack}
            className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600 transition hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
          >
            ← Back to dashboard
          </button>
          <button
            onClick={onLogout}
            className="text-sm text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            Log out
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-4 py-6">
        <div className="mx-auto max-w-5xl space-y-4">
          {/* Filter row: the time range applies to everything on the page */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Cases opened, answers rated and cases rated in the last {days} days.
            </p>
            <div
              role="group"
              aria-label="Time range"
              className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-sm dark:border-slate-700 dark:bg-slate-800"
            >
              {RANGES.map((r) => (
                <button
                  key={r}
                  onClick={() => setDays(r)}
                  aria-pressed={days === r}
                  className={`rounded-md px-3 py-1 font-medium transition ${
                    days === r
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  {r} days
                </button>
              ))}
            </div>
          </div>

          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
              {error}
            </p>
          )}

          {!data && !error && <p className="text-sm text-slate-400">Loading insights...</p>}

          {data && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                <Tile
                  label="Cases opened"
                  value={String(data.totalCases)}
                  detail={`${openNow} still open or in progress`}
                />
                <Tile
                  label="Avg time to first reply"
                  value={
                    data.firstReply.averageSeconds === null
                      ? '—'
                      : formatDuration(data.firstReply.averageSeconds)
                  }
                  detail={
                    data.firstReply.replied === 0
                      ? 'No agent replies yet'
                      : `Across ${data.firstReply.replied} case${data.firstReply.replied === 1 ? '' : 's'} with a reply`
                  }
                />
                <Tile
                  label="Waiting for first reply"
                  value={String(data.firstReply.waiting)}
                  detail="Open cases no agent has answered"
                />
                <Tile
                  label="Helpful answers"
                  value={fbTotal === 0 ? '—' : `${Math.round((fb!.up / fbTotal) * 100)}%`}
                  detail={
                    fbTotal === 0
                      ? 'No answers rated yet'
                      : `👍 ${fb!.up} · 👎 ${fb!.down}`
                  }
                />
                <Tile
                  label="Avg case rating"
                  value={
                    data.caseRatings.average === null
                      ? '—'
                      : `${data.caseRatings.average.toFixed(1)} / 5`
                  }
                  detail={
                    data.caseRatings.count === 0
                      ? 'No cases rated yet'
                      : `From ${data.caseRatings.count} rating${data.caseRatings.count === 1 ? '' : 's'}`
                  }
                />
                <Tile
                  label="Knowledge gaps"
                  value={String(data.openKnowledgeGaps)}
                  detail="Questions waiting for an article"
                >
                  {data.openKnowledgeGaps > 0 && (
                    <button
                      onClick={onOpenKb}
                      className="mt-2 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Open the knowledge base →
                    </button>
                  )}
                </Tile>
              </div>

              <PerDayChart perDay={data.perDay} />

              <div className="grid gap-4 md:grid-cols-2">
                <BarList title="Cases by status" rows={STATUS_ROWS} counts={data.byStatus} />
                <BarList title="Cases by severity" rows={SEVERITY_ROWS} counts={data.bySeverity} />
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
