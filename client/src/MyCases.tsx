import { useCallback, useEffect, useRef, useState } from 'react';
import ToastStack from './Toasts';
import { useToasts } from './useToasts';
import { findIncreases } from './useTitleCount';
import { listMyCases, type MyCase } from './api';
import CaseConversation from './CaseConversation';
import CaseRating from './CaseRating';
import ConsoleLogo from './ConsoleLogo';
import ThemeToggle from './ThemeToggle';
import { categoryLabel } from './categories';
import { caseFromAddress, clearCaseFromAddress } from './caseLink';
import { SEVERITY_BAR, SEVERITY_CHIP, STATUS_DOT, STATUS_LABEL } from './caseStyles';
import { onCaseChange } from './live';
import { GLASS_CARD, HEADER_BUTTON } from './ui';
import SignedInAs, { type Account } from './SignedInAs';

type Props = {
  token: string;
  onBack: () => void;
  onLogout: () => void;
  account: Account;
  // Open this case's messages straight away (from a "new reply" pop-up).
  initialOpenId?: number | null;
};

// The steps a case goes through, shown as a progress tracker.
const STEPS = ['open', 'in_progress', 'resolved', 'closed'];

function StatusTracker({ status }: { status: string }) {
  const current = STEPS.indexOf(status);
  return (
    <ol
      className="mt-4 flex items-start gap-1.5"
      aria-label={`Status: ${STATUS_LABEL[status] ?? status}`}
    >
      {STEPS.map((step, i) => {
        const done = i <= current;
        return (
          <li key={step} className="flex flex-1 flex-col gap-1.5">
            <span
              className={`h-1.5 rounded-full transition ${
                done
                  ? 'bg-gradient-to-r from-cyan-400 to-blue-600 shadow-[0_0_10px_-2px_rgba(34,211,238,0.8)]'
                  : 'bg-slate-200 dark:bg-white/10'
              }`}
            />
            <span
              className={`text-[11px] ${
                i === current
                  ? 'font-semibold text-cyan-700 dark:text-cyan-300'
                  : done
                    ? 'text-slate-500 dark:text-slate-400'
                    : 'text-slate-400 dark:text-slate-600'
              }`}
            >
              {STATUS_LABEL[step]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export default function MyCases({ token, onBack, onLogout, account, initialOpenId }: Props) {
  const [cases, setCases] = useState<MyCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // A link from an email (…/?case=12) or a pop-up opens that case's messages
  // straight away.
  const [openId, setOpenId] = useState<number | null>(
    () => initialOpenId ?? caseFromAddress()
  );
  // The open case, for the refresh (which runs outside React's render).
  const openRef = useRef(openId);
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();
  const seenUnread = useRef(new Map<number, number>());

  useEffect(clearCaseFromAddress, []);

  // Opens (or with null, closes) a case's messages. Opening them marks the
  // replies as read.
  const openCase = useCallback((id: number | null, scroll = false) => {
    openRef.current = id;
    setOpenId(id);
    if (id === null) return;
    setCases((prev) => prev.map((x) => (x.id === id ? { ...x, unread_replies: 0 } : x)));
    if (scroll) {
      requestAnimationFrame(() =>
        document.getElementById(`case-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      );
    }
  }, []);

  // Once the list has loaded, scroll to the case the email linked to.
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || loading || openId === null) return;
    document.getElementById(`case-${openId}`)?.scrollIntoView({ block: 'start' });
    scrolled.current = true;
  }, [loading, openId]);

  useEffect(() => {
    let cancelled = false;

    function load() {
      listMyCases(token)
        .then((data) => {
          if (cancelled) return;
          // Newest case first.
          setCases([...data].sort((a, b) => b.id - a.id));
          setError('');
          // A pop-up for each new agent reply, except on the open case
          // (its messages update by themselves).
          const replied = findIncreases(
            seenUnread.current,
            data.map((c) => [c.id, c.unread_replies ?? 0])
          );
          for (const id of replied) {
            if (id === openRef.current && !document.hidden) continue;
            const c = data.find((x) => x.id === id)!;
            pushToast({
              title: `💬 Support replied on case #${c.id}`,
              body: c.title,
              onOpen: () => openCase(c.id, true),
            });
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setError(
              err instanceof Error ? err.message : 'Could not load your cases'
            );
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }

    load();

    // Refresh every 10 seconds, but only while this tab is visible.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 10000);
    // And at once when the server says one of the cases changed.
    const stopLive = onCaseChange(token, () => load());

    return () => {
      cancelled = true;
      stopLive();
      clearInterval(timer);
    };
  }, [token, pushToast, openCase]);

  // The open case's replies are being read, so they never count as new.
  const unreadOf = (c: MyCase) => (c.id === openId ? 0 : (c.unread_replies ?? 0));

  // Counts for the summary tiles at the top.
  const active = cases.filter((c) => c.status === 'open' || c.status === 'in_progress').length;
  const done = cases.filter((c) => c.status === 'resolved' || c.status === 'closed').length;
  const unread = cases.reduce((sum, c) => sum + unreadOf(c), 0);
  const tiles = [
    { label: 'Active cases', value: active, accent: 'from-cyan-400 to-blue-600' },
    { label: 'Resolved', value: done, accent: 'from-emerald-400 to-teal-500' },
    { label: 'New replies', value: unread, accent: 'from-rose-400 to-pink-500' },
  ];

  return (
    // overflow-clip (not overflow-hidden): a hidden-overflow box can still be
    // scrolled by scrollIntoView, which would push the whole page up.
    <div className="relative flex h-dvh flex-col overflow-clip bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Faint grid and glow behind everything, in their own clipped layer */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-clip">
        <div className="console-grid absolute inset-0" />
        <div className="absolute -top-40 left-1/3 h-96 w-[40rem] rounded-full bg-cyan-400/10 blur-3xl" />
      </div>

      <header className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/70 px-3 py-2.5 backdrop-blur-md sm:px-6 sm:py-3 dark:border-white/10 dark:bg-slate-950/70">
        <h1 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
          <ConsoleLogo className="h-9 w-9 drop-shadow-[0_4px_12px_rgba(59,130,246,0.45)]" />
          <span className="leading-tight">
            <span className="block">
              My{' '}
              <span className="bg-gradient-to-r from-cyan-500 to-blue-600 bg-clip-text text-transparent">
                cases
              </span>
            </span>
            <span className="block text-[10px] font-medium tracking-[0.18em] text-slate-400 uppercase">
              Avaya Support
            </span>
          </span>
        </h1>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <ThemeToggle />
          <button onClick={onBack} className={HEADER_BUTTON}>
            ← <span className="hidden sm:inline">Back to chat</span>
            <span className="sm:hidden">Chat</span>
          </button>
          <SignedInAs account={account} onLogout={onLogout} />
        </div>
      </header>

      <main className="relative flex-1 overflow-y-auto px-3 py-6 sm:px-4">
        <div className="mx-auto max-w-3xl space-y-4">
          {/* Summary tiles */}
          {!loading && cases.length > 0 && (
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {tiles.map((t) => (
                <div key={t.label} className={`relative overflow-hidden p-3 sm:p-4 ${GLASS_CARD}`}>
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${t.accent}`}
                  />
                  <p className="text-2xl font-semibold tabular-nums sm:text-3xl">{t.value}</p>
                  <p className="mt-0.5 text-[10px] font-semibold tracking-[0.14em] text-slate-400 uppercase sm:text-[11px]">
                    {t.label}
                  </p>
                </div>
              ))}
            </div>
          )}

          {loading && (
            <div className="space-y-3" aria-label="Loading your cases">
              {[0, 1].map((i) => (
                <div key={i} className="h-40 animate-pulse rounded-2xl bg-slate-200/70 dark:bg-slate-800/70" />
              ))}
            </div>
          )}

          {error && (
            <p className="rounded-xl border border-red-300/60 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </p>
          )}

          {!loading && !error && cases.length === 0 && (
            <div className="flex flex-col items-center gap-3 pt-16 text-center">
              <ConsoleLogo className="h-14 w-14 opacity-90 drop-shadow-[0_8px_24px_rgba(59,130,246,0.5)]" />
              <p className="max-w-sm text-sm text-slate-500 dark:text-slate-400">
                You haven’t opened any cases yet. Use “📝 Open a case” in the chat
                to create one.
              </p>
            </div>
          )}

          {cases.map((c) => (
            <article
              key={c.id}
              id={`case-${c.id}`}
              className={`relative scroll-mt-4 overflow-hidden py-4 pr-4 pl-5 ${GLASS_CARD} ${
                openId === c.id ? 'border-cyan-400/60 shadow-[0_0_0_1px_rgba(34,211,238,0.25),0_12px_32px_-16px_rgba(37,99,235,0.6)]' : ''
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 w-1 ${SEVERITY_BAR[c.severity] ?? ''}`}
              />

              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] tracking-wider text-slate-400">
                    CASE #{c.id}
                  </p>
                  <h2 className="mt-0.5 font-semibold break-words text-slate-900 dark:text-white">
                    {c.title}
                  </h2>
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1.5 text-xs">
                  {unreadOf(c) > 0 && (
                    <span className="flex items-center gap-1.5 rounded-full bg-rose-500 px-2 py-0.5 font-semibold text-white shadow-[0_0_10px_rgba(244,63,94,0.7)]">
                      <span className="relative flex h-1.5 w-1.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75 motion-reduce:animate-none" />
                        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-white" />
                      </span>
                      {unreadOf(c)} new {unreadOf(c) === 1 ? 'reply' : 'replies'}
                    </span>
                  )}
                  <span className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/70 px-2.5 py-0.5 font-medium text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-200">
                    <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[c.status] ?? ''}`} />
                    {STATUS_LABEL[c.status] ?? c.status}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-semibold tracking-wide uppercase ${
                      SEVERITY_CHIP[c.severity] ?? ''
                    }`}
                  >
                    {c.severity}
                  </span>
                </div>
              </div>

              <p className="mt-3 text-sm whitespace-pre-wrap break-words text-slate-600 dark:text-slate-300">
                {c.description}
              </p>

              {c.merged_into ? (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-violet-300/60 bg-violet-50 px-3 py-2.5 text-sm text-violet-900 dark:border-violet-500/30 dark:bg-violet-950/30 dark:text-violet-100">
                  <span>
                    🔀 This case was about the same problem as case #{c.merged_into}, so we combined
                    them. Your messages and files are in case #{c.merged_into} now.
                  </span>
                  {cases.some((x) => x.id === c.merged_into) && (
                    <button
                      type="button"
                      onClick={() => openCase(c.merged_into, true)}
                      className="rounded-lg bg-violet-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-violet-500"
                    >
                      Go to case #{c.merged_into} →
                    </button>
                  )}
                </div>
              ) : (
                <StatusTracker status={c.status} />
              )}

              <p className="mt-3 text-xs text-slate-400">
                {categoryLabel(c.category)} · Opened{' '}
                {new Date(c.created_at).toLocaleString()} · Last updated{' '}
                {new Date(c.updated_at).toLocaleString()}
              </p>

              {(c.status === 'resolved' || c.status === 'closed') && !c.merged_into && (
                <CaseRating
                  token={token}
                  caseItem={c}
                  onRated={(data) =>
                    setCases([...data].sort((a, b) => b.id - a.id))
                  }
                />
              )}

              {!c.merged_into && (
                <button
                  onClick={() => openCase(openId === c.id ? null : c.id)}
                  aria-expanded={openId === c.id}
                  className={`mt-4 rounded-xl px-3.5 py-1.5 text-sm font-medium transition ${
                    unreadOf(c) > 0
                      ? 'bg-gradient-to-r from-rose-500 to-pink-500 text-white shadow-[0_6px_18px_-8px_rgba(244,63,94,0.9)] hover:brightness-110'
                      : openId === c.id
                        ? 'border border-cyan-400/60 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                        : 'border border-slate-200 bg-white/70 text-slate-600 hover:border-cyan-400/60 hover:text-slate-900 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {openId === c.id
                    ? 'Hide messages'
                    : unreadOf(c) > 0
                      ? '💬 Read the new reply'
                      : '💬 Messages'}
                </button>
              )}

              {openId === c.id && !c.merged_into && (
                <div className="mt-3">
                  <CaseConversation
                    token={token}
                    caseId={c.id}
                    viewer="customer"
                    closed={c.status === 'closed'}
                  />
                </div>
              )}
            </article>
          ))}
        </div>
      </main>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
