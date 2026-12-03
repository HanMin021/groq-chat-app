import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  listAgentCaseMessages,
  listCaseMessages,
  sendAgentCaseMessage,
  sendCaseMessage,
  sendTyping,
  suggestCaseReply,
  type CaseMessage,
} from './api';
import { onCaseChange, onLiveEvent } from './live';
import SavedReplies from './SavedReplies';

type Props = {
  token: string;
  caseId: number;
  // Who is looking at the conversation. Decides which routes are used.
  viewer: 'customer' | 'agent';
  // Customers cannot reply on a closed case.
  closed?: boolean;
  // Told how many messages there are whenever the list changes.
  onCountChange?: (count: number) => void;
};

const POLL_MS = 5000;
// While writing, tell the other side at most this often...
const TYPING_SEND_MS = 3000;
// ...and they show "is typing" until this long after the last one.
const TYPING_SHOW_MS = 6000;

export default function CaseConversation({
  token,
  caseId,
  viewer,
  closed,
  onCountChange,
}: Props) {
  const [messages, setMessages] = useState<CaseMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  // Agents only: the AI's suggested reply, which they edit before sending.
  const [suggesting, setSuggesting] = useState(false);
  const [draftSources, setDraftSources] = useState<string[] | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  // Who else is writing a reply right now, if anyone.
  const [typing, setTyping] = useState<'agent' | 'customer' | null>(null);
  const lastTypingSent = useRef(0);

  // Show "… is typing" when the server says so; hide it after a few
  // seconds of silence, or when their message arrives.
  useEffect(() => {
    let timer: number | undefined;
    const stop = onLiveEvent(token, (e) => {
      if (e.caseId !== caseId) return;
      if (e.kind === 'typing') {
        setTyping(e.role);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setTyping(null), TYPING_SHOW_MS);
      } else if (e.kind === 'case') {
        window.clearTimeout(timer);
        setTyping(null);
      }
    });
    return () => {
      stop();
      window.clearTimeout(timer);
      setTyping(null);
    };
  }, [token, caseId]);

  // Called on every key press in the reply box.
  function noteTyping(value: string) {
    if (!value.trim()) return;
    const now = Date.now();
    if (now - lastTypingSent.current < TYPING_SEND_MS) return;
    lastTypingSent.current = now;
    void sendTyping(token, caseId, viewer);
  }

  // Load the messages now, then check for new ones every few seconds.
  useEffect(() => {
    let cancelled = false;
    const load = viewer === 'agent' ? listAgentCaseMessages : listCaseMessages;

    async function refresh() {
      if (document.hidden) return; // do nothing while the tab is in the background
      try {
        const data = await load(token, caseId);
        if (!cancelled) {
          setMessages(data);
          onCountChange?.(data.length);
          setError('');
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Could not load messages'
          );
        }
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }

    refresh();
    const timer = setInterval(refresh, POLL_MS);
    // At once when the server says this case changed.
    const stopLive = onCaseChange(token, (id) => {
      if (id === caseId) void refresh();
    });
    return () => {
      cancelled = true;
      stopLive();
      clearInterval(timer);
    };
  }, [token, caseId, viewer, onCountChange]);

  // Scroll to the newest message when the number of messages changes.
  useEffect(() => {
    if (messages.length !== lastCount.current) {
      lastCount.current = messages.length;
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError('');
    try {
      const send = viewer === 'agent' ? sendAgentCaseMessage : sendCaseMessage;
      const updated = await send(token, caseId, body);
      setMessages(updated);
      onCountChange?.(updated.length);
      setText('');
      setDraftSources(null);
      lastTypingSent.current = 0;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message');
    } finally {
      setSending(false);
    }
  }

  // Fills the reply box with an AI draft. Nothing is sent until the agent
  // presses Send.
  async function handleSuggest() {
    if (suggesting) return;
    if (
      text.trim() !== '' &&
      !window.confirm('Replace what you have written with an AI suggestion?')
    ) {
      return;
    }
    setSuggesting(true);
    setError('');
    try {
      const result = await suggestCaseReply(token, caseId);
      setText(result.reply);
      setDraftSources(result.sources);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not suggest a reply');
    } finally {
      setSuggesting(false);
    }
  }

  // Nobody can send messages on a closed case.
  const cannotReply = closed === true;

  return (
    <div className="space-y-3">
      <div
        ref={listRef}
        className={`space-y-3 overflow-y-auto rounded-xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-white/10 dark:bg-slate-950/50 ${
          viewer === 'agent' ? 'max-h-[30rem] min-h-48' : 'max-h-72'
        }`}
      >
        {loaded && messages.length === 0 && (
          <p className="text-sm text-slate-400">
            {viewer === 'customer'
              ? 'No messages yet. A support agent will reply here.'
              : 'No messages yet. Write to the customer below.'}
          </p>
        )}
        {!loaded && <p className="text-sm text-slate-400">Loading messages...</p>}

        {messages.map((m) => {
          const mine = m.sender_role === viewer;
          return (
            <div
              key={m.id}
              className={mine ? 'flex justify-end' : 'flex justify-start'}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${
                  mine
                    ? 'rounded-br-md bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-[0_6px_20px_-8px_rgba(124,58,237,0.7)]'
                    : 'rounded-bl-md border border-slate-200 bg-white text-slate-900 shadow-sm dark:border-white/10 dark:bg-slate-800/80 dark:text-slate-100'
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p
                  className={`mt-1 text-xs ${
                    mine ? 'text-indigo-100/80' : 'text-slate-400'
                  }`}
                >
                  {m.sender_role === 'agent' ? 'Support agent' : 'Customer'} ·{' '}
                  {new Date(m.created_at).toLocaleString()}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Always rendered, so screen readers announce it when it appears. */}
      <p aria-live="polite" className="flex h-4 items-center gap-2 px-1 text-xs text-slate-500 dark:text-slate-400">
        {typing && (
          <>
            <span aria-hidden="true" className="flex gap-0.5">
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  className="h-1.5 w-1.5 animate-bounce rounded-full bg-cyan-500 motion-reduce:animate-none"
                  style={{ animationDelay: `${delay}ms` }}
                />
              ))}
            </span>
            {typing === 'customer'
              ? 'Customer is typing…'
              : viewer === 'agent'
                ? 'Another agent is typing a reply…'
                : 'Support agent is typing…'}
          </>
        )}
      </p>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      {cannotReply ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {viewer === 'customer'
            ? 'This case is closed. Open a new case if you need more help.'
            : 'This case is closed. Change its status to Open or In progress to reply.'}
        </p>
      ) : (
        <form onSubmit={handleSend} className="space-y-2">
          {draftSources && (
            <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-800 dark:border-violet-500/30 dark:bg-violet-950/40 dark:text-violet-200">
              <strong>AI draft.</strong> Check and edit it before sending, and
              fill in anything in [square brackets].
              {draftSources.length > 0 && (
                <> Based on: {draftSources.join(', ')}.</>
              )}
            </div>
          )}
          <div className="flex gap-2">
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                noteTyping(e.target.value);
                if (e.target.value.trim() === '') setDraftSources(null);
              }}
              rows={draftSources ? 6 : 2}
              maxLength={2000}
              placeholder={
                viewer === 'customer'
                  ? 'Write a reply to the support team...'
                  : 'Write a reply to the customer...'
              }
              className={`min-w-0 flex-1 rounded-xl border bg-white/90 px-3 py-2 text-sm text-slate-900 outline-none transition focus:ring-2 dark:bg-slate-950/60 dark:text-slate-100 dark:placeholder:text-slate-500 ${
                draftSources
                  ? 'border-violet-300 focus:border-violet-500 focus:ring-violet-400/30 dark:border-violet-500/50'
                  : 'border-slate-200 focus:border-cyan-400 focus:ring-cyan-400/30 dark:border-white/10'
              }`}
            />
            <div className="flex flex-col justify-end gap-2">
              {viewer === 'agent' && (
                <SavedReplies
                  token={token}
                  currentText={text}
                  disabled={sending || suggesting}
                  onInsert={(body) => {
                    // Added below anything already written.
                    setText((prev) => (prev.trim() ? `${prev.trimEnd()}\n\n${body}` : body));
                  }}
                />
              )}
              {viewer === 'agent' && (
                <button
                  type="button"
                  onClick={handleSuggest}
                  disabled={suggesting || sending}
                  title="Let the AI draft a reply for you to edit"
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-violet-300 bg-white px-3 py-2 text-sm font-medium whitespace-nowrap text-violet-700 transition hover:bg-violet-50 hover:shadow-[0_0_16px_-6px_rgba(139,92,246,0.9)] disabled:opacity-60 dark:border-violet-500/50 dark:bg-slate-900 dark:text-violet-300 dark:hover:bg-violet-950/40"
                >
                  {suggesting ? (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-violet-300 border-t-violet-700 dark:border-t-violet-300" />
                  ) : (
                    <span aria-hidden="true">✦</span>
                  )}
                  {suggesting ? 'Drafting...' : 'Suggest reply'}
                </button>
              )}
              <button
                type="submit"
                disabled={sending || suggesting || !text.trim()}
                className="rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:brightness-110 disabled:opacity-50"
              >
                {sending ? 'Sending...' : 'Send ➤'}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}