import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  deleteConversation,
  getMessages,
  listConversations,
  listMyCases,
  renameConversation,
  sendMessage,
  setMessageFeedback,
  type CaseDraft,
  type Conversation,
  type Message,
} from './api';
import Sidebar from './Sidebar';
import CaseForm from './CaseForm';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useSpeechRecognition } from './useSpeechRecognition';
import { speak, speechOutputSupported, stopSpeaking } from './speech';
import { useTheme } from './useTheme';

// The server accepts messages of up to 4000 characters.
const MAX_MESSAGE_LENGTH = 4000;
// The message box grows with the text up to this height, then scrolls.
const MAX_INPUT_HEIGHT = 240;
// How often to check for new agent replies on the customer's cases.
const UNREAD_CHECK_MS = 20000;

const SUGGESTIONS = [
  'Our agents cannot log in',
  'Customers hear one-way audio on calls',
  'What are the severity levels?',
  'I want to open a support case',
];

type Props = {
  token: string;
  onLogout: () => void;
  isAgent?: boolean;
  onOpenAgent?: () => void;
  onOpenMyCases?: () => void;
};

export default function Chat({
  token,
  onLogout,
  isAgent,
  onOpenAgent,
  onOpenMyCases,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [conversationId, setConversationId] = useState<number | undefined>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Goes up by one for each reply and each chat switch, so a reply that is
  // still streaming knows when it is no longer wanted.
  const streamIdRef = useRef(0);
  const [voiceLang, setVoiceLang] = useState('en-US');
  const voice = useSpeechRecognition(voiceLang, (text) => setInput(text));
  const [speakReplies, setSpeakReplies] = useState(false);
  const [caseDraft, setCaseDraft] = useState<{
    draft: CaseDraft;
    id: number;
  } | null>(null);
  const { theme, toggleTheme } = useTheme();
  // Phones: whether the chat list drawer is open.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Agent replies on the customer's cases they have not read yet.
  const [unreadReplies, setUnreadReplies] = useState(0);

  // Stop speaking if the chat screen closes.
  useEffect(() => stopSpeaking, []);

  // Scroll to the newest message whenever the chat changes.
  useEffect(() => {
    // While a reply streams in, jump instead of gliding so it does not stutter.
    bottomRef.current?.scrollIntoView({
      behavior: sending ? 'auto' : 'smooth',
    });
  }, [messages, sending, caseDraft]);

  // Grow the message box to fit its text (also after voice input fills it).
  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, MAX_INPUT_HEIGHT)}px`;
    box.style.overflowY =
      box.scrollHeight > MAX_INPUT_HEIGHT ? 'auto' : 'hidden';
  }, [input]);

  // Enter sends; Shift+Enter starts a new line. While typing Chinese with an
  // input method, Enter picks the characters and must not send.
  function handleInputKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.currentTarget.form?.requestSubmit();
    }
  }

  function pickSuggestion(text: string) {
    setInput(text);
    inputRef.current?.focus();
  }

  // Load the chat history once when the screen opens.
  useEffect(() => {
    listConversations(token)
      .then(setConversations)
      .catch(() => {});
  }, [token]);

  // Customers: count agent replies they have not read yet, for the badge on
  // the My cases button. Checked every 20 seconds while the tab is visible.
  useEffect(() => {
    if (isAgent) return;
    let cancelled = false;
    function check() {
      if (document.visibilityState !== 'visible') return;
      listMyCases(token)
        .then((cases) => {
          if (!cancelled) {
            setUnreadReplies(
              cases.reduce((sum, c) => sum + (c.unread_replies ?? 0), 0)
            );
          }
        })
        .catch(() => {});
    }
    check();
    const timer = setInterval(check, UNREAD_CHECK_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [token, isAgent]);

  // Stops showing a reply that is still streaming (used when switching chats).
  function abandonReply() {
    streamIdRef.current++;
    setSending(false);
  }

  async function openConversation(id: number) {
    abandonReply();
    setError('');
    stopSpeaking();
    setCaseDraft(null);
    try {
      setMessages(await getMessages(token, id));
      setConversationId(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load chat');
    }
  }

  function newChat() {
    abandonReply();
    stopSpeaking();
    setMessages([]);
    setCaseDraft(null);
    setConversationId(undefined);
    setError('');
  }

  async function handleRenameConversation(id: number, title: string) {
    try {
      setConversations(await renameConversation(token, id, title));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename chat');
    }
  }

  async function handleDeleteConversation(id: number) {
    try {
      await deleteConversation(token, id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (id === conversationId) newChat();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete chat');
    }
  }

  // Saves a thumbs up / down straight away on screen, and puts it back if the
  // server refuses.
  async function handleFeedback(messageId: number, rating: 1 | -1 | null) {
    const setFeedback = (value: 1 | -1 | null | undefined) =>
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, feedback: value } : m))
      );
    const before = messages.find((m) => m.id === messageId)?.feedback;
    setFeedback(rating);
    try {
      await setMessageFeedback(token, messageId, rating);
    } catch (err) {
      setFeedback(before);
      setError(err instanceof Error ? err.message : 'Could not save feedback');
    }
  }

  function openBlankCaseForm() {
    stopSpeaking();
    setCaseDraft({
      draft: { title: '', description: '', severity: 'medium' },
      id: Date.now(),
    });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    setError('');
    setInput('');
    // An empty assistant message is added now and filled in as the reply streams.
    setMessages((prev) => [
      ...prev,
      { role: 'user', content: text },
      { role: 'assistant', content: '' },
    ]);
    setSending(true);

    // If the customer switches chats mid-reply, the rest of it is ignored.
    const streamId = ++streamIdRef.current;
    const isCurrent = () => streamIdRef.current === streamId;

    // Changes the text of the reply being written (always the last message).
    const updateReply = (change: (current: string) => string) =>
      setMessages((prev) => {
        const last = prev[prev.length - 1];
        if (!last || last.role !== 'assistant') return prev;
        return [...prev.slice(0, -1), { ...last, content: change(last.content) }];
      });

    try {
      await sendMessage(token, text, conversationId, speakReplies, (event) => {
        if (!isCurrent()) return;
        switch (event.type) {
          case 'start':
            setConversationId(event.conversationId);
            if (conversationId === undefined) {
              listConversations(token)
                .then(setConversations)
                .catch(() => {});
            }
            break;
          case 'delta':
            updateReply((current) => current + event.text);
            break;
          case 'reset':
            updateReply(() => '');
            break;
          case 'done':
            // The final text, plus the saved answer's id so it can be rated.
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              if (!last || last.role !== 'assistant') return prev;
              return [
                ...prev.slice(0, -1),
                { ...last, content: event.reply, id: event.messageId, feedback: null },
              ];
            });
            if (speakReplies) speak(event.reply, voiceLang);
            if (event.caseForm) {
              setCaseDraft({ draft: event.caseForm, id: Date.now() });
            }
            break;
          case 'error':
            throw new Error(event.error);
        }
      });
    } catch (err) {
      if (isCurrent()) {
        setError(err instanceof Error ? err.message : 'Something went wrong');
        // Drop the reply bubble if nothing had arrived yet.
        setMessages((prev) => {
          const last = prev[prev.length - 1];
          return last?.role === 'assistant' && last.content === ''
            ? prev.slice(0, -1)
            : prev;
        });
      }
    } finally {
      if (isCurrent()) {
        setSending(false);
        inputRef.current?.focus();
      }
    }
  }

  const remaining = MAX_MESSAGE_LENGTH - input.length;

  return (
    <div className="flex h-dvh bg-slate-50 dark:bg-slate-900">
      <Sidebar
        conversations={conversations}
        activeId={conversationId}
        onSelect={(id) => {
          setSidebarOpen(false);
          openConversation(id);
        }}
        onNewChat={() => {
          setSidebarOpen(false);
          newChat();
        }}
        onDelete={handleDeleteConversation}
        onRename={handleRenameConversation}
        mobileOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5 sm:px-6 sm:py-3 dark:border-slate-700 dark:bg-slate-800">
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            {/* Phones: the chat list opens as a drawer */}
            <button
              onClick={() => setSidebarOpen(true)}
              aria-label="Open chat list"
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden dark:text-slate-300 dark:hover:bg-slate-700"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 via-violet-500 to-fuchsia-500 text-sm text-white shadow-md shadow-violet-500/30">
              ✦
            </div>
            <h1 className="hidden truncate text-lg font-semibold text-slate-900 sm:block dark:text-slate-100">
              Support Assistant
            </h1>
          </div>
          {/* On phones the buttons show only their icons */}
          <div className="flex items-center gap-1.5 sm:gap-3">
            {speechOutputSupported && (
              <button
                onClick={() => {
                  if (speakReplies) stopSpeaking();
                  setSpeakReplies(!speakReplies);
                }}
                title={speakReplies ? 'Voice on' : 'Voice off'}
                className={`rounded-lg px-2 py-1 text-sm font-medium transition sm:px-3 ${
                  speakReplies
                    ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'
                }`}
              >
                {speakReplies ? '🔊' : '🔈'}
                <span className="hidden lg:inline">
                  {speakReplies ? ' Voice on' : ' Voice off'}
                </span>
              </button>
            )}

            {isAgent && onOpenAgent && (
              <button
                onClick={onOpenAgent}
                className="rounded-lg bg-emerald-600 px-2 py-1 text-sm font-medium whitespace-nowrap text-white transition hover:bg-emerald-700 sm:px-3"
              >
                ←<span className="hidden sm:inline"> Back to dashboard</span>
              </button>
            )}
            {/* Only customers open cases. */}
            {!isAgent && (
              <button
                onClick={openBlankCaseForm}
                title="Open a case"
                className="rounded-lg bg-indigo-600 px-2 py-1 text-sm font-medium whitespace-nowrap text-white transition hover:bg-indigo-700 sm:px-3"
              >
                📝<span className="hidden sm:inline"> Open a case</span>
              </button>
            )}
            {onOpenMyCases && (
              <button
                onClick={onOpenMyCases}
                title={
                  unreadReplies > 0
                    ? `My cases: ${unreadReplies} new ${unreadReplies === 1 ? 'reply' : 'replies'}`
                    : 'My cases'
                }
                className="relative rounded-lg bg-slate-100 px-2 py-1 text-sm font-medium whitespace-nowrap text-slate-600 transition hover:bg-slate-200 sm:px-3 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
              >
                📋<span className="hidden sm:inline"> My cases</span>
                {unreadReplies > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[11px] font-bold text-white ring-2 ring-white dark:ring-slate-800">
                    {unreadReplies > 9 ? '9+' : unreadReplies}
                  </span>
                )}
              </button>
            )}
            <button
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
              className="rounded-lg bg-slate-100 px-2 py-1 text-sm font-medium text-slate-600 transition hover:bg-slate-200 sm:px-3 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
            >
              {theme === 'dark' ? '☀️' : '🌙'}
              <span className="hidden lg:inline">
                {theme === 'dark' ? ' Light' : ' Dark'}
              </span>
            </button>
            <button
              onClick={onLogout}
              className="text-sm whitespace-nowrap text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              Log out
            </button>
          </div>
        </header>

        {isAgent && (
          <div className="border-b border-violet-200 bg-violet-50 px-6 py-2 text-center text-sm text-violet-800 dark:border-violet-500/30 dark:bg-violet-950/40 dark:text-violet-200">
            <strong>Assistant preview.</strong> Chat as a customer would to
            check how the assistant answers, for example after editing an
            article. No case can be opened from here.
          </div>
        )}

        <main className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-2xl space-y-4">
            {messages.length === 0 && !caseDraft && (
              <div className="flex flex-col items-center pt-16 text-center">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 via-violet-500 to-fuchsia-500 text-2xl text-white shadow-lg shadow-violet-500/30">
                  ✦
                </div>
                <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                  How can I help today?
                </h2>
                <p className="mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
                  Ask a support question in English, Bahasa Melayu, 中文 or
                  粵語. If I can't solve it, I'll prepare a case for a human
                  agent.
                </p>
                <div className="mt-6 grid w-full max-w-lg gap-2 sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => pickSuggestion(s)}
                      className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-sm text-slate-700 shadow-sm transition hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-md dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-violet-500/60"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) =>
              // The reply being written has no text yet: the dots below show instead.
              m.role === 'assistant' && m.content === '' ? null : (
              <div
                key={i}
                className={`flex gap-2.5 ${
                  m.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                {m.role === 'assistant' && (
                  <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 via-violet-500 to-fuchsia-500 text-xs text-white">
                    ✦
                  </div>
                )}
                <div
                  className={`flex max-w-[80%] min-w-0 flex-col gap-1 ${
                    m.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                <div
                  className={`max-w-full whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 ${
                    m.role === 'user'
                      ? 'rounded-br-md bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-500/20'
                      : 'rounded-tl-md border border-slate-200/70 bg-white text-slate-900 shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                  }`}
                >
                  {m.role === 'assistant' ? (
                    <div className="prose prose-sm max-w-none overflow-x-auto whitespace-normal dark:prose-invert">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {m.content}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    m.content
                  )}
                </div>

                {/* Thumbs up / down on saved answers (customers only). */}
                {m.role === 'assistant' && m.id !== undefined && !isAgent && (
                  <div className="flex items-center gap-1 pl-1">
                    {([1, -1] as const).map((rating) => {
                      const chosen = m.feedback === rating;
                      return (
                        <button
                          key={rating}
                          type="button"
                          onClick={() => handleFeedback(m.id!, chosen ? null : rating)}
                          aria-pressed={chosen}
                          aria-label={rating === 1 ? 'Helpful answer' : 'Not helpful'}
                          title={rating === 1 ? 'Helpful' : 'Not helpful'}
                          className={`rounded-md px-1.5 py-0.5 text-sm transition ${
                            chosen
                              ? rating === 1
                                ? 'bg-emerald-100 dark:bg-emerald-950'
                                : 'bg-rose-100 dark:bg-rose-950'
                              : 'opacity-50 grayscale hover:bg-slate-100 hover:opacity-100 hover:grayscale-0 dark:hover:bg-slate-700'
                          }`}
                        >
                          {rating === 1 ? '👍' : '👎'}
                        </button>
                      );
                    })}
                    {m.feedback === 1 && (
                      <span className="text-xs text-slate-400">Thanks for the feedback!</span>
                    )}
                    {m.feedback === -1 && (
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        Sorry that didn’t help.{' '}
                        <button
                          type="button"
                          onClick={openBlankCaseForm}
                          className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          Open a case
                        </button>{' '}
                        and an agent will take a look.
                      </span>
                    )}
                  </div>
                )}
                </div>
              </div>
              )
            )}

            {caseDraft &&
              (isAgent ? (
                <div className="rounded-xl border border-dashed border-violet-300 bg-violet-50 px-4 py-3 text-sm text-violet-800 dark:border-violet-500/40 dark:bg-violet-950/40 dark:text-violet-200">
                  <strong>Preview:</strong> here a customer would see a case
                  form to check and submit
                  {caseDraft.draft.title ? (
                    <>
                      {' '}(title: “{caseDraft.draft.title}”, severity:{' '}
                      {caseDraft.draft.severity})
                    </>
                  ) : null}
                  . Agents cannot open cases.
                </div>
              ) : (
                <CaseForm
                  key={caseDraft.id}
                  token={token}
                  conversationId={conversationId}
                  draft={caseDraft.draft}
                  onOpenMyCases={onOpenMyCases}
                />
              ))}

            {sending && messages[messages.length - 1]?.content === '' && (
              <div className="flex items-center gap-2.5" aria-live="polite">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-400 via-violet-500 to-fuchsia-500 text-xs text-white">
                  ✦
                </div>
                <div className="flex items-center gap-1 rounded-2xl rounded-tl-md border border-slate-200/70 bg-white px-4 py-3 shadow-sm dark:border-slate-700 dark:bg-slate-800">
                  <span className="sr-only">Thinking...</span>
                  <span className="typing-dot h-2 w-2 rounded-full bg-violet-400" />
                  <span className="typing-dot h-2 w-2 rounded-full bg-violet-400" />
                  <span className="typing-dot h-2 w-2 rounded-full bg-violet-400" />
                </div>
              </div>
            )}
            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
                {error}
              </p>
            )}
            {voice.error && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
                {voice.error}
              </p>
            )}
            <div ref={bottomRef} />
          </div>
        </main>

        <form onSubmit={handleSubmit} className="px-4 pt-2 pb-4">
          <div className="mx-auto max-w-2xl">
            <div className="rounded-2xl border border-slate-200 bg-white shadow-lg shadow-slate-200/60 transition focus-within:border-violet-400 focus-within:shadow-[0_0_0_4px_rgba(139,92,246,0.12)] dark:border-slate-700 dark:bg-slate-800 dark:shadow-black/30 dark:focus-within:border-violet-500">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleInputKeyDown}
                maxLength={MAX_MESSAGE_LENGTH}
                placeholder={
                  voice.listening ? 'Listening...' : 'Describe your issue or ask a question...'
                }
                aria-label="Message"
                className="block w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
              />

              <div className="flex items-center gap-2 px-2.5 pb-2.5">
                {voice.supported && (
                  <>
                    <button
                      type="button"
                      onClick={voice.listening ? voice.stop : voice.start}
                      title={voice.listening ? 'Stop listening' : 'Speak your message'}
                      className={`flex h-9 items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition ${
                        voice.listening
                          ? 'animate-pulse bg-red-600 text-white hover:bg-red-700'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                      }`}
                    >
                      {voice.listening ? '■ Stop' : '🎤 Speak'}
                    </button>
                    <select
                      value={voiceLang}
                      onChange={(e) => setVoiceLang(e.target.value)}
                      title="Voice language"
                      className="h-9 rounded-xl bg-transparent px-2 text-sm text-slate-600 outline-none hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700 [&>option]:text-slate-900"
                    >
                      <option value="en-US">English</option>
                      <option value="ms-MY">Bahasa Melayu</option>
                      <option value="zh-CN">普通话</option>
                      <option value="yue-Hant-HK">粵語</option>
                    </select>
                  </>
                )}

                <div className="ml-auto flex items-center gap-3">
                  {remaining <= 500 && (
                    <span
                      className={`text-xs tabular-nums ${
                        remaining <= 100 ? 'text-rose-500' : 'text-slate-400'
                      }`}
                    >
                      {remaining} left
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={sending || !input.trim()}
                    aria-label="Send message"
                    className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-md shadow-violet-500/30 transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:from-slate-300 disabled:to-slate-300 disabled:shadow-none dark:disabled:from-slate-600 dark:disabled:to-slate-600"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      className="h-4 w-4"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 19V5M5 12l7-7 7 7" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>
            <p className="mt-1.5 hidden text-center text-xs text-slate-400 sm:block dark:text-slate-500">
              Enter to send · Shift + Enter for a new line
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}