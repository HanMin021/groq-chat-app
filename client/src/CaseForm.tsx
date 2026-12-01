import { useEffect, useState, type FormEvent } from 'react';
import {
  createCase,
  findSimilarCases,
  type CaseDraft,
  type SimilarCase,
} from './api';
import { CATEGORIES, CATEGORY_LABELS, type CaseCategory } from './categories';
import { FIELD, GLASS_CARD, PRIMARY_BUTTON } from './ui';

const labelClass =
  'block space-y-1.5 text-[11px] font-semibold tracking-[0.12em] text-slate-500 uppercase dark:text-slate-400';

type Props = {
  token: string;
  conversationId: number | undefined;
  draft: CaseDraft;
  // Opens My cases, so the customer can add to an existing case instead.
  onOpenMyCases?: () => void;
};

export default function CaseForm({
  token,
  conversationId,
  draft,
  onOpenMyCases,
}: Props) {
  const [title, setTitle] = useState(draft.title);
  const [description, setDescription] = useState(draft.description);
  const [severity, setSeverity] = useState<CaseDraft['severity']>(
    draft.severity
  );
  const [category, setCategory] = useState<CaseCategory>(
    draft.category ?? 'other'
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [caseNumber, setCaseNumber] = useState<number | null>(null);
  // Open cases that look like this one. Shown once; "submit anyway" goes ahead.
  const [similar, setSimilar] = useState<SimilarCase[] | null>(null);

  // Ask the browser to confirm before the page is refreshed or closed
  // while text has been entered and the case is not submitted yet.
  const hasUnsentText =
    caseNumber === null && (title.trim() !== '' || description.trim() !== '');

  useEffect(() => {
    if (!hasUnsentText) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsentText]);

  async function submit() {
    const result = await createCase(token, {
      title,
      description,
      severity,
      category,
      conversationId,
    });
    setCaseNumber(result.caseNumber);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      // First time only: warn if the customer already has a similar open case.
      if (similar === null) {
        // If the check itself fails, do not block the customer.
        const found = await findSimilarCases(token, title, description).catch(
          () => []
        );
        if (found.length > 0) {
          setSimilar(found);
          return;
        }
      }
      await submit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit the case');
    } finally {
      setSubmitting(false);
    }
  }

  async function submitAnyway() {
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      await submit();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit the case');
    } finally {
      setSubmitting(false);
    }
  }

  if (caseNumber !== null) {
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-emerald-300/60 bg-emerald-50/90 px-4 py-3 text-sm text-emerald-900 shadow-[0_0_24px_-10px_rgba(16,185,129,0.8)] backdrop-blur dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-100">
        <span
          aria-hidden="true"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-xs text-white"
        >
          ✓
        </span>
        <p>
          Your case has been opened. Case number: <strong>#{caseNumber}</strong>.
          A support agent will review it.
        </p>
      </div>
    );
  }

  const fieldClass = `${FIELD} normal-case tracking-normal font-normal`;

  return (
    <form
      onSubmit={handleSubmit}
      className={`relative space-y-4 overflow-hidden p-5 ${GLASS_CARD}`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400 to-transparent"
      />
      <h2 className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
        <span aria-hidden="true">📝</span> Support case
      </h2>

      <p className="flex items-center gap-2 rounded-xl border border-amber-300/60 bg-amber-50/80 px-3 py-2 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-200">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]" />
        Not submitted yet. Check the details, then press “Submit case” so a
        support agent can see it.
      </p>

      <label className={labelClass}>
        Title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          required
          className={fieldClass}
        />
      </label>

      <label className={labelClass}>
        Description
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={5}
          maxLength={5000}
          required
          className={fieldClass}
        />
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelClass}>
          Category
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as CaseCategory)}
            className={fieldClass}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>

        <label className={labelClass}>
          Severity
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as CaseDraft['severity'])}
            className={fieldClass}
          >
            <option value="urgent">Urgent (Severity 1)</option>
            <option value="high">High (Severity 2)</option>
            <option value="medium">Medium (Severity 3)</option>
            <option value="low">Low (Severity 4)</option>
          </select>
        </label>
      </div>

      {error && (
        <p className="rounded-xl border border-red-300/60 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-300">
          {error}
        </p>
      )}

      {similar && similar.length > 0 ? (
        <div
          role="alert"
          className="space-y-3 rounded-xl border border-amber-300/70 bg-amber-50/90 px-3 py-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-100"
        >
          <p>
            <strong>You may already have a case for this.</strong> These open
            cases look similar:
          </p>
          <ul className="space-y-1">
            {similar.map((s) => (
              <li key={s.id}>
                <strong>#{s.id}</strong> {s.title}{' '}
                <span className="text-amber-700 dark:text-amber-300">
                  ({s.status === 'in_progress' ? 'in progress' : s.status},
                  opened {new Date(s.created_at).toLocaleDateString()})
                </span>
              </li>
            ))}
          </ul>
          <p>
            If it is the same problem, add a message to that case instead, so
            the agent already working on it sees it.
          </p>
          <div className="flex flex-wrap gap-2">
            {onOpenMyCases && (
              <button
                type="button"
                onClick={onOpenMyCases}
                className={PRIMARY_BUTTON}
              >
                Go to My cases
              </button>
            )}
            <button
              type="button"
              onClick={submitAnyway}
              disabled={submitting}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 font-medium text-slate-700 transition hover:border-cyan-400/60 disabled:opacity-60 dark:border-white/15 dark:bg-white/5 dark:text-slate-200"
            >
              {submitting
                ? 'Submitting...'
                : 'It is a different problem, submit anyway'}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="submit"
          disabled={submitting || !title.trim() || !description.trim()}
          className={`w-full ${PRIMARY_BUTTON}`}
        >
          {submitting ? 'Submitting...' : 'Submit case'}
        </button>
      )}
    </form>
  );
}
