import { useId } from "react";

/**
 * Emerald app mark: a faceted shield-gem on a light rounded tile.
 * Shared by the header, sign-in, loading and public pages. The favicon
 * (public/emerald-favicon.svg) and the Cognito logo
 * (scripts/build-cognito-logo.ps1) draw the same geometry.
 */
export function EmeraldMark({ compact = false }: { compact?: boolean }) {
  const id = useId().replace(/:/g, "");
  return (
    <span className={`emerald-mark${compact ? " emerald-mark-compact" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 100 100" width="100%" height="100%">
        <defs>
          <linearGradient id={`${id}-top`} x1="30" y1="20" x2="70" y2="44" gradientUnits="userSpaceOnUse">
            <stop stopColor="#8fe8bf" />
            <stop offset="1" stopColor="#4ccb94" />
          </linearGradient>
          <linearGradient id={`${id}-right`} x1="78" y1="32" x2="52" y2="84" gradientUnits="userSpaceOnUse">
            <stop stopColor="#1f9f6c" />
            <stop offset="1" stopColor="#13865a" />
          </linearGradient>
          <clipPath id={`${id}-shield`}>
            <path d={SHIELD} />
          </clipPath>
        </defs>
        <rect x="1.5" y="1.5" width="97" height="97" rx="24" fill="#f3fbf7" stroke="#cfe9dc" strokeWidth="1.5" />
        <g clipPath={`url(#${id}-shield)`}>
          <path d="M21.6 31.3 50 46.1V90H10V31.3Z" fill="#3dbd8a" />
          <path d="M50 46.1 10 82.2V95h40Z" fill="#1fab75" />
          <path d="M50 46.1 78.4 31.3V95H50Z" fill={`url(#${id}-right)`} />
          <path d="M50 15.5 78.4 31.3 50 46.1 21.6 31.3Z" fill={`url(#${id}-top)`} />
        </g>
        <path d={SHIELD} fill="none" stroke="#0f7a50" strokeOpacity=".18" strokeWidth=".8" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

const SHIELD =
  "M50 15.5 78.4 31.3C77.5 47 76.5 56 74 62 70 71 60 78.5 50 84.4 40 78.5 30 71 26 62 23.5 56 22.5 47 21.6 31.3Z";
