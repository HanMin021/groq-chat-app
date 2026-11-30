import { useEffect, useState, type FormEvent } from 'react';
import {
  createCase,
  findSimilarCases,
  type CaseDraft,
  type SimilarCase,
} from './api';
import { CATEGORIES, CATEGORY_LABELS, type CaseCategory } from './categories';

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
      <div className="rounded-2xl bg-green-50 px-4 py-3 text-sm text-green-800 dark:bg-green-950 dark:text-green-200">
        Your case has been opened. Case number: <strong>#{caseNumber}</strong>.
        A support agent will review it.
      </div>
    );
  }

  const fieldClass =
    'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-200 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100';

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-800"
    >
      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
        Support case
      </h2>

      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
        Not submitted yet. Check the details, then press “Submit case” so a
        support agent can see it.
      </p>

      <label className="block space-y-1 text-sm text-slate-600 dark:text-slate-300">
        Title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={200}
          required
          className={fieldClass}
        />
      </label>

      <label className="block space-y-1 text-sm text-slate-600 dark:text-slate-300">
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
        <label className="block space-y-1 text-sm text-slate-600 dark:text-slate-300">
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

        <label className="block space-y-1 text-sm text-slate-600 dark:text-slate-300">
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
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
          {error}
        </p>
      )}

      {similar && similar.length > 0 ? (
        <div
          role="alert"
          className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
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
                className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white transition hover:bg-indigo-700"
              >
                Go to My cases
              </button>
            )}
            <button
              type="button"
              onClick={submitAnyway}
              disabled={submitting}
              className="rounded-lg bg-white px-3 py-1.5 font-medium text-slate-700 ring-1 ring-slate-300 transition hover:bg-slate-50 disabled:opacity-60 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-600 dark:hover:bg-slate-700"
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
          className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
        >
          {submitting ? 'Submitting...' : 'Submit case'}
        </button>
      )}
    </form>
  );
}
