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
      <div className="mt-4 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2 text-sm text-slate-600 dark:border-white/10 dark:bg-slate-950/40 dark:text-slate-300">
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
      className="mt-4 space-y-2 rounded-xl border border-amber-300/60 bg-gradient-to-br from-amber-50 to-orange-50/60 px-4 py-3 shadow-[0_0_24px_-12px_rgba(251,191,36,0.8)] dark:border-amber-500/30 dark:from-amber-950/30 dark:to-orange-950/20"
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
              n <= shown
                ? 'text-amber-400 drop-shadow-[0_0_6px_rgba(251,191,36,0.7)]'
                : 'text-slate-300 dark:text-slate-600'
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
            className="w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 text-sm text-slate-900 outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-1.5 text-sm font-medium text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
          >
            {saving ? 'Sending...' : 'Send rating'}
          </button>
        </>
      )}
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
    </form>
  );
}
