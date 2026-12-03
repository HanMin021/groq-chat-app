import { useEffect, useRef, useState } from 'react';
import {
  addSavedReply,
  deleteSavedReply,
  listSavedReplies,
  updateSavedReply,
  type SavedReply,
} from './api';

type Props = {
  token: string;
  // What the agent has written so far, offered as a new saved reply.
  currentText: string;
  // Puts the chosen reply into the reply box.
  onInsert: (body: string) => void;
  disabled?: boolean;
};

// "Saved replies" button next to the reply box: pick a ready-made answer,
// or save, edit and delete them. Shared by all agents.
export default function SavedReplies({ token, currentText, onInsert, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const [replies, setReplies] = useState<SavedReply[] | null>(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  // null = the list; 'new' = adding one; a number = editing that one.
  const [editing, setEditing] = useState<'new' | number | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Load the list each time the panel opens, so other agents' new ones show.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    listSavedReplies(token)
      .then((r) => {
        if (!cancelled) {
          setReplies(r);
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load saved replies');
      });
    return () => {
      cancelled = true;
    };
  }, [open, token]);

  // Close on Escape or a click outside the panel.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    function onClick(e: MouseEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  function startNew() {
    setEditing('new');
    setTitle('');
    setBody(currentText.trim());
    setError('');
  }

  function startEdit(r: SavedReply) {
    setEditing(r.id);
    setTitle(r.title);
    setBody(r.body);
    setError('');
  }

  // Not a <form>: this panel sits inside the reply form.
  async function handleSave() {
    if (saving || !title.trim() || !body.trim()) return;
    setSaving(true);
    setError('');
    try {
      setReplies(
        editing === 'new'
          ? await addSavedReply(token, title, body)
          : await updateSavedReply(token, editing as number, title, body)
      );
      setEditing(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(r: SavedReply) {
    if (!window.confirm(`Delete the saved reply "${r.title}" for all agents?`)) return;
    setError('');
    try {
      setReplies(await deleteSavedReply(token, r.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete');
    }
  }

  const words = filter.trim().toLowerCase();
  const shown = (replies ?? []).filter(
    (r) => !words || `${r.title} ${r.body}`.toLowerCase().includes(words)
  );

  const inputClass =
    'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/30 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-100';

  return (
    <div ref={boxRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => {
          // Each opening starts on the full list.
          setOpen((o) => !o);
          setFilter('');
          setEditing(null);
          setError('');
        }}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Insert a ready-made reply"
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium whitespace-nowrap text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 dark:border-white/15 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
      >
        <span aria-hidden="true">📋</span> Saved replies
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Saved replies"
          className="absolute right-0 bottom-full z-30 mb-2 flex max-h-[26rem] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_20px_50px_-20px_rgba(15,23,42,0.5)] dark:border-white/10 dark:bg-slate-900"
        >
          {editing === null ? (
            <>
              <div className="flex items-center gap-2 border-b border-slate-200/80 p-2 dark:border-white/10">
                <input
                  autoFocus
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  placeholder="Find a saved reply..."
                  aria-label="Find a saved reply"
                  className={inputClass}
                />
                <button
                  type="button"
                  onClick={startNew}
                  title={currentText.trim() ? 'Save what you have written as a new reply' : 'Add a new saved reply'}
                  className="shrink-0 rounded-lg bg-gradient-to-r from-cyan-500 to-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:brightness-110"
                >
                  + New
                </button>
              </div>
              {error && (
                <p className="m-2 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">
                  {error}
                </p>
              )}
              <ul className="flex-1 overflow-y-auto p-1">
                {replies === null && !error && (
                  <li className="p-3 text-sm text-slate-400">Loading...</li>
                )}
                {replies !== null && shown.length === 0 && (
                  <li className="p-3 text-sm text-slate-400">
                    {replies.length === 0
                      ? 'No saved replies yet. Write a reply, then press + New to keep it.'
                      : 'No saved reply matches.'}
                  </li>
                )}
                {shown.map((r) => (
                  <li key={r.id} className="group flex items-start gap-1 rounded-xl hover:bg-slate-100 dark:hover:bg-white/5">
                    <button
                      type="button"
                      onClick={() => {
                        onInsert(r.body);
                        setOpen(false);
                      }}
                      className="min-w-0 flex-1 px-2.5 py-2 text-left"
                    >
                      <span className="block truncate text-sm font-medium text-slate-900 dark:text-white">
                        {r.title}
                      </span>
                      <span className="line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                        {r.body}
                      </span>
                    </button>
                    <span className="flex shrink-0 gap-0.5 py-1.5 pr-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(r)}
                        aria-label={`Edit ${r.title}`}
                        title="Edit"
                        className="rounded-md p-1 text-xs text-slate-400 transition hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(r)}
                        aria-label={`Delete ${r.title}`}
                        title="Delete"
                        className="rounded-md p-1 text-xs text-slate-400 transition hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-950 dark:hover:text-red-300"
                      >
                        🗑
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="space-y-2 p-3">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {editing === 'new' ? 'New saved reply' : 'Edit saved reply'}
              </p>
              <input
                autoFocus
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => {
                  // Enter would otherwise send the reply form.
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSave();
                  }
                }}
                maxLength={100}
                placeholder="Name, e.g. Password reset steps"
                aria-label="Name"
                className={inputClass}
              />
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={2000}
                rows={6}
                placeholder="The reply text"
                aria-label="Reply text"
                className={inputClass}
              />
              <p className="text-[11px] text-slate-400">Every agent can use, edit and delete saved replies.</p>
              {error && (
                <p className="rounded-lg bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(null);
                    setError('');
                  }}
                  className="rounded-lg px-3 py-1.5 text-sm text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving || !title.trim() || !body.trim()}
                  className="rounded-lg bg-gradient-to-r from-cyan-500 to-indigo-600 px-3 py-1.5 text-sm font-medium text-white transition hover:brightness-110 disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
