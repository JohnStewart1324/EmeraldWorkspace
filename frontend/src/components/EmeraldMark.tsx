import { Gem } from "lucide-react";

/** Crystal-inspired mark shared by the sign-in page and portfolio header. */
export function EmeraldMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`emerald-mark${compact ? " emerald-mark-compact" : ""}`} aria-hidden="true">
      <svg className="emerald-facet-ring" viewBox="0 0 100 100" fill="none">
        <circle cx="50" cy="50" r="46" stroke="currentColor" strokeOpacity=".34" />
        <circle cx="50" cy="50" r="39" stroke="currentColor" strokeOpacity=".14" />
        <path d="m50 9 27 18-8 37-19 27-19-27-8-37L50 9Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="m23 27 27 7 27-7M31 64l19-30 19 30M50 34v57" stroke="currentColor" strokeOpacity=".7" strokeWidth="1" />
        <path d="m50 9 27 18-27 7-27-7L50 9Z" fill="currentColor" fillOpacity=".16" />
      </svg>
      <Gem className="emerald-gem" strokeWidth={1.25} />
    </span>
  );
}
