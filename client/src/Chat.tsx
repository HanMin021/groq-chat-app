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
  type ArticleSource,
  type CaseDraft,
  type Conversation,
  type Message,
} from './api';
import Sidebar from './Sidebar';
import { onCaseChange } from './live';
import CaseForm from './CaseForm';
import ArticleView from './ArticleView';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useSpeechRecognition } from './useSpeechRecognition';
import { speak, speechOutputSupported, stopSpeaking } from './speech';
import ThemeToggle from './ThemeToggle';
import ConsoleLogo from './ConsoleLogo';
import { HEADER_BUTTON } from './ui';
import ToastStack from './Toasts';
import { useToasts } from './useToasts';
import { findIncreases, useTitleCount } from './useTitleCount';
import SignedInAs, { type Account } from './SignedInAs';

// The server accepts messages of up to 4000 characters.
const MAX_MESSAGE_LENGTH = 4000;
// The message box grows with the text up to this height, then scrolls.
const MAX_INPUT_HEIGHT = 240;
// How often to check for new agent replies on the customer's cases.
const UNREAD_CHECK_MS = 10000;

const SUGGESTIONS = [
  { icon: '🔐', text: 'Our agents cannot log in' },
  { icon: '🎧', text: 'Customers hear one-way audio on calls' },
  { icon: '📊', text: 'What are the severity levels?' },
  { icon: '📝', text: 'I want to open a support case' },
];

// What the assistant can do, shown on the welcome screen.
const FEATURES = ['4 languages', 'Voice input', 'Hand-off to a human agent'];

type Props = {
  token: string;
  onLogout: () => void;
  account: Account;
  isAgent?: boolean;
  onOpenAgent?: () => void;
  onOpenMyCases?: () => void;
  // Opens My cases on one case (from a "new reply" pop-up).
  onOpenCase?: (caseId: number) => void;
  // False while another screen is shown (the chat stays mounted, hidden).
  active?: boolean;
};

