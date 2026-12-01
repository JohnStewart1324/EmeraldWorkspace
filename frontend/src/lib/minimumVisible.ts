import { useEffect, useRef, useState } from "react";

/**
 * Keeps a transient status visible for at least `minMs` once it appears, so a
 * quick background task does not flash a message for a split second. It only
 * delays hiding the indicator; it never delays the work or the data itself.
 */
export function createMinimumVisibility(
  minMs: number,
  onChange: (visible: boolean) => void,
  now: () => number = Date.now
) {
  let visible = false;
  let shownAt = 0;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  };

  return {
    /** Report whether the underlying task is active. */
    set(active: boolean) {
      if (active) {
        clearTimer();
        if (!visible) {
          visible = true;
          shownAt = now();
          onChange(true);
        }
        return;
      }
      if (!visible || hideTimer !== null) return;
      const remaining = minMs - (now() - shownAt);
      if (remaining <= 0) {
        visible = false;
        onChange(false);
        return;
      }
      hideTimer = setTimeout(() => {
        hideTimer = null;
        visible = false;
        onChange(false);
      }, remaining);
    },
    dispose: clearTimer
  };
}

/**
 * React wrapper: returns the message to display (held for at least `minMs`)
 * and whether it is currently shown. The last message is kept after hiding so
 * the indicator can fade out without its text disappearing first.
 */
export function useMinimumVisibleMessage(message: string | null, minMs = 1000) {
  const [visible, setVisible] = useState(false);
  const [shownMessage, setShownMessage] = useState<string | null>(message);
  const controller = useRef<ReturnType<typeof createMinimumVisibility> | null>(null);
  if (controller.current === null) controller.current = createMinimumVisibility(minMs, setVisible);

  useEffect(() => () => controller.current?.dispose(), []);

  useEffect(() => {
    if (message) setShownMessage(message);
    controller.current?.set(Boolean(message));
  }, [message]);

  return { visible, message: shownMessage };
}
