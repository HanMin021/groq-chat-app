import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  addCaseNote,
  getAgentCase,
  listAgentUsers,
  listCaseNotes,
  listMergeCandidates,
  updateAgentCase,
  type AgentCaseDetail,
  type AgentUser,
  type CaseNote,
  type CaseStatus,
  type MergeCandidate,
} from './api';
import CaseConversation from './CaseConversation';
import CaseHistory from './CaseHistory';
import MergeCase from './MergeCase';
import CaseToArticle from './CaseToArticle';
import { onLiveEvent } from './live';
import CaseSummary from './CaseSummary';
import Stars from './Stars';
import { CATEGORIES, CATEGORY_LABELS, categoryLabel, type CaseCategory } from './categories';
import { SEVERITY_CHIP, STATUS_DOT, STATUS_LABEL, timeAgo } from './caseStyles';
import SlaBadge from './SlaBadge';
import { firstReplySummary } from './sla';
import CaseTags from './CaseTags';
import { useCaseViewers } from './useCaseViewers';

type Props = {
  token: string;
  caseId: number;
  onChanged: () => void;
  // Open on the Customer messages tab (the case has unread messages).
  startOnMessages?: boolean;
  // Shows another case (after a merge, or from "merged into #17").
  onOpenCase: (caseId: number) => void;
};

type Tab = 'overview' | 'messages' | 'chatbot' | 'notes' | 'history';

const STATUSES: CaseStatus[] = ['open', 'in_progress', 'resolved', 'closed'];

const selectClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/30 disabled:opacity-60 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-100';

const labelClass =
  'mb-1.5 block text-[10px] font-semibold tracking-[0.14em] text-slate-400 uppercase dark:text-slate-500';

// A short line under each tab's title explaining what the tab holds.
function TabIntro({ dot, children }: { dot: string; children: ReactNode }) {
  return (
    <p className="mb-4 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
      {children}
    </p>
  );
}

// A titled block inside the Overview tab.
function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-white/10 dark:bg-slate-950/40">
      <h4 className={labelClass}>{title}</h4>
      {children}
    </section>
  );
}

// One fact in the header, e.g. "Customer: someone@example.com".
function Fact({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="min-w-0">
      <dt className={labelClass.replace('mb-1.5 ', '')}>{label}</dt>
      <dd
        className="mt-0.5 truncate text-sm text-slate-800 dark:text-slate-200"
        title={title ?? value}
      >
        {value}
      </dd>
    </div>
  );
}

