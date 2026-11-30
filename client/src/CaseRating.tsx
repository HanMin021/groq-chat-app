import { useState, type FormEvent } from 'react';
import { rateCase, type MyCase } from './api';
import Stars from './Stars';

type Props = {
  token: string;
  caseItem: MyCase;
  // Called with the customer's updated case list after a rating is saved.
  onRated: (cases: MyCase[]) => void;
};

const LABELS = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Excellent'];

// Asks the customer to rate a resolved case, or shows the rating they gave.
export default function CaseRating({ token, caseItem, onRated }: Props) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  if (caseItem.rating !== null) {
    return (
      <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600 dark:bg-slate-900 dark:text-slate-300">
        Your rating: <Stars value={caseItem.rating} />
        {caseItem.rating_comment && (
          <p className="mt-1 whitespace-pre-wrap text-slate-500 dark:text-slate-400">
            “{caseItem.rating_comment}”
          </p>
        )}
      </div>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (rating === 0 || saving) return;
    setSaving(true);
    setError('');
    try {
      onRated(await rateCase(token, caseItem.id, rating, comment));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your rating');
    } finally {
      setSaving(false);
    }
  }

  const shown = hover || rating;

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3 dark:border-amber-500/30 dark:bg-amber-950/30"
    >
      <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
        How did we do on this case?
      </p>
      <div className="flex items-center gap-2" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setRating(n)}
            onMouseEnter={() => setHover(n)}
            aria-label={`${n} star${n === 1 ? '' : 's'}: ${LABELS[n]}`}
            aria-pressed={rating === n}
            className={`text-2xl leading-none transition hover:scale-110 ${
              n <= shown ? 'text-amber-400' : 'text-slate-300 dark:text-slate-600'
            }`}
          >
            ★
          </button>
        ))}
        <span className="text-sm text-slate-500 dark:text-slate-400">
          {LABELS[shown]}
        </span>
      </div>
      {rating > 0 && (
        <>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder="Anything you'd like to tell us? (optional)"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-200 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-amber-500 px-4 py-1.5 text-sm font-medium text-white transition hover:bg-amber-600 disabled:opacity-60"
          >
            {saving ? 'Sending...' : 'Send rating'}
          </button>
        </>
      )}
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </form>
  );
}
