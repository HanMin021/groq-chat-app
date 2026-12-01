import { useTheme } from './useTheme';

function SunIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" fill="currentColor" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
    </svg>
  );
}

// A sliding light/dark switch: a sun on the left, a moon on the right, and a
// knob that slides between them showing the current theme.
export default function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const dark = theme === 'dark';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={toggleTheme}
      className="relative inline-flex h-8 w-[3.75rem] shrink-0 items-center rounded-full border border-slate-200 bg-gradient-to-r from-sky-100 to-amber-50 p-0.5 shadow-inner transition-colors duration-300 hover:border-cyan-400/60 focus-visible:ring-2 focus-visible:ring-cyan-400/50 focus-visible:outline-none dark:border-white/10 dark:from-slate-800 dark:to-indigo-950"
    >
      {/* Faint icons on the track */}
      <SunIcon className="absolute left-2 h-3.5 w-3.5 text-amber-400/70" />
      <MoonIcon className="absolute right-2 h-3.5 w-3.5 text-indigo-300/70" />

      {/* The knob */}
      <span
        className={`relative z-10 flex h-6 w-6 items-center justify-center rounded-full shadow-md transition-all duration-300 ease-out motion-reduce:transition-none ${
          dark
            ? 'translate-x-[30px] bg-slate-950 text-indigo-200 shadow-[0_0_12px_rgba(129,140,248,0.7)]'
            : 'translate-x-0 bg-white text-amber-500 shadow-[0_0_12px_rgba(251,191,36,0.7)]'
        }`}
      >
        {dark ? (
          <MoonIcon className="h-3.5 w-3.5" />
        ) : (
          <SunIcon className="h-4 w-4" />
        )}
      </span>
    </button>
  );
}