export default function Chat({
  token,
  onLogout,
  account,
  isAgent,
  onOpenAgent,
  onOpenMyCases,
  onOpenCase,
  active = true,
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
  // Phones: whether the chat list drawer is open.
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Agent replies on the customer's cases they have not read yet.
  const [unreadReplies, setUnreadReplies] = useState(0);
  // The source article being read in a pop-up.
  const [openArticle, setOpenArticle] = useState<ArticleSource | null>(null);

  // Stop speaking if the chat screen closes.
  useEffect(() => stopSpeaking, []);

  // Scroll to the newest message whenever the chat changes.
  useEffect(() => {
    // An empty chat shows the welcome screen, which should start at the top.
    if (messages.length === 0 && !caseDraft) return;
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
  // the My cases button and the browser tab. Checked every 10 seconds while
  // the tab is visible, and straight away when coming back to the chat. A new
  // reply also shows a pop-up while the chat is on screen (My cases shows its
  // own).
  const { toasts, push: pushToast, dismiss: dismissToast } = useToasts();
  const seenUnread = useRef(new Map<number, number>());
  const openCaseRef = useRef(onOpenCase);
  useEffect(() => {
    openCaseRef.current = onOpenCase;
  });
  useEffect(() => {
    if (isAgent) return;
    let cancelled = false;
    function checkIfVisible() {
      if (document.visibilityState === 'visible') check();
    }
    // Also runs in a background tab when the server says a case changed,
    // so the tab title and desktop alert still appear.
    function check() {
      listMyCases(token)
        .then((cases) => {
          if (cancelled) return;
          setUnreadReplies(cases.reduce((sum, c) => sum + (c.unread_replies ?? 0), 0));
          const replied = findIncreases(
            seenUnread.current,
            cases.map((c) => [c.id, c.unread_replies ?? 0])
          );
          if (!active) return;
          for (const id of replied) {
            const c = cases.find((x) => x.id === id)!;
            pushToast({
              title: `💬 Support replied on case #${c.id}`,
              body: c.title,
              onOpen: () => openCaseRef.current?.(c.id),
            });
          }
        })
        .catch(() => {});
    }
    check();
    const timer = setInterval(checkIfVisible, UNREAD_CHECK_MS);
    document.addEventListener('visibilitychange', checkIfVisible);
    const stopLive = onCaseChange(token, () => check());
    return () => {
      cancelled = true;
      stopLive();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', checkIfVisible);
    };
  }, [token, isAgent, active, pushToast]);

  useTitleCount(isAgent ? 0 : unreadReplies);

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
                {
                  ...last,
                  content: event.reply,
                  id: event.messageId,
                  feedback: null,
                  sources: event.sources ?? [],
                },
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
    // overflow-clip (not overflow-hidden): a hidden-overflow box can still be
    // scrolled by scrollIntoView, which would push the whole page up.
    <div className="relative flex h-dvh overflow-clip bg-slate-100 dark:bg-slate-950">
      {/* Faint grid and coloured glows behind everything, in their own clipped layer */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-clip">
        <div className="console-grid absolute inset-0" />
        <div className="absolute -top-40 right-0 h-96 w-[40rem] rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="absolute -bottom-48 left-1/4 h-96 w-[36rem] rounded-full bg-blue-600/10 blur-3xl" />
      </div>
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
      <div className="relative flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/70 px-3 py-2.5 backdrop-blur-md sm:px-6 sm:py-3 dark:border-white/10 dark:bg-slate-950/70">
          <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
            {/* Phones: the chat list opens as a drawer */}
            <button
              onClick={() => setSidebarOpen(true)}
              aria-label="Open chat list"
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-200/70 md:hidden dark:text-slate-300 dark:hover:bg-white/10"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <ConsoleLogo className="h-9 w-9 shrink-0 drop-shadow-[0_4px_12px_rgba(59,130,246,0.45)]" />
            <div className="hidden min-w-0 leading-tight sm:block">
              <h1 className="truncate text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                Support{' '}
                <span className="bg-gradient-to-r from-cyan-500 to-blue-600 bg-clip-text text-transparent">
                  Assistant
                </span>
              </h1>
              <p className="flex items-center gap-1.5 text-[10px] font-medium tracking-[0.18em] text-slate-400 uppercase">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
                Online · Avaya Support
              </p>
            </div>
          </div>
          {/* On phones the buttons show only their icons */}
          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-3">
            {speechOutputSupported && (
              <button
                onClick={() => {
                  if (speakReplies) stopSpeaking();
                  setSpeakReplies(!speakReplies);
                }}
                title={speakReplies ? 'Voice on' : 'Voice off'}
                className={
                  speakReplies
                    ? 'rounded-xl border border-cyan-400/60 bg-cyan-500/10 px-2 py-1.5 text-sm font-medium whitespace-nowrap text-cyan-700 shadow-[0_0_14px_-6px_rgba(34,211,238,0.9)] transition sm:px-3 dark:text-cyan-300'
                    : HEADER_BUTTON
                }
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
                className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 px-2 py-1.5 text-sm font-medium whitespace-nowrap text-white shadow-sm transition hover:brightness-110 sm:px-3"
              >
                ←<span className="hidden sm:inline"> Back to dashboard</span>
              </button>
            )}
            {/* Only customers open cases. */}
            {!isAgent && (
              <button
                onClick={openBlankCaseForm}
                title="Open a case"
                className="rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-2 py-1.5 text-sm font-medium whitespace-nowrap text-white shadow-[0_6px_20px_-8px_rgba(37,99,235,0.8)] transition hover:brightness-110 sm:px-3"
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
                className={`relative ${HEADER_BUTTON}`}
              >
                📋<span className="hidden sm:inline"> My cases</span>
                {unreadReplies > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[11px] font-bold text-white shadow-[0_0_10px_rgba(244,63,94,0.8)] ring-2 ring-white dark:ring-slate-950">
                    {unreadReplies > 9 ? '9+' : unreadReplies}
                  </span>
                )}
              </button>
            )}
            <ThemeToggle />
            <SignedInAs account={account} onLogout={onLogout} />
          </div>
        </header>

        {isAgent && (
          <div className="border-b border-cyan-300/50 bg-cyan-50/80 px-6 py-2 text-center text-sm text-cyan-900 backdrop-blur dark:border-cyan-500/20 dark:bg-cyan-950/30 dark:text-cyan-100">
            <strong>Assistant preview.</strong> Chat as a customer would to
            check how the assistant answers, for example after editing an
            article. No case can be opened from here.
          </div>
        )}

        <main className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-2xl space-y-4">
            {messages.length === 0 && !caseDraft && (
              <div className="flex flex-col items-center pt-10 text-center sm:pt-16">
                {/* Logo with a soft glowing ring */}
                <div className="relative mb-5">
                  <div
                    aria-hidden="true"
                    className="absolute -inset-4 rounded-[1.75rem] bg-gradient-to-br from-cyan-400/30 to-blue-600/30 blur-xl"
                  />
                  <ConsoleLogo className="relative h-16 w-16 drop-shadow-[0_10px_30px_rgba(59,130,246,0.55)]" />
                </div>
                <h2 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
                  How can I{' '}
                  <span className="bg-gradient-to-r from-cyan-500 to-blue-600 bg-clip-text text-transparent">
                    help
                  </span>{' '}
                  today?
                </h2>
                <p className="mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">
                  Ask a support question in English, Bahasa Melayu, 中文 or
                  粵語. If I can't solve it, I'll prepare a case for a human
                  agent.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {FEATURES.map((f) => (
                    <span
                      key={f}
                      className="rounded-full border border-slate-200 bg-white/70 px-3 py-1 text-xs text-slate-600 backdrop-blur dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
                    >
                      {f}
                    </span>
                  ))}
                </div>
                <div className="mt-8 grid w-full max-w-xl gap-2.5 sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s.text}
                      type="button"
                      onClick={() => pickSuggestion(s.text)}
                      className="group flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white/80 px-4 py-3 text-left text-sm text-slate-700 shadow-sm backdrop-blur transition hover:-translate-y-0.5 hover:border-cyan-400/60 hover:shadow-[0_10px_30px_-12px_rgba(34,211,238,0.6)] dark:border-white/10 dark:bg-slate-900/60 dark:text-slate-200"
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-base transition group-hover:bg-cyan-500/10 dark:bg-white/5"
                      >
                        {s.icon}
                      </span>
                      <span className="min-w-0 flex-1">{s.text}</span>
                      <span
                        aria-hidden="true"
                        className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-cyan-500 dark:text-slate-600"
                      >
                        →
                      </span>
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
                  <ConsoleLogo className="mt-1 h-8 w-8 shrink-0 drop-shadow-[0_4px_10px_rgba(59,130,246,0.35)]" />
                )}
                <div
                  className={`flex max-w-[80%] min-w-0 flex-col gap-1 ${
                    m.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                <div
                  className={`max-w-full whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 ${
                    m.role === 'user'
                      ? 'rounded-br-md bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-[0_8px_24px_-10px_rgba(37,99,235,0.8)]'
                      : 'rounded-tl-md border border-slate-200/80 bg-white/90 text-slate-900 shadow-sm backdrop-blur dark:border-white/10 dark:bg-slate-900/70 dark:text-slate-100'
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

                {/* The articles the answer is based on; each opens in a pop-up. */}
                {m.role === 'assistant' && m.sources && m.sources.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pl-1 text-xs">
                    <span className="text-slate-400 dark:text-slate-500">Sources:</span>
                    {m.sources.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setOpenArticle(s)}
                        title="Read this article"
                        className="flex max-w-full items-center gap-1 rounded-full border border-cyan-300/70 bg-cyan-50/80 px-2.5 py-0.5 text-left text-cyan-800 transition hover:border-cyan-400 hover:bg-cyan-100 dark:border-cyan-500/30 dark:bg-cyan-950/40 dark:text-cyan-200 dark:hover:bg-cyan-900/50"
                      >
                        <span aria-hidden="true">📄</span>
                        <span className="truncate">{s.title}</span>
                      </button>
                    ))}
                  </div>
                )}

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
                              : 'opacity-50 grayscale hover:bg-slate-200/70 hover:opacity-100 hover:grayscale-0 dark:hover:bg-white/10'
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
                          className="font-medium text-cyan-600 hover:underline dark:text-cyan-400"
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
                <div className="rounded-2xl border border-dashed border-cyan-400/60 bg-cyan-50/80 px-4 py-3 text-sm text-cyan-900 dark:border-cyan-500/30 dark:bg-cyan-950/30 dark:text-cyan-100">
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
                <ConsoleLogo className="h-8 w-8 shrink-0 drop-shadow-[0_4px_10px_rgba(59,130,246,0.35)]" />
                <div className="flex items-center gap-1 rounded-2xl rounded-tl-md border border-slate-200/80 bg-white/90 px-4 py-3 shadow-sm backdrop-blur dark:border-white/10 dark:bg-slate-900/70">
                  <span className="sr-only">Thinking...</span>
                  <span className="typing-dot h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.9)]" />
                  <span className="typing-dot h-2 w-2 rounded-full bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.9)]" />
                  <span className="typing-dot h-2 w-2 rounded-full bg-blue-500 shadow-[0_0_6px_rgba(59,130,246,0.9)]" />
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
            <div className="rounded-2xl border border-slate-200/80 bg-white/85 shadow-lg shadow-slate-300/40 backdrop-blur-md transition focus-within:border-cyan-400/70 focus-within:shadow-[0_0_0_4px_rgba(34,211,238,0.12),0_12px_32px_-12px_rgba(37,99,235,0.45)] dark:border-white/10 dark:bg-slate-900/70 dark:shadow-black/40">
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
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10'
                      }`}
                    >
                      {voice.listening ? '■ Stop' : '🎤 Speak'}
                    </button>
                    <select
                      value={voiceLang}
                      onChange={(e) => setVoiceLang(e.target.value)}
                      title="Voice language"
                      className="h-9 rounded-xl bg-transparent px-2 text-sm text-slate-600 outline-none hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10 [&>option]:text-slate-900"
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
                    className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-[0_6px_18px_-6px_rgba(37,99,235,0.9)] transition hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:from-slate-300 disabled:to-slate-300 disabled:shadow-none dark:disabled:from-slate-600 dark:disabled:to-slate-600"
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

      {active && <ToastStack toasts={toasts} onDismiss={dismissToast} />}
      {openArticle && (
        <ArticleView
          token={token}
          articleId={openArticle.id}
          title={openArticle.title}
          onClose={() => setOpenArticle(null)}
        />
      )}
    </div>
  );
}