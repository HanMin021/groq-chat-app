import { useSyncExternalStore } from 'react';

type Theme = 'light' | 'dark';

// One theme for the whole app. Several screens show a theme switch (and the
// chat stays mounted in the background), so the theme lives here, outside
// any component, and every switch reads the same value.

function getInitialTheme(): Theme {
  const saved = localStorage.getItem('theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

let current: Theme = getInitialTheme();
const listeners = new Set<() => void>();

function apply() {
  document.documentElement.classList.toggle('dark', current === 'dark');
  localStorage.setItem('theme', current);
}
apply();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function toggleTheme() {
  current = current === 'dark' ? 'light' : 'dark';
  apply();
  listeners.forEach((listener) => listener());
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current);
  return { theme, toggleTheme };
}
