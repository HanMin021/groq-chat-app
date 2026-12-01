import { useState, type KeyboardEvent } from 'react';
import type { Conversation } from './api';

type Props = {
  conversations: Conversation[];
  activeId: number | undefined;
  onSelect: (id: number) => void;
  onNewChat: () => void;
  onDelete: (id: number) => void | Promise<void>;
  onRename: (id: number, title: string) => void | Promise<void>;
  // Phones: the list is a drawer that slides in from the left.
  mobileOpen: boolean;
  onCloseMobile: () => void;
};

export default function Sidebar({
  conversations,
  activeId,
  onSelect,
  onNewChat,
  onDelete,
  onRename,
  mobileOpen,
  onCloseMobile,
}: Props) {
  const [menu, setMenu] = useState<{
    id: number;
    top: number;
    left: number;
  } | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  // The chat being renamed, and the name typed so far.
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [nameDraft, setNameDraft] = useState('');

  const confirmTitle =
    conversations.find((c) => c.id === confirmId)?.title ?? '';

  async function confirmDelete() {
    if (confirmId === null) return;
    setDeleting(true);
    try {
      await onDelete(confirmId);
    } finally {
      setDeleting(false);
      setConfirmId(null);
    }
  }

  function startRename(id: number) {
    setNameDraft(conversations.find((c) => c.id === id)?.title ?? '');
    setRenamingId(id);
  }

  // Saves the new name, unless it is empty or unchanged.
  function finishRename() {
    if (renamingId === null) return;
    const id = renamingId;
    const title = nameDraft.trim();
    setRenamingId(null);
    const current = conversations.find((c) => c.id === id)?.title;
    if (title && title !== current) onRename(id, title);
  }

  function handleRenameKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      finishRename();
    } else if (e.key === 'Escape') {
      setRenamingId(null);
    }
  }

  return (
    <>
      {/* Phones: dark backdrop behind the open drawer; tapping it closes it */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-sm md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] shrink-0 flex-col border-r border-slate-200/80 bg-white/95 backdrop-blur-md transition-transform duration-200 md:relative md:z-auto md:w-64 md:translate-x-0 md:bg-white/60 dark:border-white/10 dark:bg-slate-950/95 md:dark:bg-slate-950/50 ${
          mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
        aria-label="Chats"
      >
        <div className="flex items-center gap-2 p-3">
          <button
            onClick={onNewChat}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3 py-2.5 text-sm font-medium text-white shadow-[0_6px_20px_-8px_rgba(37,99,235,0.8)] transition hover:brightness-110 active:scale-[0.98]"
          >
            <span aria-hidden="true" className="text-base leading-none">+</span> New chat
          </button>
          <button
            onClick={onCloseMobile}
            aria-label="Close chat list"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-200/70 md:hidden dark:text-slate-400 dark:hover:bg-white/10"
          >
            ✕
          </button>
        </div>

        <p className="px-4 pt-1 pb-2 text-[10px] font-semibold tracking-[0.16em] text-slate-400 uppercase dark:text-slate-500">
          Recent chats
        </p>

        <nav className="flex-1 space-y-1 overflow-y-auto px-2 pb-3">
          {conversations.length === 0 && (
            <p className="px-2 py-4 text-sm text-slate-400 dark:text-slate-500">
              No chats yet.
            </p>
          )}
          {conversations.map((c) => {
            const active = c.id === activeId;
            if (renamingId === c.id) {
              return (
                <input
                  key={c.id}
                  autoFocus
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={handleRenameKey}
                  onBlur={finishRename}
                  maxLength={200}
                  aria-label="Chat name"
                  className="w-full rounded-xl border border-cyan-400 bg-white px-3 py-2 text-sm text-slate-900 ring-2 ring-cyan-400/30 outline-none dark:bg-slate-900 dark:text-slate-100"
                />
              );
            }
            return (
              <div
                key={c.id}
                className={`group relative flex items-center rounded-xl border transition ${
                  active
                    ? 'border-cyan-400/50 bg-gradient-to-r from-cyan-500/10 to-blue-600/10 shadow-[0_0_16px_-8px_rgba(34,211,238,0.9)]'
                    : 'border-transparent hover:bg-slate-200/60 dark:hover:bg-white/5'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-gradient-to-b from-cyan-400 to-blue-600"
                  />
                )}
                <button
                  onClick={() => onSelect(c.id)}
                  onDoubleClick={() => startRename(c.id)}
                  title="Double-click to rename"
                  className={`flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left text-sm ${
                    active
                      ? 'font-medium text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <span aria-hidden="true" className={`text-xs ${active ? 'text-cyan-500' : 'text-slate-400'}`}>
                    💬
                  </span>
                  <span className="truncate">{c.title}</span>
                </button>
                <button
                  aria-label="Chat options"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setMenu({ id: c.id, top: r.bottom + 4, left: Math.max(8, r.right - 144) });
                  }}
                  className={`mr-1 rounded-md px-2 py-1 text-slate-500 hover:bg-slate-200 focus:opacity-100 dark:text-slate-400 dark:hover:bg-white/10 ${
                    menu?.id === c.id
                      ? 'opacity-100'
                      : 'opacity-100 md:opacity-0 md:group-hover:opacity-100'
                  }`}
                >
                  ⋯
                </button>
              </div>
            );
          })}
        </nav>
      </aside>

      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div
            style={{ top: menu.top, left: menu.left }}
            className="fixed z-50 w-36 rounded-xl border border-slate-200 bg-white/95 p-1 shadow-xl backdrop-blur dark:border-white/10 dark:bg-slate-900/95"
          >
            <button
              onClick={() => {
                startRename(menu.id);
                setMenu(null);
              }}
              className="block w-full rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/10"
            >
              ✏️ Rename
            </button>
            <button
              onClick={() => {
                setConfirmId(menu.id);
                setMenu(null);
              }}
              className="block w-full rounded-lg px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
            >
              🗑 Delete
            </button>
          </div>
        </>
      )}

      {confirmId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 px-4 backdrop-blur-sm">
          <div className="w-full max-w-sm space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-slate-900">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Delete chat?
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              &ldquo;{confirmTitle}&rdquo; will be removed from your chat list.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmId(null)}
                disabled={deleting}
                className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 dark:bg-white/10 dark:text-slate-200 dark:hover:bg-white/15"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={deleting}
                className="rounded-xl bg-gradient-to-r from-red-500 to-rose-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:brightness-110 disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
