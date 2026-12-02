import { useEffect, useState } from 'react';
import {
  getEmailSettings,
  getSkills,
  setEmailSettings,
  setSkills,
  type EmailSettings,
  type Skills,
} from './api';
import { CATEGORIES, CATEGORY_LABELS, type CaseCategory } from './categories';
import { PRIMARY_BUTTON } from './ui';

type Props = { token: string; onClose: () => void };

const EMAIL_OPTIONS: { key: keyof EmailSettings; icon: string; title: string; detail: string }[] = [
  {
    key: 'caseAssigned',
    icon: '📥',
    title: 'A case is assigned to me',
    detail: 'When a new case comes to you, or another agent hands one over.',
  },
  {
    key: 'customerReply',
    icon: '💬',
    title: 'A customer replies on my case',
    detail: 'At most one email per case every 10 minutes.',
  },
  {
    key: 'urgentUnassigned',
    icon: '🚨',
    title: 'An urgent case has no agent',
    detail: 'Sent to every agent when an urgent case matches nobody’s skills.',
  },
];

const SECTION_TITLE =
  'text-[11px] font-semibold tracking-[0.16em] text-slate-400 uppercase';

// An on/off switch styled like the theme switch.
function Switch({
  on,
  label,
  disabled,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative h-6 w-11 shrink-0 rounded-full border transition disabled:opacity-60 ${
        on
          ? 'border-cyan-400/60 bg-gradient-to-r from-cyan-500 to-blue-600 shadow-[0_0_12px_-3px_rgba(34,211,238,0.9)]'
          : 'border-slate-300 bg-slate-200 dark:border-white/10 dark:bg-white/10'
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-transform ${
          on ? 'translate-x-5' : ''
        }`}
      />
    </button>
  );
}

// The agent's own settings: which cases they handle (skills) and which
// emails they get. Also shows who on the team handles what.
export default function AgentSettings({ token, onClose }: Props) {
  const [data, setData] = useState<Skills | null>(null);
  const [chosen, setChosen] = useState<Set<CaseCategory>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [email, setEmail] = useState<EmailSettings | null>(null);
  const [emailSaving, setEmailSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const fail = (fallback: string) => (err: unknown) => {
      if (!cancelled) setError(err instanceof Error ? err.message : fallback);
    };
    // Loaded separately, so one failing does not hide the other.
    getSkills(token)
      .then((skills) => {
        if (cancelled) return;
        setData(skills);
        setChosen(new Set(skills.mine));
      })
      .catch(fail('Could not load your skills'));
    getEmailSettings(token)
      .then((emailSettings) => {
        if (!cancelled) setEmail(emailSettings);
      })
      .catch(fail('Could not load your email settings'));
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Close with Escape.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function toggle(category: CaseCategory) {
    setSaved(false);
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  async function saveSkills() {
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

  // Email switches save straight away; on failure the switch flips back.
  async function toggleEmail(key: keyof EmailSettings) {
    if (!email) return;
    const previous = email;
    const next = { ...email, [key]: !email[key] };
    setEmail(next);
    setEmailSaving(true);
    setError('');
    try {
      setEmail(await setEmailSettings(token, next));
    } catch (err) {
      setEmail(previous);
      setError(err instanceof Error ? err.message : 'Could not save email settings');
    } finally {
      setEmailSaving(false);
    }
  }

  // Categories no agent handles: those cases stay unassigned.
  const uncovered = data
    ? CATEGORIES.filter((c) => !data.team.some((m) => m.categories.includes(c)))
    : [];
  const skillsChanged =
    data !== null &&
    (chosen.size !== data.mine.length || data.mine.some((c) => !chosen.has(c)));

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-sm sm:items-center sm:px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(e) => e.stopPropagation()}
        className="relative max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl dark:border-white/10 dark:bg-slate-900"
      >
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-cyan-400 via-blue-500 to-indigo-500"
        />
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-slate-200 bg-white/90 px-5 py-4 backdrop-blur sm:px-6 dark:border-white/10 dark:bg-slate-900/90">
          <div>
            <h2
              id="settings-title"
              className="text-lg font-semibold text-slate-900 dark:text-white"
            >
              ⚙️ My settings
            </h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              The cases you handle and the emails you get.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="space-y-6 px-5 py-5 sm:px-6">
          {error && (
            <p className="rounded-xl border border-red-300/60 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-300">
              {error}
            </p>
          )}

          {!data && !email && !error && (
            <div className="space-y-3" aria-label="Loading your settings">
              {[0, 1].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-xl bg-slate-100 dark:bg-white/5" />
              ))}
            </div>
          )}

          {data && (
            <section className="space-y-3">
              <div>
                <h3 className={SECTION_TITLE}>🎯 My skills</h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Tick the kinds of cases you handle. A new case goes to the
                  agent with that skill who has the fewest open cases.
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {CATEGORIES.map((c) => (
                  <label
                    key={c}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-sm transition ${
                      chosen.has(c)
                        ? 'border-cyan-400/70 bg-cyan-50 text-cyan-900 shadow-[0_0_14px_-8px_rgba(34,211,238,0.9)] dark:bg-cyan-500/10 dark:text-cyan-100'
                        : 'border-slate-200 text-slate-700 hover:border-cyan-400/40 dark:border-white/10 dark:text-slate-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={chosen.has(c)}
                      onChange={() => toggle(c)}
                      className="h-4 w-4 accent-cyan-600"
                    />
                    {CATEGORY_LABELS[c]}
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={saveSkills}
                  disabled={saving || !skillsChanged}
                  className={PRIMARY_BUTTON}
                >
                  {saving ? 'Saving...' : 'Save my skills'}
                </button>
                {saved && !skillsChanged && (
                  <span className="text-sm text-emerald-600 dark:text-emerald-400">✓ Saved</span>
                )}
              </div>
            </section>
          )}

          {email && (
            <section className="space-y-3 border-t border-slate-200 pt-5 dark:border-white/10">
              <div>
                <h3 className={SECTION_TITLE}>✉️ Email alerts</h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  Choose which emails you get. Changes save straight away.
                </p>
              </div>
              <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-white/10 dark:border-white/10">
                {EMAIL_OPTIONS.map((o) => (
                  <li key={o.key} className="flex items-center gap-3 px-3 py-3">
                    <span aria-hidden="true" className="text-lg">
                      {o.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
                        {o.title}
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">
                        {o.detail}
                      </span>
                    </span>
                    <Switch
                      on={email[o.key]}
                      label={o.title}
                      disabled={emailSaving}
                      onChange={() => toggleEmail(o.key)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {data && (
            <section className="space-y-3 border-t border-slate-200 pt-5 dark:border-white/10">
              <h3 className={SECTION_TITLE}>👥 Team</h3>
              <ul className="space-y-2 text-sm">
                {data.team.map((m) => (
                  <li
                    key={m.id}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-white/10 dark:bg-white/5"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-medium break-all text-slate-800 dark:text-slate-100">
                        {m.email}
                      </span>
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
                <p className="rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200">
                  Nobody handles{' '}
                  <strong>{uncovered.map((c) => CATEGORY_LABELS[c]).join(', ')}</strong>{' '}
                  yet. Those cases stay unassigned until an agent picks them up.
                </p>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
