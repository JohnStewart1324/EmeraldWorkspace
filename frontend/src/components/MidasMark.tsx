import { Crown } from "lucide-react";

/** Code-native crest shared by the sign-in page and portfolio header. */
export function MidasMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`midas-crest${compact ? " midas-crest-compact" : ""}`} aria-hidden="true">
      <svg className="midas-laurel" viewBox="0 0 100 100" fill="none">
        <circle cx="50" cy="50" r="46" stroke="currentColor" strokeOpacity=".35" />
        <circle cx="50" cy="50" r="40" stroke="currentColor" strokeOpacity=".15" />
        <path d="M43 79C19 70 19 43 32 29M57 79C81 70 81 43 68 29" stroke="currentColor" strokeWidth="1.5" />
        <path d="M30 39l-9-2 3 10 6-8Zm-3 15-9-1 6 9 3-8Zm6 15-10 1 9 6 1-7ZM70 39l9-2-3 10-6-8Zm3 15 9-1-6 9-3-8Zm-6 15 10 1-9 6-1-7Z" fill="currentColor" />
        <path d="m50 11 2 4-2 4-2-4Z" fill="currentColor" />
      </svg>
      <Crown className="midas-crown" strokeWidth={1.35} />
    </span>
  );
}
