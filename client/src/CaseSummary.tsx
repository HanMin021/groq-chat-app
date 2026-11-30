import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { getCaseSummary } from './api';

type Props = { token: string; caseId: number };

// An AI summary shown at the top of a case for the agent. It is made fresh
// each time the case is opened (or Refresh is pressed) and is not saved.
export default function CaseSummary({ token, caseId }: Props) {
  const [summary, setSummary] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // Pressing Refresh adds one, which makes the effect below ask again.
  const [refreshes, setRefreshes] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getCaseSummary(token, caseId)
      .then((result) => {
        if (!cancelled) {
          setSummary(result.summary);
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : 'Could not summarise');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, caseId, refreshes]);

  function refresh() {
    setLoading(true);
    setError('');
    setRefreshes((n) => n + 1);
  }

  return (
    <section className="rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 via-white to-cyan-50 p-4 shadow-sm dark:border-violet-500/30 dark:from-violet-950/40 dark:via-slate-800 dark:to-cyan-950/30">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-cyan-400 via-violet-500 to-fuchsia-500 text-xs text-white">
            ✦
          </span>
          AI summary
        </h3>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="rounded-lg px-2.5 py-1 text-xs font-medium text-violet-700 transition hover:bg-violet-100 disabled:opacity-50 dark:text-violet-300 dark:hover:bg-violet-900/40"
        >
          {loading ? 'Summarising...' : '↻ Refresh'}
        </button>
      </div>

      {loading && !summary && (
        <div className="space-y-2 py-1" aria-label="Loading summary">
          <div className="h-3 w-3/4 animate-pulse rounded bg-violet-200/70 dark:bg-violet-800/40" />
          <div className="h-3 w-full animate-pulse rounded bg-violet-200/70 dark:bg-violet-800/40" />
          <div className="h-3 w-2/3 animate-pulse rounded bg-violet-200/70 dark:bg-violet-800/40" />
        </div>
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      {summary && (
        <div
          className={`prose prose-sm max-w-none dark:prose-invert prose-p:my-1 prose-ul:my-1 prose-li:my-0 ${
            loading ? 'opacity-50' : ''
          }`}
        >
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{summary}</ReactMarkdown>
        </div>
      )}

      <p className="mt-2 text-xs text-slate-400 dark:text-slate-500">
        Made by AI from the case, chats and notes. Check it against the
        transcript before acting on it.
      </p>
    </section>
  );
}
