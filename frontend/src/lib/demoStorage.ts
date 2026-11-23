import { isDemoMode } from "./demoMode";

/**
 * In the public demo, browser storage lives in memory only.
 *
 * - Reloading the page restarts the demo from the original sample data.
 * - Demo edits (budget, FIRE inputs, theme, selections) never reach the real
 *   localStorage, so they cannot overwrite the budget of someone signed in on
 *   the same browser, and the demo cannot read their sign-in tokens.
 * Demo requests never reach the server either (see demoApi.ts), so nothing a
 * visitor changes is visible to anyone else.
 *
 * Imported first in main.tsx so it runs before any module touches storage.
 */
class MemoryStorage implements Storage {
  private items = new Map<string, string>();
  get length() { return this.items.size; }
  clear() { this.items.clear(); }
  getItem(key: string) { return this.items.has(key) ? this.items.get(key)! : null; }
  key(index: number) { return [...this.items.keys()][index] ?? null; }
  removeItem(key: string) { this.items.delete(key); }
  setItem(key: string, value: string) { this.items.set(String(key), String(value)); }
}

export function installDemoStorage(target: Window = window): boolean {
  let replaced = true;
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      Object.defineProperty(target, name, { configurable: true, enumerable: true, value: new MemoryStorage() });
      if (!(target[name] instanceof MemoryStorage)) replaced = false;
    } catch {
      replaced = false;
    }
  }
  return replaced;
}

if (typeof window !== "undefined" && isDemoMode() && !installDemoStorage()) {
  // Storage could not be isolated: refuse to run the demo rather than risk
  // writing over a real user's saved settings.
  window.location.replace("/");
}
