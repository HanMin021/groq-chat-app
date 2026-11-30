import { useEffect, useState } from 'react';
import { listAgentCases, type AgentCaseSummary } from './api';
import CaseDetail from './CaseDetail';
import AgentSkills from './AgentSkills';
import { CATEGORIES, CATEGORY_LABELS, categoryLabel } from './categories';

type Props = {
  token: string;
  onTryAssistant: () => void;
  onLogout: () => void;
  onOpenKb: () => void;
  onOpenInsights: () => void;
};

const severityStyle: Record<string, string> = {
  urgent: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  high: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
  medium: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  low: 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300',
};

const statusLabel: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

// How often the case list checks for new or changed cases.
const REFRESH_MS = 10000;

const selectClass =
  'rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-700 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200';

export default function AgentDashboard({
  token,
  onTryAssistant,
  onLogout,
  onOpenKb,
  onOpenInsights,
}: Props) {
  const [cases, setCases] = useState<AgentCaseSummary[]>([]);
  const [status, setStatus] = useState('');
  const [severity, setSeverity] = useState('');
  const [category, setCategory] = useState('');
  // '' = everyone's cases, 'me' = assigned to me, 'unassigned' = nobody's yet
  const [assignee, setAssignee] = useState('');
  const [showSkills, setShowSkills] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // Bumping this number makes the list load again (Refresh, or after a case changes).
  const [reloadKey, setReloadKey] = useState(0);

  // Cases created after the dashboard was opened get a "New" badge until
  // the agent opens them.
  const [openedAt] = useState(() => Date.now());
  const [viewedIds, setViewedIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    let cancelled = false;

    function fetchCases() {
      listAgentCases(token, { status, severity, category, assignee })
        .then((data) => {
          if (cancelled) return;
          setCases(data);
          setError('');
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : 'Could not load cases');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }

    fetchCases();

    // Check for new cases every 10 seconds while this tab is visible, and
    // straight away when the agent comes back to the tab.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') fetchCases();
    }, REFRESH_MS);
    function onVisible() {
      if (document.visibilityState === 'visible') fetchCases();
    }
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, status, severity, category, assignee, reloadKey]);

  function isNew(c: AgentCaseSummary) {
    return (
      new Date(c.created_at).getTime() > openedAt && !viewedIds.has(c.id)
    );
  }

  function selectCase(id: number) {
    setSelectedId(id);
    setViewedIds((prev) => new Set(prev).add(id));
  }

  const newCount = cases.filter(isNew).length;

  function load() {
    setReloadKey((k) => k + 1);
  }

  return (
    <div className="flex h-dvh flex-col bg-slate-50 dark:bg-slate-900">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5 sm:px-6 sm:py-3 dark:border-slate-700 dark:bg-slate-800">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Agent dashboard
        </h1>
        {/* On phones the buttons show only their icons */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
          <button
            onClick={() => setShowSkills(true)}
            title="My skills"
            className="rounded-lg bg-slate-100 px-2 py-1 text-sm font-medium whitespace-nowrap text-slate-600 transition hover:bg-slate-200 sm:px-3 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
          >
            🎯<span className="hidden sm:inline"> My skills</span>
          </button>
          <button
            onClick={onOpenInsights}
            title="Insights"
            className="rounded-lg bg-slate-100 px-2 py-1 text-sm font-medium whitespace-nowrap text-slate-600 transition hover:bg-slate-200 sm:px-3 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
          >
            📊<span className="hidden sm:inline"> Insights</span>
          </button>
          <button
            onClick={onOpenKb}
            title="Knowledge base"
            className="rounded-lg bg-indigo-600 px-2 py-1 text-sm font-medium whitespace-nowrap text-white transition hover:bg-indigo-700 sm:px-3"
          >
            📚<span className="hidden sm:inline"> Knowledge base</span>
          </button>
          <button
            onClick={onTryAssistant}
            title="Try the assistant"
            className="rounded-lg bg-slate-100 px-2 py-1 text-sm font-medium whitespace-nowrap text-slate-600 transition hover:bg-slate-200 sm:px-3 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
          >
            ✦<span className="hidden sm:inline"> Try the assistant</span>
          </button>
          <button
            onClick={onLogout}
            className="text-sm whitespace-nowrap text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            Log out
          </button>
        </div>
      </header>

      {showSkills && (
        <AgentSkills token={token} onClose={() => setShowSkills(false)} />
      )}

      <div className="flex min-h-0 flex-1">
        {/* Left side: filters and the case list. On phones it hides while a case is open. */}
        <section
          className={`min-w-0 flex-col border-r border-slate-200 md:flex md:w-1/2 dark:border-slate-700 ${
            selectedId === null ? 'flex w-full' : 'hidden'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-3 sm:px-4 dark:border-slate-700 dark:bg-slate-800">
            <select
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
              className={selectClass}
              aria-label="Filter by agent"
            >
              <option value="">Everyone's cases</option>
              <option value="me">Assigned to me</option>
              <option value="unassigned">Unassigned</option>
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className={selectClass}
              aria-label="Filter by category"
            >
              <option value="">All categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={selectClass}
              aria-label="Filter by status"
            >
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="in_progress">In progress</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className={selectClass}
              aria-label="Filter by severity"
            >
              <option value="">All severities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
            {newCount > 0 && (
              <span className="ml-auto rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                {newCount} new
              </span>
            )}
            <button
              onClick={load}
              title="The list also updates by itself every 10 seconds"
              className={`${newCount > 0 ? '' : 'ml-auto'} rounded-lg bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600`}
            >
              ↻ Refresh
            </button>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {loading && (
              <p className="p-2 text-sm text-slate-400">Loading cases...</p>
            )}
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
                {error}
              </p>
            )}
            {!loading && !error && cases.length === 0 && (
              <p className="p-2 text-sm text-slate-400">No cases found.</p>
            )}

            {cases.map((c) => (
              <button
                key={c.id}
                onClick={() => selectCase(c.id)}
                className={`block w-full rounded-xl border px-4 py-3 text-left transition ${
                  c.id === selectedId
                    ? 'border-indigo-400 bg-indigo-50 dark:border-indigo-500 dark:bg-indigo-950'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {isNew(c) && (
                      <span className="shrink-0 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                        New
                      </span>
                    )}
                    <span className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                      #{c.id} {c.title}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                      severityStyle[c.severity] ?? ''
                    }`}
                  >
                    {c.severity}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-500 dark:text-slate-400">
                  <span>{statusLabel[c.status] ?? c.status}</span>
                  <span>{categoryLabel(c.category)}</span>
                  <span>{c.customer_email}</span>
                  <span>
                    {c.assigned_email
                      ? `Assigned: ${c.assigned_email}`
                      : 'Unassigned'}
                  </span>
                  <span>{new Date(c.created_at).toLocaleString()}</span>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Right side: case details. On phones it takes the whole screen. */}
        <section
          className={`min-w-0 flex-1 overflow-y-auto md:block ${
            selectedId === null ? 'hidden' : 'block'
          }`}
        >
          {selectedId === null ? (
            <p className="p-6 text-sm text-slate-400">
              Select a case to see its details.
            </p>
          ) : (
            <>
              <button
                onClick={() => setSelectedId(null)}
                className="m-3 mb-0 rounded-lg bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600 hover:bg-slate-200 md:hidden dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
              >
                ← Back to cases
              </button>
              <CaseDetail
                key={selectedId}
                token={token}
                caseId={selectedId}
                onChanged={load}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}