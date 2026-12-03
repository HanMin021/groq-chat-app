import { useEffect, useRef, useState, type FormEvent } from 'react';
import { listMergeCandidates, mergeCase, type MergeCandidate } from './api';
import { STATUS_DOT, STATUS_LABEL } from './caseStyles';

// The "Merge into another case" window. The agent picks the main case (the
// same customer's other cases are listed, likely duplicates first) or types
// its number, then confirms. Everything moves into the main case and this
// case is closed.

export default function MergeCase({
  token,
  caseId,
  initialTarget,
  onMerged,
  onClose,
}: {
  token: string;
  caseId: number;
  // Picked already (from the "looks like a duplicate" hint).
  initialTarget?: number;
  onMerged: (targetId: number) => void;
  onClose: () => void;
}) {
  const [candidates, setCandidates] = useState<MergeCandidate[] | null>(null);
  const [picked, setPicked] = useState<number | null>(initialTarget ?? null);
  const [typed, setTyped] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    listMergeCandidates(token, caseId)
      .then((c) => {
        if (cancelled) return;
        setCandidates(c);
        // A clear duplicate is picked for the agent.
        setPicked((p) => p ?? (c.length > 0 && c[0]!.likely_duplicate ? c[0]!.id : null));
      })
      .catch((err) => {
        if (!cancelled) {
          setCandidates([]);
          setError(err instanceof Error ? err.message : 'Could not load the cases');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, caseId]);

  useEffect(() => {
    dialogRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !merging) onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, merging]);

  const typedNumber = /^#?\d{1,9}$/.test(typed.trim()) ? Number(typed.trim().replace('#', '')) : null;
  const target = typed.trim() ? typedNumber : picked;
  const targetCase = candidates?.find((c) => c.id === target);

  function next(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (target === null) {
      setError(typed.trim() ? 'Type a case number, like 17 or #17.' : 'Pick the case to merge into.');
      return;
    }
    if (target === caseId) {
      setError('A case cannot be merged into itself.');
      return;
    }
    setConfirming(true);
  }

  async function merge() {
    if (target === null || merging) return;
    setMerging(true);
    setError('');
    try {
      await mergeCase(token, caseId, target);
      onMerged(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not merge the cases');
      setConfirming(false);
      setMerging(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-3 backdrop-blur-sm sm:items-center"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !merging) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="merge-title"
        tabIndex={-1}
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl outline-none dark:border-white/10 dark:bg-slate-900"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="merge-title" className="text-lg font-semibold text-slate-900 dark:text-white">
            🔀 Merge case #{caseId} into another case
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={merging}
            aria-label="Close"
            className="rounded-lg px-2 py-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white"
          >
            ✕
          </button>
        </div>

        {confirming && target !== null ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-amber-300/70 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-100">
              <p className="font-semibold">
                Merge case #{caseId} into case #{target}
                {targetCase ? `: ${targetCase.title}` : ''}?
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>All messages, files and internal notes move to case #{target}.</li>
                <li>Case #{caseId} is closed. Its description is kept as a note on case #{target}.</li>
                <li>The customer gets an email saying the cases were combined.</li>
                <li>
                  <strong>This cannot be undone.</strong>
                </li>
              </ul>
            </div>
            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={merging}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
              >
                Back
              </button>
              <button
                type="button"
                onClick={merge}
                disabled={merging}
                className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-60"
              >
                {merging && (
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                )}
                {merging ? 'Merging...' : `Merge into #${target}`}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={next} className="mt-3 space-y-4">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Use this when the customer opened two cases about the same problem. Pick the case to
              keep; this case's messages, files and notes move there.
            </p>

            <fieldset>
              <legend className="mb-2 text-[10px] font-semibold tracking-[0.14em] text-slate-400 uppercase">
                This customer's other cases
              </legend>
              {candidates === null ? (
                <p className="text-sm text-slate-400">Loading...</p>
              ) : candidates.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-400 dark:border-white/10">
                  This customer has no other cases.
                </p>
              ) : (
                <ul className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                  {candidates.map((c) => {
                    const selected = !typed.trim() && picked === c.id;
                    return (
                      <li key={c.id}>
                        <label
                          className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition ${
                            selected
                              ? 'border-cyan-400/70 bg-cyan-50 dark:bg-cyan-500/10'
                              : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:border-white/20'
                          }`}
                        >
                          <input
                            type="radio"
                            name="merge-target"
                            checked={selected}
                            onChange={() => {
                              setPicked(c.id);
                              setTyped('');
                            }}
                            className="mt-1"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block break-words font-medium text-slate-800 dark:text-slate-100">
                              <span className="font-mono text-xs text-slate-400">#{c.id}</span> {c.title}
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                              <span className="flex items-center gap-1.5">
                                <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[c.status] ?? ''}`} />
                                {STATUS_LABEL[c.status] ?? c.status}
                              </span>
                              <span>Opened {new Date(c.created_at).toLocaleDateString()}</span>
                              {c.likely_duplicate && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                                  Looks like the same problem
                                </span>
                              )}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </fieldset>

            <label className="block">
              <span className="mb-1 block text-[10px] font-semibold tracking-[0.14em] text-slate-400 uppercase">
                Or type a case number
              </span>
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                inputMode="numeric"
                maxLength={10}
                placeholder="e.g. 17"
                className="w-40 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/30 dark:border-white/10 dark:bg-slate-950/60 dark:text-slate-100"
              />
            </label>

            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-110 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
