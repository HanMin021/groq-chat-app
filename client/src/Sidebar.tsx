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
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-200 md:static md:z-auto md:w-64 md:translate-x-0 dark:border-slate-700 dark:bg-slate-800 ${
          mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
        }`}
        aria-label="Chats"
      >
        <div className="flex items-center gap-2 p-3">
          <button
            onClick={onNewChat}
            className="flex-1 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-indigo-700"
          >
            + New chat
          </button>
          <button
            onClick={onCloseMobile}
            aria-label="Close chat list"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 md:hidden dark:text-slate-400 dark:hover:bg-slate-700"
          >
            ✕
          </button>
        </div>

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
                  className="w-full rounded-lg border border-indigo-400 bg-white px-3 py-2 text-sm text-slate-900 outline-none ring-2 ring-indigo-200 dark:bg-slate-700 dark:text-slate-100 dark:ring-indigo-900"
                />
              );
            }
            return (
              <div
                key={c.id}
                className={`group flex items-center rounded-lg transition ${
                  active
                    ? 'bg-indigo-50 dark:bg-indigo-900'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                <button
                  onClick={() => onSelect(c.id)}
                  onDoubleClick={() => startRename(c.id)}
                  title="Double-click to rename"
                  className={`block min-w-0 flex-1 truncate px-3 py-2 text-left text-sm ${
                    active
                      ? 'font-medium text-indigo-700 dark:text-indigo-200'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {c.title}
                </button>
                <button
                  aria-label="Chat options"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setMenu({ id: c.id, top: r.bottom + 4, left: Math.max(8, r.right - 144) });
                  }}
                  className={`mr-1 rounded-md px-2 py-1 text-slate-500 hover:bg-slate-200 focus:opacity-100 dark:text-slate-400 dark:hover:bg-slate-600 ${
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
            className="fixed z-50 w-36 rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-600 dark:bg-slate-800"
          >
            <button
              onClick={() => {
                startRename(menu.id);
                setMenu(null);
              }}
              className="block w-full rounded-md px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              ✏️ Rename
            </button>
            <button
              onClick={() => {
                setConfirmId(menu.id);
                setMenu(null);
              }}
              className="block w-full rounded-md px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-slate-700"
            >
              🗑 Delete
            </button>
          </div>
        </>
      )}

      {confirmId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-800">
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
                className="rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={deleting}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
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
