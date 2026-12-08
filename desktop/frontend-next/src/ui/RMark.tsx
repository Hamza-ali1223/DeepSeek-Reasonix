import { useId } from "react";
import type { OrbitalState } from "./orbitalLive";

export function RMark({ className = "rmark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" aria-hidden="true">
      <path pathLength={100} d="M4.7 2.9V13.1" />
      <path pathLength={100} d="M4.7 2.9h4.2a2.9 2.9 0 0 1 0 5.8H4.7" />
      <path pathLength={100} d="M9 8.7l3.3 4.4" />
    </svg>
  );
}

// Theme-adaptive orbital lens mark; stops read CSS custom properties from
// tokens.css so the badge follows every scheme and Theme Pack without per-theme CSS.
export function OrbitalMark({ className = "orbital-mark", state = "idle" }: { className?: string; state?: OrbitalState }) {
  const uid = "orb-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg className={className} data-state={state !== "idle" ? state : undefined} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={`${uid}-bg`} x1="8" y1="4" x2="56" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--orb-tile-top, #1B2D4B)" />
          <stop offset="52%" stopColor="var(--orb-tile-mid, #101B2F)" />
          <stop offset="100%" stopColor="var(--orb-tile-bot, #090F1B)" />
        </linearGradient>
        <linearGradient id={`${uid}-rim`} x1="4" y1="2" x2="58" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--orb-rim-top, #E2EFFF)" stopOpacity="0.64" />
          <stop offset="45%" stopColor="var(--orb-rim-top, #E2EFFF)" stopOpacity="0.1" />
          <stop offset="100%" stopColor="var(--orb-rim-bot, #60A5FA)" stopOpacity="0.52" />
        </linearGradient>
        <radialGradient id={`${uid}-glow`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--orb-acc-hi, #7DD3FC)" stopOpacity="0.72" />
          <stop offset="52%" stopColor="var(--orb-bounce, #3B82F6)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--orb-bounce, #3B82F6)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="15" fill={`url(#${uid}-bg)`} />
      <rect className="orb-rim" x="2.65" y="2.65" width="58.7" height="58.7" rx="14.35" fill="none" stroke={`url(#${uid}-rim)`} strokeWidth="1.3" />
      <circle cx="32" cy="32" r="22.5" fill="none" stroke="#ffffff" strokeOpacity="0.06" strokeWidth="0.8" />
      <g className="orb-orbit-a">
        <g transform="rotate(-34 32 32)">
          <path d="M11.5 32 A20.5 8.2 0 0 1 52.5 32" fill="none" stroke="var(--orb-metal-lo, #9AC0FA)" strokeOpacity="0.52" strokeWidth="2.6" strokeLinecap="round" />
        </g>
      </g>
      <g className="orb-orbit-b">
        <g transform="rotate(34 32 32)">
          <path d="M11.5 32 A20.5 8.2 0 0 1 52.5 32" fill="none" stroke="var(--orb-acc-hi, #7DD3FC)" strokeOpacity="0.5" strokeWidth="2.6" strokeLinecap="round" />
        </g>
      </g>
      <g className="orb-core">
        <circle cx="32" cy="32" r="17" fill={`url(#${uid}-glow)`} opacity="0.88" />
        <polygon points="32,19 35.6,28.4 32,32 28.4,28.4" fill="var(--orb-metal-hi, #FFFFFF)" />
        <polygon points="45,32 35.6,28.4 32,32 35.6,35.6" fill="var(--orb-acc-hi, #7DD3FC)" />
        <polygon points="32,45 35.6,35.6 32,32 28.4,35.6" fill="var(--orb-acc-mid, #60A5FA)" />
        <polygon points="19,32 28.4,28.4 32,32 28.4,35.6" fill="var(--orb-metal-mid, #D8E8FF)" />
      </g>
      <g className="orb-orbit-b">
        <g transform="rotate(34 32 32)">
          <path d="M52.5 32 A20.5 8.2 0 0 1 11.5 32" fill="none" stroke="var(--orb-metal-mid, #D8E8FF)" strokeWidth="3.3" strokeLinecap="round" />
          <path d="M48.6 34.5 A19.4 7.3 0 0 1 15.8 34.7" fill="none" stroke="#ffffff" strokeOpacity="0.58" strokeWidth="0.95" strokeLinecap="round" />
        </g>
      </g>
      <g className="orb-orbit-a">
        <g transform="rotate(-34 32 32)">
          <path d="M52.5 32 A20.5 8.2 0 0 1 11.5 32" fill="none" stroke="var(--orb-acc-hi, #7DD3FC)" strokeWidth="3.6" strokeLinecap="round" />
          <path d="M48.8 34.6 A19.4 7.3 0 0 1 16.0 34.8" fill="none" stroke="#ffffff" strokeOpacity="0.78" strokeWidth="1" strokeLinecap="round" />
        </g>
        <circle cx="46.2" cy="22.4" r="2.3" fill="#ffffff" />
      </g>
    </svg>
  );
}
