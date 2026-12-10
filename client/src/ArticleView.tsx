import { useEffect, useRef, useState } from 'react';
import { getKbArticle } from './api';

// A pop-up showing one knowledge base article, opened from the "Sources"
// links under an assistant answer.
export default function ArticleView({
  token,
  articleId,
  title,
  onClose,
}: {
  token: string;
  articleId: number;
  // Shown while the article loads.
  title: string;
  onClose: () => void;
}) {
  const [article, setArticle] = useState<{ title: string; content: string; updated_at: string } | null>(
    null
  );
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    getKbArticle(token, articleId)
      .then((a) => {
        if (!cancelled) setArticle(a);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load the article');
      });
    return () => {
      cancelled = true;
    };
  }, [token, articleId]);

  useEffect(() => {
    dialogRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:items-center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="article-title"
        tabIndex={-1}
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none dark:border-white/10 dark:bg-slate-900"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold tracking-[0.14em] text-cyan-600 uppercase dark:text-cyan-400">
              Knowledge base article
            </p>
            <h2 id="article-title" className="mt-1 text-lg font-semibold break-words text-slate-900 dark:text-white">
              {article?.title ?? title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg px-2 py-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
          >
            ✕
          </button>
        </div>

        {error ? (
          <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
            {error}
          </p>
        ) : !article ? (
          <div className="mt-4 space-y-2" aria-label="Loading article">
            <div className="h-3 w-full animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
            <div className="h-3 w-5/6 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-slate-200 dark:bg-slate-700" />
          </div>
        ) : (
          <>
            <p className="mt-4 text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-700 dark:text-slate-200">
              {article.content}
            </p>
            <p className="mt-4 text-xs text-slate-400">
              Last updated {new Date(article.updated_at).toLocaleDateString()}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