export default function CaseDetail({ token, caseId, onChanged, startOnMessages, onOpenCase }: Props) {
  const [detail, setDetail] = useState<AgentCaseDetail | null>(null);
  const [notes, setNotes] = useState<CaseNote[]>([]);
  const [agents, setAgents] = useState<AgentUser[]>([]);
  const [error, setError] = useState('');
  const [noteText, setNoteText] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tab, setTabState] = useState<Tab>(startOnMessages ? 'messages' : 'overview');
  const [messageCount, setMessageCount] = useState<number | null>(null);
  // How many messages the agent has seen on the Customer messages tab, so
  // messages arriving while another tab is shown get a "new" dot.
  const [seenCount, setSeenCount] = useState<number | null>(null);
  const tabRef = useRef(tab);
  // How many internal notes the agent has seen, so a note another agent
  // adds while a different tab is shown gets a "new" dot.
  const [seenNotes, setSeenNotes] = useState<number | null>(null);
  // The merge window: closed (null), open, or open on a picked case.
  const [merging, setMerging] = useState<{ target?: number } | null>(null);
  // The "Draft knowledge base article" window is open.
  const [draftingArticle, setDraftingArticle] = useState(false);
  // The same customer's case this one looks like a duplicate of, if any.
  const [likelyDuplicate, setLikelyDuplicate] = useState<MergeCandidate | null>(null);
  // Other agents who have this case open right now.
  const otherViewers = useCaseViewers(token, caseId);

  function setTab(next: Tab) {
    tabRef.current = next;
    setTabState(next);
    if (next === 'messages') setSeenCount(messageCount);
    if (next === 'notes') setSeenNotes(notes.length);
  }

  // Called by the conversation whenever its message list changes.
  const handleMessageCount = useCallback((count: number) => {
    setMessageCount(count);
    // The first load counts as seen; later ones only while the tab is shown.
    setSeenCount((seen) => (seen === null || tabRef.current === 'messages' ? count : seen));
  }, []);
  const unseenMessages =
    tab !== 'messages' && messageCount !== null && seenCount !== null
      ? Math.max(0, messageCount - seenCount)
      : 0;
  const unseenNotes =
    tab !== 'notes' && seenNotes !== null ? Math.max(0, notes.length - seenNotes) : 0;
  // Used for "5m ago" times; moves on once a minute.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      getAgentCase(token, caseId),
      listCaseNotes(token, caseId),
      listAgentUsers(token),
    ])
      .then(([d, n, a]) => {
        if (cancelled) return;
        setDetail(d);
        setNotes(n);
        setSeenNotes(n.length);
        setAgents(a);
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : 'Could not load case');
      });
    return () => {
      cancelled = true;
    };
  }, [token, caseId]);

  // Does this case look like a duplicate of another of the customer's cases?
  // Only asked for cases still being worked on; a failure just shows no hint.
  const hintWanted =
    detail !== null &&
    !detail.case.merged_into &&
    (detail.case.status === 'open' || detail.case.status === 'in_progress');
  useEffect(() => {
    if (!hintWanted) return;
    let cancelled = false;
    listMergeCandidates(token, caseId)
      .then((list) => {
        if (!cancelled) setLikelyDuplicate(list.find((c) => c.likely_duplicate) ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, caseId, hintWanted]);

  // Another agent changed the case or added a note: show it at once.
  useEffect(() => {
    let cancelled = false;
    const stop = onLiveEvent(token, (e) => {
      if (e.caseId !== caseId) return;
      if (e.kind === 'notes') {
        listCaseNotes(token, caseId)
          .then((n) => {
            if (cancelled) return;
            setNotes(n);
            if (tabRef.current === 'notes') setSeenNotes(n.length);
          })
          .catch(() => {});
      } else if (e.kind === 'case') {
        getAgentCase(token, caseId)
          .then((d) => {
            if (!cancelled) setDetail(d);
          })
          .catch(() => {});
      }
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [token, caseId]);

  async function change(changes: {
    status?: CaseStatus;
    assignedTo?: number | null;
    category?: CaseCategory;
  }) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      setDetail(await updateAgentCase(token, caseId, changes));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update case');
    } finally {
      setSaving(false);
    }
  }

  async function saveNote() {
    const text = noteText.trim();
    if (!text || addingNote) return;
    setAddingNote(true);
    setError('');
    try {
      const updated = await addCaseNote(token, caseId, text);
      setNotes(updated);
      setSeenNotes(updated.length);
      setNoteText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save note');
    } finally {
      setAddingNote(false);
    }
  }

  function handleAddNote(e: FormEvent) {
    e.preventDefault();
    saveNote();
  }

  if (error && !detail) {
    return (
      <p className="m-6 rounded-xl border border-red-300/60 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-300">
        {error}
      </p>
    );
  }
  if (!detail) {
    return (
      <div className="space-y-4 p-4 sm:p-6" aria-label="Loading case">
        <div className="h-48 animate-pulse rounded-2xl bg-slate-200/70 dark:bg-slate-800/70" />
        <div className="h-72 animate-pulse rounded-2xl bg-slate-200/70 dark:bg-slate-800/70" />
      </div>
    );
  }

  const c = detail.case;
  const merged = c.merged_into ?? null;
  const locked = saving || merged !== null;
  const replied = firstReplySummary(c);

  const tabs: { id: Tab; icon: string; label: string; count: number | null }[] = [
    { id: 'overview', icon: '📋', label: 'Overview', count: null },
    { id: 'messages', icon: '💬', label: 'Customer messages', count: messageCount },
    { id: 'chatbot', icon: '🤖', label: 'Chatbot history', count: detail.messages.length },
    { id: 'notes', icon: '🔒', label: 'Internal notes', count: notes.length },
    { id: 'history', icon: '🕓', label: 'History', count: null },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-3 sm:p-5">
      {error && (
        <p className="rounded-xl border border-red-300/60 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </p>
      )}

      {/* ---------- Header: what the case is, plus every control ---------- */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white/90 shadow-sm backdrop-blur dark:border-white/10 dark:bg-slate-900/70">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400 to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-20 h-56 w-56 rounded-full bg-blue-500/10 blur-3xl"
        />

        <div className="relative p-5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono tracking-wider text-slate-400 dark:text-slate-500">
              CASE #{c.id}
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 font-semibold tracking-wide uppercase ${
                SEVERITY_CHIP[c.severity] ?? ''
              }`}
            >
              {c.severity}
            </span>
            <span className="rounded-full border border-slate-200 bg-white/70 px-2.5 py-0.5 text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
              {categoryLabel(c.category)}
            </span>
            <SlaBadge c={c} now={now} />
            {merged === null && (
              <button
                type="button"
                onClick={() => setMerging({})}
                title="This case is about the same problem as another case of this customer"
                className="ml-auto rounded-lg border border-slate-200 bg-white/70 px-2.5 py-1 font-medium text-slate-600 transition hover:border-amber-400/70 hover:text-slate-900 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:text-white"
              >
                🔀 Merge into another case
              </button>
            )}
            {saving && (
              <span className="flex items-center gap-1.5 text-cyan-600 dark:text-cyan-300">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-cyan-400/30 border-t-cyan-500" />
                Saving...
              </span>
            )}
          </div>

          <h2 className="mt-2 text-xl font-semibold tracking-tight break-words text-slate-900 sm:text-2xl dark:text-white">
            {c.title}
          </h2>

          {otherViewers.length > 0 && (
            <div
              role="status"
              className="mt-3 flex items-center gap-2 rounded-xl border border-sky-300/70 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:border-sky-500/30 dark:bg-sky-950/30 dark:text-sky-100"
            >
              <span aria-hidden="true">👀</span>
              <span className="min-w-0">
                <strong className="font-semibold">{otherViewers.join(', ')}</strong>{' '}
                {otherViewers.length === 1 ? 'is' : 'are'} also viewing this case. Check before
                you reply so you don't both answer.
              </span>
            </div>
          )}

          {merged !== null && (
            <div
              role="status"
              className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-300/70 bg-violet-50 px-3 py-2.5 text-sm text-violet-900 dark:border-violet-500/30 dark:bg-violet-950/30 dark:text-violet-100"
            >
              <span>
                🔀 This case was merged into <strong>case #{merged}</strong>. Its messages, files
                and notes are there now.
              </span>
              <button
                type="button"
                onClick={() => onOpenCase(merged)}
                className="rounded-lg bg-violet-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-violet-500"
              >
                Open case #{merged} →
              </button>
            </div>
          )}
          {merged === null && hintWanted && likelyDuplicate && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-100">
              <span className="min-w-0">
                💡 This looks like the same problem as{' '}
                <button
                  type="button"
                  onClick={() => onOpenCase(likelyDuplicate.id)}
                  className="font-semibold underline decoration-dotted underline-offset-2"
                >
                  case #{likelyDuplicate.id}
                </button>
                : {likelyDuplicate.title}
              </span>
              <button
                type="button"
                onClick={() => setMerging({ target: likelyDuplicate.id })}
                className="rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-white transition hover:bg-amber-600"
              >
                Merge into #{likelyDuplicate.id}
              </button>
            </div>
          )}

          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <Fact label="Customer" value={c.customer_email} />
            <Fact
              label="Opened"
              value={timeAgo(c.created_at, now)}
              title={new Date(c.created_at).toLocaleString()}
            />
            <Fact
              label="Last update"
              value={timeAgo(c.updated_at, now)}
              title={new Date(c.updated_at).toLocaleString()}
            />
            {replied ? (
              <Fact
                label="First reply"
                value={`${replied.onTime ? '✓' : '⚠'} ${replied.text}`}
              />
            ) : null}
          </dl>

          <div className="mt-4">
            <span className={labelClass}>Tags</span>
            <CaseTags
              token={token}
              caseId={c.id}
              tags={c.tags ?? []}
              disabled={saving}
              onSaved={(tags) => {
                setDetail((d) => (d ? { ...d, case: { ...d.case, tags } } : d));
                onChanged();
              }}
            />
          </div>
        </div>

        {/* Controls */}
        <div className="relative grid gap-4 border-t border-slate-200/80 bg-slate-50/60 p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] dark:border-white/10 dark:bg-slate-950/30">
          <div>
            <span className={labelClass}>Status</span>
            <div
              role="group"
              aria-label="Status"
              className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:grid-cols-4 dark:border-white/10 dark:bg-slate-950/60"
            >
              {STATUSES.map((s) => {
                const active = c.status === s;
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={active}
                    disabled={locked}
                    onClick={() => !active && change({ status: s })}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium whitespace-nowrap transition disabled:cursor-not-allowed ${
                      active
                        ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-[0_0_16px_-4px_rgba(59,130,246,0.8)]'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-white' : STATUS_DOT[s]}`}
                    />
                    {STATUS_LABEL[s]}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block">
            <span className={labelClass}>Category</span>
            <select
              value={c.category}
              disabled={locked}
              onChange={(e) => change({ category: e.target.value as CaseCategory })}
              className={selectClass}
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {CATEGORY_LABELS[cat]}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className={labelClass}>Assigned to</span>
            <select
              value={c.assigned_to ?? ''}
              disabled={locked}
              onChange={(e) =>
                change({
                  assignedTo: e.target.value === '' ? null : Number(e.target.value),
                })
              }
              className={selectClass}
            >
              <option value="">Unassigned</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* ---------- Tabs ---------- */}
      <section className="min-w-0 rounded-2xl border border-slate-200/80 bg-white/90 shadow-sm backdrop-blur dark:border-white/10 dark:bg-slate-900/70">
        <div
          role="tablist"
          aria-label="Case sections"
          className="flex gap-1 overflow-x-auto border-b border-slate-200/80 p-2 dark:border-white/10"
        >
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={active}
                aria-controls={`panel-${t.id}`}
                onClick={() => setTab(t.id)}
                className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-slate-900 text-white shadow-[0_0_18px_-6px_rgba(34,211,238,0.9)] dark:bg-white/10'
                    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white'
                }`}
              >
                <span aria-hidden="true">{t.icon}</span>
                {t.label}
                {t.count !== null && (
                  <span
                    className={`rounded-full px-1.5 py-px text-[11px] font-semibold ${
                      active
                        ? 'bg-cyan-400/20 text-cyan-200'
                        : 'bg-slate-200/80 text-slate-600 dark:bg-white/10 dark:text-slate-300'
                    }`}
                  >
                    {t.count}
                  </span>
                )}
                {t.id === 'notes' && unseenNotes > 0 && (
                  <span className="rounded-full bg-amber-500 px-1.5 py-px text-[11px] font-bold text-white shadow-[0_0_10px_rgba(245,158,11,0.7)]">
                    {unseenNotes} new
                  </span>
                )}
                {t.id === 'messages' && unseenMessages > 0 && (
                  <span className="rounded-full bg-rose-500 px-1.5 py-px text-[11px] font-bold text-white shadow-[0_0_10px_rgba(244,63,94,0.8)]">
                    {unseenMessages} new
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Every tab stays mounted, so a half-written reply or note is kept
            when the agent looks at another tab. */}

        {/* Overview */}
        <div
          role="tabpanel"
          id="panel-overview"
          aria-labelledby="tab-overview"
          hidden={tab !== 'overview'}
          className="space-y-4 p-4 sm:p-5"
        >
          <CaseSummary key={c.id} token={token} caseId={c.id} />

          {/* A solved problem can become an article, so the assistant can
              answer it next time. */}
          {(c.status === 'resolved' || c.status === 'closed') && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-200/80 bg-white px-4 py-3 dark:border-violet-500/20 dark:bg-slate-950/40">
              <p className="min-w-0 flex-1 text-sm text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  Solved a new kind of problem?
                </span>{' '}
                Turn this case into a knowledge base article so the assistant can answer it next
                time.
              </p>
              <button
                type="button"
                onClick={() => setDraftingArticle(true)}
                className="shrink-0 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                📚 Draft article
              </button>
            </div>
          )}

          <div className={`grid gap-4 ${c.rating !== null ? 'md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : ''}`}>
            <Block title="Customer's description">
              <p className="max-h-64 overflow-y-auto text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300">
                {c.description}
              </p>
            </Block>

            {c.rating !== null && (
              <Block title="Customer rating">
                <div className="text-lg">
                  <Stars value={c.rating} />
                </div>
                {c.rating_comment && (
                  <p className="mt-2 border-l-2 border-amber-400/70 pl-3 text-sm whitespace-pre-wrap text-slate-600 italic dark:text-slate-300">
                    “{c.rating_comment}”
                  </p>
                )}
              </Block>
            )}
          </div>

          {/* Quick jumps to the other tabs */}
          <div className="grid gap-2 sm:grid-cols-3">
            {tabs.slice(1).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5 text-left text-sm text-slate-700 transition hover:border-cyan-400/60 hover:shadow-[0_0_14px_-6px_rgba(34,211,238,0.9)] dark:border-white/10 dark:bg-slate-950/40 dark:text-slate-200"
              >
                <span className="flex items-center gap-2">
                  <span aria-hidden="true">{t.icon}</span>
                  {t.label}
                </span>
                <span className="text-xs text-slate-400">
                  {t.count ?? '…'} →
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Customer messages */}
        <div
          role="tabpanel"
          id="panel-messages"
          aria-labelledby="tab-messages"
          hidden={tab !== 'messages'}
          className="p-4 sm:p-5"
        >
          <TabIntro dot="bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]">
            Messages between you and the customer. The customer sees everything here.
          </TabIntro>
          <CaseConversation
            key={c.id}
            token={token}
            caseId={c.id}
            viewer="agent"
            closed={c.status === 'closed'}
            onCountChange={handleMessageCount}
          />
        </div>

        {/* Chatbot history */}
        <div
          role="tabpanel"
          id="panel-chatbot"
          aria-labelledby="tab-chatbot"
          hidden={tab !== 'chatbot'}
          className="p-4 sm:p-5"
        >
          <TabIntro dot="bg-blue-400">
            What the customer asked the self-service chatbot before opening this
            case. Read-only.
          </TabIntro>
          {detail.messages.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-400 dark:border-white/10">
              The customer opened this case without chatting with the chatbot first.
            </p>
          ) : (
            <ol className="max-h-[34rem] space-y-3 overflow-y-auto pr-1">
              {detail.messages.map((m, i) => {
                const customer = m.role === 'user';
                return (
                  <li
                    key={i}
                    className={`rounded-xl border p-3 ${
                      customer
                        ? 'border-slate-200 bg-white dark:border-white/10 dark:bg-slate-950/40'
                        : 'border-blue-200/70 bg-blue-50/60 dark:border-blue-500/20 dark:bg-blue-950/20'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                        <span
                          aria-hidden="true"
                          className={`flex h-6 w-6 items-center justify-center rounded-lg text-[11px] ${
                            customer
                              ? 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              : 'bg-blue-600 text-white'
                          }`}
                        >
                          {customer ? '👤' : '🤖'}
                        </span>
                        {customer ? 'Customer' : 'Chatbot'}
                      </span>
                      <span
                        className="text-[11px] text-slate-400"
                        title={new Date(m.created_at).toLocaleString()}
                      >
                        {new Date(m.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                    {customer ? (
                      <p className="pl-8 text-sm whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">
                        {m.content}
                      </p>
                    ) : (
                      <div className="prose prose-sm max-w-none pl-8 break-words dark:prose-invert prose-p:my-1 prose-ul:my-1 prose-ol:my-1 prose-li:my-0 prose-headings:my-2">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        {/* History */}
        <div
          role="tabpanel"
          id="panel-history"
          aria-labelledby="tab-history"
          hidden={tab !== 'history'}
          className="p-4 sm:p-5"
        >
          <TabIntro dot="bg-slate-400">
            Everything that happened on this case, newest first.
          </TabIntro>
          <CaseHistory token={token} caseId={caseId} active={tab === 'history'} />
        </div>

        {/* Internal notes */}
        <div
          role="tabpanel"
          id="panel-notes"
          aria-labelledby="tab-notes"
          hidden={tab !== 'notes'}
          className="p-4 sm:p-5"
        >
          <TabIntro dot="bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]">
            Notes for other agents. Customers never see these.
          </TabIntro>

          {notes.length === 0 ? (
            <p className="mb-4 rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-400 dark:border-white/10">
              No notes yet.
            </p>
          ) : (
            <ol className="mb-4 max-h-[26rem] space-y-3 overflow-y-auto border-l border-amber-300/60 pr-1 pl-4 dark:border-amber-500/30">
              {notes.map((n) => (
                <li key={n.id} className="relative">
                  <span
                    aria-hidden="true"
                    className="absolute top-3 -left-[21px] h-2.5 w-2.5 rounded-full border-2 border-white bg-amber-400 dark:border-slate-900"
                  />
                  <div className="rounded-xl border border-amber-200/70 bg-amber-50/70 p-3 text-sm dark:border-amber-500/20 dark:bg-amber-950/20">
                    <p className="whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">
                      {n.note}
                    </p>
                    <p
                      className="mt-1.5 text-xs text-slate-500 dark:text-slate-400"
                      title={new Date(n.created_at).toLocaleString()}
                    >
                      {n.author_email} · {timeAgo(n.created_at, now)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}

          <form onSubmit={handleAddNote} className="space-y-2">
            <textarea
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  saveNote();
                }
              }}
              rows={3}
              maxLength={5000}
              placeholder="Add an internal note..."
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400">Ctrl + Enter to save</span>
              <button
                type="submit"
                disabled={addingNote || !noteText.trim()}
                className="rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:brightness-110 disabled:opacity-50"
              >
                {addingNote ? 'Saving...' : 'Add note'}
              </button>
            </div>
          </form>
        </div>
      </section>

      {draftingArticle && (
        <CaseToArticle token={token} caseId={c.id} onClose={() => setDraftingArticle(false)} />
      )}

      {merging && (
        <MergeCase
          token={token}
          caseId={c.id}
          initialTarget={merging.target}
          onClose={() => setMerging(null)}
          onMerged={(target) => {
            setMerging(null);
            onChanged();
            onOpenCase(target);
          }}
        />
      )}
    </div>
  );
}
