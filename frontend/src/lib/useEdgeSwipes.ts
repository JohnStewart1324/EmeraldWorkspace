import { useEffect, useRef } from "react";

/** A swipe must start this close to the left edge to open something. */
const EDGE = 24;
/** Movement (px) before deciding whether a touch is a horizontal swipe or a scroll. */
const DIRECTION_LOCK = 8;
const SETTLE_MS = 240;
const SETTLE = `transform ${SETTLE_MS}ms cubic-bezier(.2, .8, .2, 1)`;

type Options = {
  enabled: boolean;
  /** Phones and tablets (the accounts drawer). */
  query?: string;
  navOpen: boolean;
  setNavOpen: (open: boolean) => void;
  /** True while a settings category is shown (swipe right goes back to the list). */
  settingsCanGoBack: boolean;
  onSettingsBack: () => void;
  /** True while the settings list is shown (swipe right closes settings). */
  settingsCanClose: boolean;
  onSettingsClose: () => void;
};

type Drag = {
  mode: "open" | "close" | "settings" | "settingsClose";
  startX: number;
  startY: number;
  locked: boolean;
  width: number;
  progress: number;
  lastX: number;
  lastT: number;
  velocity: number;
  elements: HTMLElement[];
};

/**
 * Phone gestures that follow the finger: drag the accounts panel open from the
 * left edge (and closed again), and drag a settings category away from the left
 * edge to go back to the settings list. On release each settles open or closed
 * from how far and how fast it moved.
 */
