import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { login, register } from './api';
import { ForgotPassword, ResetPassword } from './PasswordHelp';

type Props = {
  onAuthenticated: (token: string) => void;
  // The secret from a password reset link (…/?reset=…), if the page was
  // opened from one.
  resetSecret?: string | null;
  // Leaves the reset page (back to the normal login).
  onLeaveReset?: () => void;
};

type Mode = 'login' | 'register' | 'forgot' | 'reset';

const TITLES: Record<Mode, [string, string]> = {
  login: ['Welcome back', 'Log in to continue with your AI support assistant.'],
  register: ['Create your account', 'Sign up to get instant answers and open support cases.'],
  forgot: ['Forgot your password?', 'No problem: we will email you a link to choose a new one.'],
  reset: ['Choose a new password', 'Then you are logged in straight away.'],
};

export default function AuthForm({ onAuthenticated, resetSecret, onLeaveReset }: Props) {
  const [mode, setMode] = useState<Mode>(resetSecret ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const isLogin = mode === 'login';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const action = isLogin ? login : register;
      const { token } = await action(email, password);
      onAuthenticated(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  }

  function switchMode(next: Mode) {
    if (mode === 'reset') onLeaveReset?.();
    setMode(next);
    setError('');
  }

  function checkCapsLock(e: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(e.getModifierState('CapsLock'));
  }

  // While signing up, show how close the password is to the 8-character minimum.
  const strength = Math.min(password.length / 12, 1);
  const strengthColour =
    password.length < 8
      ? 'bg-rose-500'
      : password.length < 12
        ? 'bg-amber-400'
        : 'bg-emerald-400';

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#05060f] px-4 py-10 text-slate-100">
      {/* Background: glowing grid and floating colour blobs */}
      <div className="auth-grid pointer-events-none absolute inset-0" />
      <div
        className="auth-orb h-96 w-96 bg-cyan-500/40"
        style={{ top: '-6rem', left: '-6rem' }}
      />
      <div
        className="auth-orb h-[28rem] w-[28rem] bg-fuchsia-600/30"
        style={{ bottom: '-8rem', right: '-8rem', animationDelay: '-6s' }}
      />
      <div
        className="auth-orb h-72 w-72 bg-violet-600/30"
        style={{ top: '40%', left: '60%', animationDelay: '-12s' }}
      />

      <div className="auth-enter relative w-full max-w-md">
        {/* Logo and name */}
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="relative mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-400 via-violet-500 to-fuchsia-500 shadow-[0_0_40px_-5px_rgba(139,92,246,0.8)]">
            <svg
              viewBox="0 0 24 24"
              className="h-7 w-7 text-white"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z" />
              <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
            </svg>
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.35em] text-cyan-300/80">
            Avaya Support
          </p>
          <h1 className="mt-2 bg-gradient-to-r from-white via-cyan-100 to-violet-200 bg-clip-text text-3xl font-bold tracking-tight text-transparent">
            {TITLES[mode][0]}
          </h1>
          <p className="mt-2 text-sm text-slate-400">{TITLES[mode][1]}</p>
        </div>

        {/* Card with a rotating glowing border */}
        <div className="auth-card-border rounded-3xl p-px shadow-[0_0_80px_-20px_rgba(34,211,238,0.5)]">
          {mode === 'forgot' ? (
            <ForgotPassword initialEmail={email} onBack={() => switchMode('login')} />
          ) : mode === 'reset' && resetSecret ? (
            <ResetPassword
              secret={resetSecret}
              onDone={onAuthenticated}
              onAskAgain={() => switchMode('forgot')}
            />
          ) : (
          <form
            onSubmit={handleSubmit}
            className="space-y-5 rounded-3xl bg-slate-950/85 p-7 backdrop-blur-xl sm:p-8"
          >
            {/* Log in / Sign up switch */}
            <div
              role="tablist"
              className="relative grid grid-cols-2 rounded-xl border border-white/10 bg-white/5 p-1 text-sm font-medium"
            >
              <span
                aria-hidden="true"
                className={`absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-gradient-to-r from-cyan-500/30 to-violet-500/30 ring-1 ring-cyan-300/40 transition-transform duration-300 ${
                  isLogin ? 'translate-x-0' : 'translate-x-full'
                }`}
              />
              <button
                type="button"
                role="tab"
                aria-selected={isLogin}
                onClick={() => switchMode('login')}
                className={`relative z-10 rounded-lg py-2 transition ${
                  isLogin ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Log in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!isLogin}
                onClick={() => switchMode('register')}
                className={`relative z-10 rounded-lg py-2 transition ${
                  !isLogin ? 'text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Sign up
              </button>
            </div>

            {/* Email */}
            <label className="block space-y-1.5">
              <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
                Email
              </span>
              <div className="group relative">
                <svg
                  viewBox="0 0 24 24"
                  className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-slate-500 transition group-focus-within:text-cyan-300"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  aria-hidden="true"
                >
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="M3 7l9 6 9-6" />
                </svg>
                <input
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full rounded-xl border border-white/10 bg-white/5 py-3 pr-4 pl-11 text-slate-100 placeholder:text-slate-500 outline-none transition focus:border-cyan-400/60 focus:bg-white/[0.07] focus:shadow-[0_0_0_4px_rgba(34,211,238,0.12),0_0_24px_-6px_rgba(34,211,238,0.6)]"
                />
              </div>
            </label>

            {/* Password */}
            <label className="block space-y-1.5">
              <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
                Password
              </span>
              <div className="group relative">
                <svg
                  viewBox="0 0 24 24"
                  className="pointer-events-none absolute top-1/2 left-3.5 h-5 w-5 -translate-y-1/2 text-slate-500 transition group-focus-within:text-violet-300"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  aria-hidden="true"
                >
                  <rect x="4" y="10" width="16" height="11" rx="2" />
                  <path d="M8 10V7a4 4 0 018 0v3" />
                </svg>
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={isLogin ? 'current-password' : 'new-password'}
                  placeholder={isLogin ? 'Your password' : 'At least 8 characters'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyUp={checkCapsLock}
                  onKeyDown={checkCapsLock}
                  minLength={8}
                  maxLength={isLogin ? undefined : 72}
                  required
                  className="w-full rounded-xl border border-white/10 bg-white/5 py-3 pr-16 pl-11 text-slate-100 placeholder:text-slate-500 outline-none transition focus:border-violet-400/60 focus:bg-white/[0.07] focus:shadow-[0_0_0_4px_rgba(139,92,246,0.15),0_0_24px_-6px_rgba(139,92,246,0.7)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-400 transition hover:bg-white/10 hover:text-white"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>

              {capsLock && (
                <p className="text-xs text-amber-300">Caps Lock is on.</p>
              )}

              {isLogin && (
                <p className="text-right">
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-xs font-medium text-cyan-300 transition hover:text-cyan-200 hover:underline"
                  >
                    Forgot password?
                  </button>
                </p>
              )}

              {!isLogin && password.length > 0 && (
                <div className="space-y-1 pt-1">
                  <div className="h-1 overflow-hidden rounded-full bg-white/10">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${strengthColour}`}
                      style={{ width: `${strength * 100}%` }}
                    />
                  </div>
                  <p className="text-xs text-slate-400">
                    {password.length < 8
                      ? `${8 - password.length} more character${8 - password.length === 1 ? '' : 's'} needed`
                      : password.length < 12
                        ? 'Good. A longer password is even safer.'
                        : 'Strong password.'}
                  </p>
                </div>
              )}
            </label>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200"
              >
                <span aria-hidden="true">⚠</span>
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="auth-shine flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 via-violet-500 to-fuchsia-500 px-4 py-3 font-semibold text-white shadow-[0_8px_30px_-8px_rgba(139,92,246,0.8)] transition hover:shadow-[0_8px_40px_-6px_rgba(217,70,239,0.9)] hover:brightness-110 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading && (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              )}
              {loading ? 'Please wait...' : isLogin ? 'Log in' : 'Create account'}
              {!loading && <span aria-hidden="true">→</span>}
            </button>

            <p className="text-center text-sm text-slate-400">
              {isLogin ? 'New here? ' : 'Already have an account? '}
              <button
                type="button"
                onClick={() => switchMode(isLogin ? 'register' : 'login')}
                className="font-medium text-cyan-300 transition hover:text-cyan-200 hover:underline"
              >
                {isLogin ? 'Create an account' : 'Log in'}
              </button>
            </p>
          </form>
          )}
        </div>

        {/* What the assistant offers */}
        <div className="mt-6 flex flex-wrap justify-center gap-2 text-xs text-slate-400">
          {['AI answers', 'English · Melayu · 中文 · 粵語', 'Voice input', 'Human agents'].map(
            (label) => (
              <span
                key={label}
                className="rounded-full border border-white/10 bg-white/5 px-3 py-1 backdrop-blur"
              >
                {label}
              </span>
            )
          )}
        </div>
      </div>
    </div>
  );
}
