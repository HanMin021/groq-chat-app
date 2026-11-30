import { useEffect, useState } from 'react';
import { getSkills, setSkills, type Skills } from './api';
import { CATEGORIES, CATEGORY_LABELS, type CaseCategory } from './categories';

type Props = { token: string; onClose: () => void };

// A panel where an agent ticks the case categories they handle. New cases in
// those categories are assigned to the matching agent with the fewest open cases.
export default function AgentSkills({ token, onClose }: Props) {
  const [data, setData] = useState<Skills | null>(null);
  const [chosen, setChosen] = useState<Set<CaseCategory>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    getSkills(token)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setChosen(new Set(result.mine));
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : 'Could not load skills');
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  function toggle(category: CaseCategory) {
    setSaved(false);
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      const result = await setSkills(token, [...chosen]);
      setData(result);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save skills');
    } finally {
      setSaving(false);
    }
  }

  // Categories no agent handles: those cases stay unassigned.
  const uncovered = data
    ? CATEGORIES.filter((c) => !data.team.some((m) => m.categories.includes(c)))
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="skills-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6 dark:bg-slate-800"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="skills-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              My skills
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Tick the kinds of cases you handle. A new case goes to the agent
              with that skill who has the fewest open cases.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-700"
          >
            ✕
          </button>
        </div>

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
            {error}
          </p>
        )}

        {!data && !error && <p className="text-sm text-slate-400">Loading...</p>}

        {data && (
          <>
            <div className="grid gap-2 sm:grid-cols-2">
              {CATEGORIES.map((c) => (
                <label
                  key={c}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm transition ${
                    chosen.has(c)
                      ? 'border-indigo-400 bg-indigo-50 text-indigo-800 dark:border-indigo-500 dark:bg-indigo-950 dark:text-indigo-100'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={chosen.has(c)}
                    onChange={() => toggle(c)}
                    className="h-4 w-4 accent-indigo-600"
                  />
                  {CATEGORY_LABELS[c]}
                </label>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={save}
                disabled={saving}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save my skills'}
              </button>
              {saved && (
                <span className="text-sm text-emerald-600 dark:text-emerald-400">✓ Saved</span>
              )}
            </div>

            <section className="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Team
              </h3>
              <ul className="space-y-2 text-sm">
                {data.team.map((m) => (
                  <li key={m.id} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-900">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-medium text-slate-800 dark:text-slate-100">{m.email}</span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {m.openCases} open case{m.openCases === 1 ? '' : 's'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {m.categories.length === 0
                        ? 'No skills set: gets no cases automatically'
                        : m.categories.map((c) => CATEGORY_LABELS[c]).join(' · ')}
                    </p>
                  </li>
                ))}
              </ul>
              {uncovered.length > 0 && (
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                  Nobody handles{' '}
                  <strong>{uncovered.map((c) => CATEGORY_LABELS[c]).join(', ')}</strong>{' '}
                  yet. Those cases stay unassigned until an agent picks them up.
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
