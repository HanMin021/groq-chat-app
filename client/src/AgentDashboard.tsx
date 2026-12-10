import { useCallback, useEffect, useRef, useState } from 'react';
import {
  downloadCasesReport,
  listAgentCases,
  listTags,
  type AgentCaseSummary,
  type TagCount,
} from './api';
import BulkActions from './BulkActions';
import SlaBadge from './SlaBadge';
import { saveBlob } from './files';
import CaseDetail from './CaseDetail';
import ConsoleLogo from './ConsoleLogo';
import ThemeToggle from './ThemeToggle';
import AgentSettings from './AgentSettings';
import ToastStack from './Toasts';
import { useToasts } from './useToasts';
import { findIncreases, useTitleCount } from './useTitleCount';
import { CATEGORIES, CATEGORY_LABELS, categoryLabel } from './categories';
import { caseFromAddress, clearCaseFromAddress } from './caseLink';
import { onCaseChange } from './live';
import {
  SEVERITY_BAR,
  SEVERITY_CHIP,
  STATUS_DOT,
  STATUS_LABEL,
  timeAgo,
} from './caseStyles';
import SignedInAs, { type Account } from './SignedInAs';

type Props = {
  token: string;
  onTryAssistant: () => void;
  onLogout: () => void;
  account: Account;
  onOpenKb: () => void;
  onOpenInsights: () => void;
};

// How often the case list checks for new or changed cases.
const REFRESH_MS = 10000;
// Wait this long after the last key press before searching.
const SEARCH_DELAY_MS = 300;

const selectClass =
  'min-w-0 rounded-lg border border-slate-200 bg-white/90 px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/30 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-200';

const headerButton =
  'rounded-xl border border-slate-200 bg-white/70 px-2 py-1.5 text-sm font-medium whitespace-nowrap text-slate-600 transition hover:border-cyan-400/60 hover:text-slate-900 hover:shadow-[0_0_14px_-6px_rgba(34,211,238,0.9)] sm:px-3 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:text-white';

