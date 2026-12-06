import { vi } from "vitest";

/** A minimal window (address, history, storage) for tests that run without a browser. */
export function stubWindow(href = "https://www.emeraldworkspace.com/", referrer = "") {
  const storage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, String(value)); },
      removeItem: (key: string) => { values.delete(key); },
      clear: () => values.clear()
    };
  };
  let url = new URL(href);
  const location = {
    get href() { return url.href; },
    get pathname() { return url.pathname; },
    get search() { return url.search; },
    get hash() { return url.hash; }
  };
  const fakeWindow = {
    location,
    sessionStorage: storage(),
    localStorage: storage(),
    history: { state: null, replaceState: (_state: unknown, _title: string, next: string) => { url = new URL(next, url); } }
  };
  vi.stubGlobal("window", fakeWindow);
  vi.stubGlobal("document", { referrer });
  return fakeWindow;
}
