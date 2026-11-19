import { useEffect, useState } from "react";

const PHONE_QUERY = "(max-width: 640px)";

/** True on phone-width screens; charts use it for narrow axes and smaller text. */
export function useCompactLayout(): boolean {
  const [compact, setCompact] = useState(() => typeof window !== "undefined" && window.matchMedia?.(PHONE_QUERY).matches === true);
  useEffect(() => {
    const query = window.matchMedia?.(PHONE_QUERY);
    if (!query) return;
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return compact;
}

/** Recharts axis settings: on phones the value axis hugs the left edge. */
export function chartAxisProps(compact: boolean) {
  return {
    yWidth: compact ? 40 : 84,
    fontSize: compact ? 11 : 12,
    margin: compact ? { left: -6, right: 6, top: 8, bottom: 0 } : { left: 0, right: 8, top: 8, bottom: 0 },
    xTickGap: compact ? 18 : 8,
    compact
  };
}
