import { useEffect, useRef, useState, type FormEvent } from 'react';
import { addKbArticle, draftCaseArticle, type ArticleSource } from './api';

// The "Draft knowledge base article" window on a case. The AI writes a draft
// from the case; the agent checks and edits it, then saves it to the
// knowledge base. Nothing is saved until the agent presses Save.

const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-violet-400 focus:ring-2 focus:ring-violet-400/30 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-100';

const labelClass =
  'mb-1 block text-[10px] font-semibold tracking-[0.14em] text-slate-400 uppercase';

export default function CaseToArticle({
  token,
  caseId,
  onClose,
}: {
  token: string;
  caseId: number;
  onClose: () => void;
}) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [keywords, setKeywords] = useState('');
  const [similar, setSimilar] = useState<ArticleSource[]>([]);
  const [drafting, setDrafting] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  // Pressing "Write again" adds one, which makes the effect below ask again.
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    // A draft that arrives after the window closed (or after "Write again")
    // is ignored.
    let cancelled = false;
    draftCaseArticle(token, caseId)
      .then((d) => {
        if (cancelled) return;
        setTitle(d.title);
        setContent(d.content);
        setKeywords(d.keywords);
        setSimilar(d.similar);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not draft the article');
        }
      })
      .finally(() => {
        if (!cancelled) setDrafting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, caseId, attempts]);

  function draftAgain() {
    setDrafting(true);
    setError('');
    setAttempts((n) => n + 1);
  }

  useEffect(() => {
    dialogRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving) onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving || drafting || !title.trim() || !content.trim()) return;
    setSaving(true);
    setError('');
    try {
      await addKbArticle(token, { title, content, keywords });
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the article');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:items-center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="draft-article-title"
        tabIndex={-1}
        className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none dark:border-white/10 dark:bg-slate-900"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="draft-article-title" className="text-lg font-semibold text-slate-900 dark:text-white">
            📚 Knowledge base article from case #{caseId}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
            className="rounded-lg px-2 py-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
          >
            ✕
          </button>
        </div>

        {saved ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-emerald-300/70 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/30 dark:text-emerald-100">
              <p className="font-semibold">Saved to the knowledge base.</p>
              <p className="mt-1">
                “{title.trim()}” is active now, so the assistant can use it in its next answers. You
                can change or switch it off under Knowledge base.
              </p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={save} className="mt-3 space-y-4">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              The AI wrote this draft from the case, leaving out the customer's details. Check that
              every step is right before saving: the assistant will answer customers from it.
            </p>

            {similar.length > 0 && !drafting && (
              <div className="rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-100">
                <p className="font-semibold">These articles may already cover it:</p>
                <ul className="mt-1 list-disc pl-5">
                  {similar.map((s) => (
                    <li key={s.id}>{s.title}</li>
                  ))}
                </ul>
                <p className="mt-1 text-xs">
                  If one does, you could improve it under Knowledge base instead of adding a new one.
                </p>
              </div>
            )}

            {drafting ? (
              <div className="space-y-3 py-2" aria-label="Writing the draft">
                <p className="flex items-center gap-2 text-sm text-violet-700 dark:text-violet-300">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-violet-300 border-t-violet-600" />
                  Writing a draft from the case...
                </p>
                <div className="h-3 w-2/3 animate-pulse rounded bg-violet-200/70 dark:bg-violet-800/40" />
                <div className="h-3 w-full animate-pulse rounded bg-violet-200/70 dark:bg-violet-800/40" />
                <div className="h-3 w-5/6 animate-pulse rounded bg-violet-200/70 dark:bg-violet-800/40" />
              </div>
            ) : (
              <>
                <label className="block">
                  <span className={labelClass}>Title</span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={200}
                    required
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>Content</span>
                  <textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    rows={10}
                    maxLength={10000}
                    required
                    className={inputClass}
                  />
                </label>
                <label className="block">
                  <span className={labelClass}>Keywords (used to find this article)</span>
                  <input
                    value={keywords}
                    onChange={(e) => setKeywords(e.target.value)}
                    maxLength={500}
                    className={inputClass}
                  />
                </label>
              </>
            )}

            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={draftAgain}
                disabled={drafting || saving}
                className="mr-auto rounded-xl border border-violet-200 px-4 py-2 text-sm font-medium text-violet-700 transition hover:bg-violet-50 disabled:opacity-50 dark:border-violet-500/30 dark:text-violet-300 dark:hover:bg-violet-900/30"
              >
                ↻ Write again
              </button>
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={drafting || saving || !title.trim() || !content.trim()}
                className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-50"
              >
                {saving && (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                )}
                {saving ? 'Saving...' : 'Save to knowledge base'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