export default function AgentDashboard({
  token,
  onTryAssistant,
  onLogout,
  account,
  onOpenKb,
  onOpenInsights,
}: Props) {
  const [cases, setCases] = useState<AgentCaseSummary[]>([]);
  const [status, setStatus] = useState('');
  const [severity, setSeverity] = useState('');
  const [category, setCategory] = useState('');
  // '' = everyone's cases, 'me' = assigned to me, 'unassigned' = nobody's yet
  const [assignee, setAssignee] = useState('');
  // What is typed in the search box, and the same text once typing pauses.
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  // '' = any time, '1d', '7d' or '30d'
  const [created, setCreated] = useState('');
  // '' = any tag, otherwise only cases with this tag
  const [tag, setTag] = useState('');
  const [tagOptions, setTagOptions] = useState<TagCount[]>([]);
  // Picking cases for a bulk change.
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const [bulkMessage, setBulkMessage] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchText.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [searchText]);
  const filtering = Boolean(search || created || status || severity || category || assignee || tag);

  function clearFilters() {
    setSearchText('');
    setSearch('');
    setCreated('');
    setStatus('');
    setSeverity('');
    setCategory('');
    setAssignee('');
    setTag('');
  }

  function togglePicked(id: number) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function stopPicking() {
    setPicking(false);
    setPicked(new Set());
  }
  // Downloading the Excel report of the cases in the list.
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  async function exportCases() {
    if (exporting) return;
    setExporting(true);
    setExportError('');
    try {
      const { blob, fileName } = await downloadCasesReport(token, {
        status,
        severity,
        category,
        assignee,
        q: search,
        created,
        tag,
      });
      saveBlob(blob, fileName);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Could not download the report');
    } finally {
      setExporting(false);
    }
  }
  const [showSettings, setShowSettings] = useState(false);
  const closeSettings = useCallback(() => setShowSettings(false), []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // A link from an email (…/?case=12) opens that case straight away.
  const [selectedId, setSelectedId] = useState<number | null>(caseFromAddress);
  // The open case, for the list refresh (which runs outside React's render).
  const selectedRef = useRef(selectedId);
  // Open the case on its Customer messages tab when it had unread messages.
  const [openOnMessages, setOpenOnMessages] = useState(false);
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();
  // The newest customer message per case, to notice new ones.
  const lastMessageIds = useRef(new Map<number, number>());

  useEffect(clearCaseFromAddress, []);

  // Bumping this number makes the list load again (Refresh, or after a case changes).
  const [reloadKey, setReloadKey] = useState(0);

  // Cases created after the dashboard was opened get a "New" badge until
  // the agent opens them.
  const [openedAt] = useState(() => Date.now());
  const [viewedIds, setViewedIds] = useState<Set<number>>(() => new Set());

  // Opens a case (or goes back to the list with null).
  const showCase = useCallback((id: number | null, unread = 0) => {
    selectedRef.current = id;
    setSelectedId(id);
    setOpenOnMessages(unread > 0);
    if (id === null) return;
    setViewedIds((prev) => new Set(prev).add(id));
    // Opening the case reads its messages, so the badge goes straight away.
    setCases((prev) => prev.map((c) => (c.id === id ? { ...c, unread_messages: 0 } : c)));
  }, []);
  // Used for "5m ago" times; moves on once a minute.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;

    function fetchCases() {
      listAgentCases(token, { status, severity, category, assignee, q: search, created, tag })
        .then((data) => {
          if (cancelled) return;
          setCases(data);
          setError('');
          // A pop-up for each case with a new customer message, except the
          // open one (its conversation updates by itself).
          const changed = findIncreases(
            lastMessageIds.current,
            data.map((c) => [c.id, c.last_customer_message_id ?? 0])
          );
          for (const id of changed) {
            // The open case's conversation updates by itself, unless the
            // agent is in another tab.
            if (id === selectedRef.current && !document.hidden) continue;
            const c = data.find((x) => x.id === id)!;
            pushToast({
              title: `💬 New message on case #${c.id}`,
              body: `${c.customer_email}: ${c.title}`,
              onOpen: () => showCase(c.id, 1),
            });
          }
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
    // And at once when the server says a case changed.
    const stopLive = onCaseChange(token, () => fetchCases());

    return () => {
      cancelled = true;
      stopLive();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, status, severity, category, assignee, search, created, tag, reloadKey, pushToast, showCase]);

  // The tags in use, for the tag filter. Loaded again after changes.
  useEffect(() => {
    let cancelled = false;
    listTags(token)
      .then((t) => {
        if (!cancelled) setTagOptions(t);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, reloadKey]);

  function isNew(c: AgentCaseSummary) {
    return (
      new Date(c.created_at).getTime() > openedAt && !viewedIds.has(c.id)
    );
  }

  // Unread customer messages; the open case's are being read already.
  function unreadOf(c: AgentCaseSummary) {
    return c.id === selectedId ? 0 : (c.unread_messages ?? 0);
  }

  const newCount = cases.filter(isNew).length;
  const unreadCases = cases.filter((c) => unreadOf(c) > 0).length;
  const unreadTotal = cases.reduce((sum, c) => sum + unreadOf(c), 0);
  useTitleCount(unreadTotal);

  function load() {
    setReloadKey((k) => k + 1);
  }

  return (
    // overflow-clip (not overflow-hidden): a hidden-overflow box can still be
    // scrolled by scrollIntoView, which would push the whole page up.
    <div className="relative flex h-dvh flex-col overflow-clip bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Faint grid and glow behind everything, in their own clipped layer */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-clip">
        <div className="console-grid absolute inset-0" />
        <div className="absolute -top-40 left-1/3 h-80 w-[36rem] rounded-full bg-cyan-400/10 blur-3xl" />
      </div>

      <header className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/70 px-3 py-2.5 backdrop-blur-md sm:px-6 sm:py-3 dark:border-white/10 dark:bg-slate-950/70">
        <h1 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
          <ConsoleLogo className="h-9 w-9 drop-shadow-[0_4px_12px_rgba(59,130,246,0.45)]" />
          <span className="leading-tight">
            <span className="block">
              Agent{' '}
              <span className="bg-gradient-to-r from-cyan-500 to-blue-600 bg-clip-text text-transparent">
                console
              </span>
            </span>
            <span className="block text-[10px] font-medium tracking-[0.18em] text-slate-400 uppercase">
              Avaya Support
            </span>
          </span>
        </h1>
        {/* On phones the buttons show only their icons */}
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <ThemeToggle />
          <button onClick={() => setShowSettings(true)} title="My settings" className={headerButton}>
            ⚙️<span className="hidden sm:inline"> My settings</span>
          </button>
          <button onClick={onOpenInsights} title="Insights" className={headerButton}>
            📊<span className="hidden sm:inline"> Insights</span>
          </button>
          <button
            onClick={onOpenKb}
            title="Knowledge base"
            className="rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 px-2 py-1.5 text-sm font-medium whitespace-nowrap text-white shadow-sm transition hover:brightness-110 sm:px-3"
          >
            📚<span className="hidden sm:inline"> Knowledge base</span>
          </button>
          <button onClick={onTryAssistant} title="Try the assistant" className={headerButton}>
            ✦<span className="hidden sm:inline"> Try the assistant</span>
          </button>
          <SignedInAs account={account} onLogout={onLogout} />
        </div>
      </header>

      {showSettings && (
        <AgentSettings token={token} onClose={closeSettings} />
      )}

      <div className="relative flex min-h-0 flex-1">
        {/* Left side: filters and the case list. On phones it hides while a case is open. */}
        <section
          className={`min-w-0 flex-col border-r border-slate-200/80 bg-white/40 backdrop-blur-sm md:flex md:w-[22rem] md:shrink-0 lg:w-[26rem] dark:border-white/10 dark:bg-slate-950/40 ${
            selectedId === null ? 'flex w-full' : 'hidden'
          }`}
        >
          <div className="space-y-2 border-b border-slate-200/80 px-3 py-3 dark:border-white/10">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-[11px] font-semibold tracking-[0.16em] text-slate-500 uppercase dark:text-slate-400">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:animate-none" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                {filtering ? 'Matching' : 'Live queue'} · {cases.length}
              </p>
              <div className="flex items-center gap-2">
                {unreadCases > 0 && (
                  <span
                    title="Cases with customer messages nobody has read yet"
                    className="rounded-full border border-rose-400/50 bg-rose-500/10 px-2.5 py-0.5 text-xs font-semibold text-rose-700 dark:text-rose-300"
                  >
                    💬 {unreadCases}
                  </span>
                )}
                {newCount > 0 && (
                  <span className="rounded-full border border-emerald-400/50 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {newCount} new
                  </span>
                )}
                <button
                  onClick={() => (picking ? stopPicking() : setPicking(true))}
                  aria-pressed={picking}
                  title="Pick several cases to change them all at once"
                  className={`rounded-lg px-2 py-1 text-xs font-medium transition ${
                    picking
                      ? 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-200'
                      : 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white'
                  }`}
                >
                  ☑ Select
                </button>
                <button
                  onClick={exportCases}
                  disabled={exporting || cases.length === 0}
                  title={
                    filtering
                      ? 'Download the cases matching your search and filters as an Excel file'
                      : 'Download all cases as an Excel file'
                  }
                  className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  {exporting ? '⏳ Exporting...' : '⬇ Export'}
                </button>
                <button
                  onClick={load}
                  title="The list also updates by itself every 10 seconds"
                  className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  ↻ Refresh
                </button>
              </div>
            </div>
            {bulkMessage && (
              <p role="status" className="flex items-start justify-between gap-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                <span className="min-w-0">{bulkMessage}</span>
                <button
                  type="button"
                  onClick={() => setBulkMessage('')}
                  aria-label="Dismiss"
                  className="shrink-0 rounded px-1 hover:bg-emerald-100 dark:hover:bg-emerald-500/20"
                >
                  ✕
                </button>
              </p>
            )}
            {exportError && (
              <p role="alert" className="rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:bg-red-950/50 dark:text-red-300">
                {exportError}
              </p>
            )}
            <div className="relative">
              <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-slate-400">
                🔍
              </span>
              <input
                ref={searchRef}
                type="search"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setSearchText('');
                }}
                maxLength={100}
                placeholder="Search cases, messages, notes, emails or #id"
                aria-label="Search cases"
                className="w-full rounded-lg border border-slate-200 bg-white/90 py-1.5 pr-8 pl-8 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/30 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-100 [&::-webkit-search-cancel-button]:hidden"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchText('');
                    searchRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  ✕
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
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
              <select
                value={created}
                onChange={(e) => setCreated(e.target.value)}
                className={selectClass}
                aria-label="Filter by date created"
              >
                <option value="">Any time</option>
                <option value="1d">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
              </select>
              <select
                value={tag}
                onChange={(e) => setTag(e.target.value)}
                className={selectClass}
                aria-label="Filter by tag"
              >
                <option value="">All tags</option>
                {/* Keep the chosen tag listed even if no case has it any more */}
                {tag && !tagOptions.some((t) => t.tag === tag) && <option value={tag}>#{tag}</option>}
                {tagOptions.map((t) => (
                  <option key={t.tag} value={t.tag}>
                    #{t.tag} ({t.count})
                  </option>
                ))}
              </select>
              {filtering && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="col-span-2 rounded-lg px-2 py-1 text-xs font-medium text-cyan-700 transition hover:bg-cyan-50 dark:text-cyan-300 dark:hover:bg-cyan-500/10"
                >
                  ✕ Clear filters
                </button>
              )}
            </div>
            {picking && cases.length > 0 && (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setPicked(new Set(cases.map((c) => c.id)))}
                  className="rounded-lg px-2 py-1 font-medium text-cyan-700 transition hover:bg-cyan-50 dark:text-cyan-300 dark:hover:bg-cyan-500/10"
                >
                  Pick all {cases.length} shown
                </button>
                {picked.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setPicked(new Set())}
                    className="rounded-lg px-2 py-1 font-medium text-slate-500 transition hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-white/10"
                  >
                    Clear picks
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-3">
            {loading && (
              <div className="space-y-2" aria-label="Loading cases">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-20 animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800/70"
                  />
                ))}
              </div>
            )}
            {error && (
              <p className="rounded-xl border border-red-300/60 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-300">
                {error}
              </p>
            )}
            {!loading && !error && cases.length === 0 && (
              <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-400 dark:border-white/10">
                {filtering ? 'No cases match your search or filters.' : 'No cases found.'}
                {filtering && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="mt-2 block w-full text-xs font-medium text-cyan-700 hover:underline dark:text-cyan-300"
                  >
                    Clear search and filters
                  </button>
                )}
              </p>
            )}

            {cases.map((c) => {
              const selected = c.id === selectedId;
              const unread = unreadOf(c);
              const isPicked = picked.has(c.id);
              return (
                <button
                  key={c.id}
                  onClick={() => (picking ? togglePicked(c.id) : showCase(c.id, unread))}
                  aria-pressed={picking ? isPicked : undefined}
                  aria-current={selected ? 'true' : undefined}
                  aria-label={
                    unread > 0
                      ? `Case #${c.id}: ${c.title}. ${unread} new customer ${unread === 1 ? 'message' : 'messages'}.`
                      : undefined
                  }
                  className={`relative block w-full overflow-hidden rounded-xl border py-3 pr-3 pl-4 text-left transition ${
                    picking && isPicked
                      ? 'border-cyan-500 bg-cyan-50 ring-2 ring-cyan-400/60 dark:bg-cyan-500/10'
                      : selected
                      ? 'border-cyan-400/70 bg-gradient-to-r from-cyan-50 to-violet-50 shadow-[0_0_0_1px_rgba(34,211,238,0.3),0_10px_28px_-14px_rgba(139,92,246,0.7)] dark:from-cyan-500/10 dark:to-violet-500/10'
                      : unread > 0
                        ? 'border-rose-400/70 bg-rose-50/90 shadow-[0_0_0_1px_rgba(244,63,94,0.2),0_10px_26px_-14px_rgba(244,63,94,0.7)] hover:-translate-y-px dark:bg-rose-500/10'
                        : 'border-slate-200/80 bg-white/80 hover:-translate-y-px hover:border-slate-300 hover:shadow-md dark:border-white/10 dark:bg-slate-900/60 dark:hover:border-white/20'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`absolute inset-y-0 left-0 w-1 ${SEVERITY_BAR[c.severity] ?? ''}`}
                  />
                  <div className="flex items-start justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      {picking && (
                        <span
                          aria-hidden="true"
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold ${
                            isPicked
                              ? 'border-cyan-500 bg-cyan-500 text-white'
                              : 'border-slate-300 bg-white dark:border-white/20 dark:bg-slate-900'
                          }`}
                        >
                          {isPicked ? '✓' : ''}
                        </span>
                      )}
                      {unread > 0 && (
                        <span className="flex shrink-0 items-center gap-1 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-[0_0_10px_rgba(244,63,94,0.8)]">
                          <span className="relative flex h-1.5 w-1.5">
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75 motion-reduce:animate-none" />
                            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
                          </span>
                          {unread} new
                        </span>
                      )}
                      {isNew(c) && (
                        <span className="shrink-0 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase shadow-[0_0_10px_rgba(16,185,129,0.7)]">
                          New
                        </span>
                      )}
                      <span className="truncate text-sm font-medium">
                        <span className="font-mono text-xs text-slate-400">#{c.id}</span>{' '}
                        {c.title}
                      </span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${
                        SEVERITY_CHIP[c.severity] ?? ''
                      }`}
                    >
                      {c.severity}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="flex items-center gap-1.5">
                      <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[c.status] ?? ''}`} />
                      {STATUS_LABEL[c.status] ?? c.status}
                    </span>
                    <span>{categoryLabel(c.category)}</span>
                    {c.merged_into ? (
                      <span className="rounded-full bg-violet-100 px-2 py-px font-medium text-violet-700 dark:bg-violet-500/20 dark:text-violet-200">
                        🔀 Merged into #{c.merged_into}
                      </span>
                    ) : null}
                    <span title={new Date(c.created_at).toLocaleString()}>
                      {timeAgo(c.created_at, now)}
                    </span>
                    <SlaBadge c={c} now={now} />
                  </div>
                  {c.tags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {c.tags.map((t) => (
                        <span
                          key={t}
                          className="rounded-full bg-indigo-500/10 px-1.5 py-px text-[10px] font-medium text-indigo-700 dark:text-indigo-200"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500">
                    <span className="truncate">{c.customer_email}</span>
                    <span
                      className={`shrink-0 truncate ${
                        c.assigned_email ? '' : 'font-medium text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {c.assigned_email ? `→ ${c.assigned_email}` : 'Unassigned'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          {picking && (
            <BulkActions
              token={token}
              ids={[...picked]}
              onCancel={stopPicking}
              onDone={(message) => {
                setBulkMessage(message);
                stopPicking();
                load();
              }}
            />
          )}
        </section>

        {/* Right side: case details. On phones it takes the whole screen. */}
        <section
          className={`min-w-0 flex-1 overflow-y-auto md:block ${
            selectedId === null ? 'hidden' : 'block'
          }`}
        >
          {selectedId === null ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <ConsoleLogo className="h-16 w-16 opacity-90 drop-shadow-[0_8px_24px_rgba(59,130,246,0.5)]" />
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Select a case to see its AI summary, conversation and notes.
              </p>
            </div>
          ) : (
            <>
              <button
                onClick={() => showCase(null)}
                className="m-3 mb-0 rounded-xl border border-slate-200 bg-white/70 px-3 py-1 text-sm font-medium text-slate-600 md:hidden dark:border-white/10 dark:bg-white/5 dark:text-slate-200"
              >
                ← Back to cases
              </button>
              <CaseDetail
                key={selectedId}
                token={token}
                caseId={selectedId}
                onChanged={load}
                startOnMessages={openOnMessages}
                onOpenCase={(id) => showCase(id)}
              />
            </>
          )}
        </section>
      </div>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