export function useEdgeSwipes({
  enabled,
  query = "(max-width: 1024px)",
  navOpen,
  setNavOpen,
  settingsCanGoBack,
  onSettingsBack,
  settingsCanClose,
  onSettingsClose
}: Options) {
  // Latest values without re-binding listeners mid-gesture.
  const state = useRef({ navOpen, setNavOpen, settingsCanGoBack, onSettingsBack, settingsCanClose, onSettingsClose });
  state.current = { navOpen, setNavOpen, settingsCanGoBack, onSettingsBack, settingsCanClose, onSettingsClose };

  useEffect(() => {
    if (!enabled) return;
    const phone = window.matchMedia(query);
    // Settings are full-screen pages only on phones; on tablets they are a centred window.
    const fullScreenSettings = window.matchMedia("(max-width: 720px)");
    let drag: Drag | null = null;

    const sidebar = () => document.querySelector<HTMLElement>(".app-account-sidebar");
    const settingsWindow = () => document.querySelector<HTMLElement>(".account-settings-window.show-section");

    function begin(current: Drag) {
      if (current.mode === "settingsClose") {
        // The whole settings screen (and its dimmed backdrop) slides off to the right.
        const backdrop = document.querySelector<HTMLElement>(".account-settings-window.show-menu")?.parentElement;
        if (!backdrop) return false;
        backdrop.classList.add("is-swiping-away");
        current.width = backdrop.clientWidth || window.innerWidth;
        current.elements = [backdrop];
        backdrop.style.transition = "none";
        return true;
      }
      if (current.mode === "settings") {
        const win = settingsWindow();
        const menu = win?.querySelector<HTMLElement>(".account-settings-sidebar");
        const content = win?.querySelector<HTMLElement>(".account-settings-content");
        if (!win || !menu || !content) return false;
        win.classList.add("is-swiping-back");
        current.width = win.clientWidth || window.innerWidth;
        current.elements = [content, menu];
      } else {
        const panel = sidebar();
        if (!panel) return false;
        panel.classList.add("is-dragging");
        current.width = panel.offsetWidth || window.innerWidth * 0.86;
        current.elements = [panel];
      }
      for (const element of current.elements) element.style.transition = "none";
      return true;
    }

    function render(current: Drag) {
      const p = current.progress;
      if (current.mode === "settingsClose") {
        current.elements[0].style.transform = `translateX(${p * 100}%)`;
        return;
      }
      if (current.mode === "settings") {
        const [content, menu] = current.elements;
        content.style.transform = `translateX(${p * 100}%)`;
        menu.style.transform = `translateX(${(p - 1) * 30}%)`;
      } else {
        // progress is how open the panel is: 0 closed, 1 open. Its edge stays
        // under the finger; fully closed matches the stylesheet's -105%.
        current.elements[0].style.transform = p <= 0 ? "translateX(-105%)" : `translateX(${(p - 1) * current.width}px)`;
      }
    }

    function finish(current: Drag) {
      const fast = Math.abs(current.velocity) > 0.45; // px per ms
      let complete: boolean;
      if (current.mode === "settings" || current.mode === "settingsClose") {
        complete = fast ? current.velocity > 0 : current.progress > 0.35;
      } else if (current.mode === "open") {
        complete = fast ? current.velocity > 0 : current.progress > 0.4;
      } else {
        // Closing: done when the panel is pushed far enough shut.
        complete = fast ? current.velocity < 0 : current.progress < 0.6;
      }
      const target = current.mode === "close" ? (complete ? 0 : 1) : complete ? 1 : 0;
      for (const element of current.elements) element.style.transition = SETTLE;
      current.progress = target;
      render(current);

      const elements = current.elements;
      const mode = current.mode;
      const clear = () => {
        for (const element of elements) {
          element.style.transition = "";
          element.style.transform = "";
        }
        if (mode === "settings") {
          document.querySelector(".account-settings-window")?.classList.remove("is-swiping-back");
        } else if (mode === "settingsClose") {
          elements[0].classList.remove("is-swiping-away");
        } else {
          elements[0].classList.remove("is-dragging");
        }
      };
      if (mode === "settingsClose") {
        window.setTimeout(() => {
          // Closing removes the settings screen; otherwise put it back in place.
          if (complete) state.current.onSettingsClose();
          else clear();
        }, SETTLE_MS);
        return;
      }
      if (mode !== "settings") {
        // The panel's open class now matches where it settles; inline styles
        // finish the animation and are then removed.
        if (complete) state.current.setNavOpen(mode === "open");
        window.setTimeout(clear, SETTLE_MS);
        return;
      }
      window.setTimeout(() => {
        if (!complete) {
          clear();
          return;
        }
        // Show the settings list first, then drop the drag styles once React has
        // rendered it, so the category never flashes back into view.
        // (A timer, not requestAnimationFrame, which pauses in background tabs
        // and would leave the category pushed off-screen next time.)
        state.current.onSettingsBack();
        window.setTimeout(clear, 60);
      }, SETTLE_MS);
    }

    const onStart = (event: TouchEvent) => {
      drag = null;
      if (!phone.matches || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const modalOpen = Boolean(document.querySelector('[aria-modal="true"]'));
      let mode: Drag["mode"] | null = null;
      if (modalOpen) {
        if (touch.clientX <= EDGE && fullScreenSettings.matches) {
          if (state.current.settingsCanGoBack) mode = "settings";
          else if (state.current.settingsCanClose) mode = "settingsClose";
        }
      } else if (state.current.navOpen) {
        mode = "close";
      } else if (touch.clientX <= EDGE) {
        mode = "open";
      }
      if (!mode) return;
      drag = {
        mode,
        startX: touch.clientX,
        startY: touch.clientY,
        locked: false,
        width: 1,
        progress: mode === "close" ? 1 : 0,
        lastX: touch.clientX,
        lastT: event.timeStamp,
        velocity: 0,
        elements: []
      };
    };

    const onMove = (event: TouchEvent) => {
      if (!drag) return;
      const touch = event.touches[0];
      const dx = touch.clientX - drag.startX;
      const dy = touch.clientY - drag.startY;
      if (!drag.locked) {
        if (Math.abs(dx) < DIRECTION_LOCK && Math.abs(dy) < DIRECTION_LOCK) return;
        if (Math.abs(dy) > Math.abs(dx)) {
          drag = null; // A scroll, not a swipe.
          return;
        }
        if (!begin(drag)) {
          drag = null;
          return;
        }
        drag.locked = true;
      }
      event.preventDefault(); // Keep the page still while the panel follows the finger.
      const elapsed = Math.max(1, event.timeStamp - drag.lastT);
      drag.velocity = drag.velocity * 0.4 + ((touch.clientX - drag.lastX) / elapsed) * 0.6;
      drag.lastX = touch.clientX;
      drag.lastT = event.timeStamp;
      const moved = Math.max(-1, Math.min(1, dx / drag.width));
      drag.progress = drag.mode === "close" ? Math.max(0, Math.min(1, 1 + moved)) : Math.max(0, Math.min(1, moved));
      render(drag);
    };

    const onEnd = () => {
      const current = drag;
      drag = null;
      if (current?.locked) finish(current);
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd, { passive: true });
    window.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [enabled, query]);
}
