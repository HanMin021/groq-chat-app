import { useEffect, useState, type FormEvent } from 'react';
import { checkResetLink, forgotPassword, resetPassword } from './api';

// "Forgot password?" (ask for an email with a link) and "Choose a new
// password" (opened from that link). Shown inside the login card.

const inputClass =
  'w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-slate-100 placeholder:text-slate-500 outline-none transition focus:border-cyan-400/60 focus:bg-white/[0.07] focus:shadow-[0_0_0_4px_rgba(34,211,238,0.12),0_0_24px_-6px_rgba(34,211,238,0.6)]';

const buttonClass =
  'auth-shine flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 via-violet-500 to-fuchsia-500 px-4 py-3 font-semibold text-white shadow-[0_8px_30px_-8px_rgba(139,92,246,0.8)] transition hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60';

const linkClass = 'font-medium text-cyan-300 transition hover:text-cyan-200 hover:underline';

function ErrorBox({ text }: { text: string }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200"
    >
      <span aria-hidden="true">⚠</span>
      <span>{text}</span>
    </div>
  );
}

export function ForgotPassword({
  initialEmail,
  onBack,
}: {
  initialEmail: string;
  onBack: () => void;
}) {
  const [email, setEmail] = useState(initialEmail);
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      setSent((await forgotPassword(email)).message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <div className="space-y-5 rounded-3xl bg-slate-950/85 p-7 backdrop-blur-xl sm:p-8">
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-100" role="status">
          ✉️ {sent}
        </div>
        <p className="text-sm text-slate-400">
          The link works once, for 30 minutes. Nothing came? Wait two minutes, then ask again.
        </p>
        <p className="text-center text-sm">
          <button type="button" onClick={onBack} className={linkClass}>
            ← Back to log in
          </button>
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-5 rounded-3xl bg-slate-950/85 p-7 backdrop-blur-xl sm:p-8"
    >
      <p className="text-sm text-slate-300">
        Enter the email you log in with. We will send you a link to choose a new password.
      </p>
      <label className="block space-y-1.5">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Email</span>
        <input
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
          className={inputClass}
        />
      </label>
      {error && <ErrorBox text={error} />}
      <button type="submit" disabled={loading} className={buttonClass}>
        {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
        {loading ? 'Please wait...' : 'Email me a link'}
      </button>
      <p className="text-center text-sm">
        <button type="button" onClick={onBack} className={linkClass}>
          ← Back to log in
        </button>
      </p>
    </form>
  );
}

export function ResetPassword({
  secret,
  onDone,
  onAskAgain,
}: {
  secret: string;
  // Called with a login token: the person is logged in straight away.
  onDone: (token: string) => void;
  onAskAgain: () => void;
}) {
  const [valid, setValid] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    checkResetLink(secret)
      .then((r) => {
        if (!cancelled) setValid(r.valid);
      })
      .catch(() => {
        if (!cancelled) setValid(false);
      });
    return () => {
      cancelled = true;
    };
  }, [secret]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (password !== again) {
      setError('The two passwords are not the same.');
      return;
    }
    setLoading(true);
    try {
      onDone((await resetPassword(secret, password)).token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setLoading(false);
    }
  }

  const card = 'space-y-5 rounded-3xl bg-slate-950/85 p-7 backdrop-blur-xl sm:p-8';

  if (valid === null) {
    return (
      <div className={`${card} flex justify-center`}>
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-violet-300 border-t-violet-600" />
      </div>
    );
  }
  if (!valid) {
    return (
      <div className={card}>
        <ErrorBox text="This link has expired or was already used. Links work once, for 30 minutes." />
        <button type="button" onClick={onAskAgain} className={buttonClass}>
          Ask for a new link
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className={card}>
      <label className="block space-y-1.5">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">New password</span>
        <input
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          placeholder="At least 8 characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          maxLength={72}
          required
          autoFocus
          className={inputClass}
        />
      </label>
      <label className="block space-y-1.5">
        <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Type it again</span>
        <input
          type={show ? 'text' : 'password'}
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          minLength={8}
          maxLength={72}
          required
          className={inputClass}
        />
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-400">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
        Show passwords
      </label>
      {password.length > 0 && password.length < 8 && (
        <p className="text-xs text-slate-400">
          {8 - password.length} more character{8 - password.length === 1 ? '' : 's'} needed
        </p>
      )}
      {error && <ErrorBox text={error} />}
      <button type="submit" disabled={loading} className={buttonClass}>
        {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
        {loading ? 'Please wait...' : 'Save new password and log in'}
      </button>
    </form>
  );
}
