import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  deleteAttachment,
  listAgentCaseMessages,
  listCaseMessages,
  sendAgentCaseMessage,
  sendCaseMessage,
  sendTyping,
  suggestCaseReply,
  translateCaseMessages,
  translateReply,
  uploadAttachment,
  type CaseMessage,
} from './api';
import { onCaseChange, onLiveEvent } from './live';
import SavedReplies from './SavedReplies';
import MessageAttachments from './Attachments';
import { ACCEPTED_FILES, fileIcon, formatSize } from './files';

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
const MAX_FILES = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

// A file chosen for the next message.
type Pending = {
  key: number;
  name: string;
  size: number;
  type: string;
  // Set once uploaded.
  id?: number;
  error?: string;
};

// The language to answer the customer in: that of their latest checked
// message, unless it is English.
function customerLanguage(messages: CaseMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.sender_role !== 'customer' || !m.language) continue;
    return /^english\b/i.test(m.language) ? null : m.language;
  }
  return null;
}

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
  // Files for the next message.
  const [pending, setPending] = useState<Pending[]>([]);
  const nextKey = useRef(1);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  // Agents only: the reply was translated from this English text.
  const [translation, setTranslation] = useState<{ language: string; english: string } | null>(null);
  const [translating, setTranslating] = useState(false);
  // Older customer messages are checked for their language once per case.
  const checkedLanguages = useRef(false);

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
    checkedLanguages.current = false;

    async function refresh() {
      if (document.hidden) return; // do nothing while the tab is in the background
      try {
        const data = await load(token, caseId);
        if (cancelled) return;
        setMessages(data);
        onCountChange?.(data.length);
        setError('');
        // Agents: translate older customer messages that were never checked
        // (once; new messages are translated when they arrive).
        if (
          viewer === 'agent' &&
          !checkedLanguages.current &&
          data.some((m) => m.sender_role === 'customer' && m.language === null && m.body.trim())
        ) {
          checkedLanguages.current = true;
          translateCaseMessages(token, caseId)
            .then((translated) => {
              if (!cancelled) setMessages(translated);
            })
            .catch(() => {});
        }
        checkedLanguages.current = true;
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not load messages');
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

  // ---------- Files ----------

  function addFiles(files: File[]) {
    if (files.length === 0) return;
    setError('');
    const room = MAX_FILES - pending.length;
    if (room <= 0) {
      setError(`Up to ${MAX_FILES} files can be sent at once.`);
      return;
    }
    if (files.length > room) setError(`Up to ${MAX_FILES} files can be sent at once.`);
    for (const file of files.slice(0, room)) {
      const key = nextKey.current++;
      const item: Pending = { key, name: file.name || 'pasted-image.png', size: file.size, type: file.type };
      if (file.size > MAX_FILE_BYTES) {
        setPending((p) => [...p, { ...item, error: 'Larger than 5 MB' }]);
        continue;
      }
      setPending((p) => [...p, item]);
      const named = file.name ? file : new File([file], item.name, { type: file.type });
      uploadAttachment(token, caseId, named)
        .then((saved) =>
          setPending((p) => p.map((x) => (x.key === key ? { ...x, id: saved.id, type: saved.content_type } : x)))
        )
        .catch((err) =>
          setPending((p) =>
            p.map((x) =>
              x.key === key ? { ...x, error: err instanceof Error ? err.message : 'Upload failed' } : x
            )
          )
        );
    }
  }

  function removePending(item: Pending) {
    setPending((p) => p.filter((x) => x.key !== item.key));
    if (item.id !== undefined) void deleteAttachment(token, item.id).catch(() => {});
  }

  // A screenshot pasted into the reply box is attached.
  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...e.clipboardData.files];
    if (files.length > 0) {
      e.preventDefault();
      addFiles(files);
    }
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    addFiles([...e.dataTransfer.files]);
  }

  const uploading = pending.some((p) => p.id === undefined && !p.error);
  const readyIds = pending.filter((p) => p.id !== undefined).map((p) => p.id!);

  // ---------- Sending ----------

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if ((!body && readyIds.length === 0) || sending || uploading) return;
    setSending(true);
    setError('');
    try {
      const updated =
        viewer === 'agent'
          ? await sendAgentCaseMessage(token, caseId, body, readyIds, translation ?? undefined)
          : await sendCaseMessage(token, caseId, body, readyIds);
      setMessages(updated);
      onCountChange?.(updated.length);
      setText('');
      setDraftSources(null);
      setTranslation(null);
      // Files that failed to upload stay, so the person sees what went wrong.
      setPending((p) => p.filter((x) => x.error));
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
      setTranslation(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not suggest a reply');
    } finally {
      setSuggesting(false);
    }
  }

  // ---------- Translation (agents) ----------

  const language = viewer === 'agent' ? customerLanguage(messages) : null;

  async function handleTranslate() {
    const english = text.trim();
    if (!language || !english || translating) return;
    setTranslating(true);
    setError('');
    try {
      const { translated } = await translateReply(token, caseId, english, language);
      setText(translated);
      setTranslation({ language, english });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not translate the reply');
    } finally {
      setTranslating(false);
    }
  }

  function undoTranslation() {
    if (!translation) return;
    setText(translation.english);
    setTranslation(null);
  }

  // Nobody can send messages on a closed case.
  const cannotReply = closed === true;
  const busy = sending || suggesting || translating;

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
          // Agents see the English of a customer's message in another
          // language, and the English they wrote before translating a reply.
          const english = viewer === 'agent' && m.english_body ? m.english_body : null;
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
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                {english && (
                  <div
                    className={`mt-2 rounded-lg px-2.5 py-1.5 text-[13px] ${
                      mine
                        ? 'bg-white/15 text-indigo-50'
                        : 'border border-cyan-200 bg-cyan-50 text-cyan-900 dark:border-cyan-500/30 dark:bg-cyan-950/40 dark:text-cyan-100'
                    }`}
                  >
                    <p className="mb-0.5 text-[11px] font-semibold tracking-wide uppercase opacity-80">
                      {m.sender_role === 'customer'
                        ? `🌐 English · machine translation from ${m.language}`
                        : `🌐 Sent in ${m.language} · the agent's English`}
                    </p>
                    <p className="whitespace-pre-wrap break-words">{english}</p>
                  </div>
                )}
                <MessageAttachments token={token} files={m.attachments ?? []} mine={mine} />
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
        <form
          onSubmit={handleSend}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setDragging(true);
            }
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`space-y-2 rounded-xl transition ${dragging ? 'ring-2 ring-cyan-400 ring-offset-2 dark:ring-offset-slate-900' : ''}`}
        >
          {draftSources && (
            <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-800 dark:border-violet-500/30 dark:bg-violet-950/40 dark:text-violet-200">
              <strong>AI draft.</strong> Check and edit it before sending, and
              fill in anything in [square brackets].
              {draftSources.length > 0 && (
                <> Based on: {draftSources.join(', ')}.</>
              )}
            </div>
          )}
          {translation && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-2 text-xs text-cyan-900 dark:border-cyan-500/30 dark:bg-cyan-950/40 dark:text-cyan-100">
              <span>
                <strong>🌐 Translated to {translation.language}.</strong> Check it, then
                press Send. The customer gets this text; agents also see your English.
              </span>
              <button
                type="button"
                onClick={undoTranslation}
                className="rounded-md px-2 py-0.5 font-semibold hover:bg-cyan-100 dark:hover:bg-cyan-900/50"
              >
                ↶ Back to my English
              </button>
            </div>
          )}
          <div className="flex gap-2">
            <div className="min-w-0 flex-1 space-y-2">
              <textarea
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  noteTyping(e.target.value);
                  if (e.target.value.trim() === '') {
                    setDraftSources(null);
                    setTranslation(null);
                  }
                }}
                onPaste={handlePaste}
                rows={draftSources || translation ? 6 : 2}
                maxLength={2000}
                placeholder={
                  viewer === 'customer'
                    ? 'Write a reply to the support team...'
                    : 'Write a reply to the customer...'
                }
                className={`block w-full rounded-xl border bg-white/90 px-3 py-2 text-sm text-slate-900 outline-none transition focus:ring-2 dark:bg-slate-950/60 dark:text-slate-100 dark:placeholder:text-slate-500 ${
                  draftSources
                    ? 'border-violet-300 focus:border-violet-500 focus:ring-violet-400/30 dark:border-violet-500/50'
                    : translation
                      ? 'border-cyan-300 focus:border-cyan-500 focus:ring-cyan-400/30 dark:border-cyan-500/50'
                      : 'border-slate-200 focus:border-cyan-400 focus:ring-cyan-400/30 dark:border-white/10'
                }`}
              />

              {pending.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label="Files to send">
                  {pending.map((p) => (
                    <li
                      key={p.key}
                      className={`flex max-w-full items-center gap-2 rounded-lg border px-2 py-1 text-xs ${
                        p.error
                          ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-500/40 dark:bg-red-950/40 dark:text-red-300'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-white/10 dark:bg-slate-900 dark:text-slate-200'
                      }`}
                    >
                      <span aria-hidden="true">
                        {p.error ? '⚠' : p.id === undefined ? '⏳' : fileIcon(p.type)}
                      </span>
                      <span className="max-w-[12rem] truncate font-medium" title={p.name}>
                        {p.name}
                      </span>
                      <span className="text-slate-400">
                        {p.error ?? (p.id === undefined ? 'Uploading…' : formatSize(p.size))}
                      </span>
                      <button
                        type="button"
                        onClick={() => removePending(p)}
                        aria-label={`Remove ${p.name}`}
                        className="rounded px-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  accept={ACCEPTED_FILES}
                  className="hidden"
                  onChange={(e) => {
                    addFiles([...(e.target.files ?? [])]);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  disabled={busy || pending.length >= MAX_FILES}
                  title="Attach screenshots, PDFs, logs or Office files (up to 5 MB each). You can also paste or drop them here."
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  📎 Attach files
                </button>
                {language && !translation && (
                  <button
                    type="button"
                    onClick={handleTranslate}
                    disabled={busy || !text.trim()}
                    title={`The customer writes in ${language}. Translate your reply before sending.`}
                    className="rounded-lg border border-cyan-300 bg-cyan-50 px-2.5 py-1 text-xs font-medium text-cyan-800 transition hover:bg-cyan-100 disabled:opacity-50 dark:border-cyan-500/40 dark:bg-cyan-950/40 dark:text-cyan-200 dark:hover:bg-cyan-900/50"
                  >
                    {translating ? 'Translating…' : `🌐 Translate to ${language}`}
                  </button>
                )}
                {language && !translation && (
                  <span className="text-[11px] text-slate-400">The customer writes in {language}.</span>
                )}
              </div>
            </div>
            <div className="flex flex-col justify-end gap-2">
              {viewer === 'agent' && (
                <SavedReplies
                  token={token}
                  currentText={text}
                  disabled={busy}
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
                  disabled={busy}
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
                disabled={busy || uploading || (!text.trim() && readyIds.length === 0)}
                title={uploading ? 'Wait for the files to finish uploading' : undefined}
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
