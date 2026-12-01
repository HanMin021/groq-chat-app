import { useId } from 'react';

// The agent console's logo: a support headset on a blue badge.
export default function ConsoleLogo({ className = 'h-9 w-9' }: { className?: string }) {
  // Each copy of the logo needs its own gradient id.
  const id = useId();
  const bg = `${id}-bg`;
  const shine = `${id}-shine`;
  return (
    <svg viewBox="0 0 40 40" className={className} role="img" aria-label="Support console logo">
      <defs>
        <linearGradient id={bg} x1="4" y1="2" x2="36" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#22d3ee" />
          <stop offset="0.55" stopColor="#3b82f6" />
          <stop offset="1" stopColor="#4f46e5" />
        </linearGradient>
        <linearGradient id={shine} x1="20" y1="0" x2="20" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.35" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="11" fill={`url(#${bg})`} />
      <rect x="1" y="1" width="38" height="20" rx="10" fill={`url(#${shine})`} />
      {/* Headband */}
      <path
        d="M10.5 22v-2.5a9.5 9.5 0 0 1 19 0V22"
        fill="none"
        stroke="#fff"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      {/* Ear cups */}
      <rect x="8" y="20" width="6" height="9" rx="2.5" fill="#fff" />
      <rect x="26" y="20" width="6" height="9" rx="2.5" fill="#fff" />
      {/* Microphone */}
      <path
        d="M29 28.5c0 2.6-2.4 4.3-6.2 4.3H21"
        fill="none"
        stroke="#fff"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <rect x="17" y="31" width="5" height="3.6" rx="1.8" fill="#fff" />
    </svg>
  );
}
