import { afterEach, describe, expect, it, vi } from "vitest";
import { isMobileDevice, mainScriptFrom } from "./installApp";

describe("mainScriptFrom", () => {
  it("finds the build's main script so a new deploy can be detected", () => {
    expect(mainScriptFrom('<script type="module" crossorigin src="/assets/index-ClMCBh49.js"></script>')).toBe("/assets/index-ClMCBh49.js");
    expect(mainScriptFrom("<html></html>")).toBeNull();
  });
});

describe("isMobileDevice", () => {
  afterEach(() => vi.unstubAllGlobals());

  const device = (userAgent: string, maxTouchPoints = 0) => {
    vi.stubGlobal("navigator", { userAgent, maxTouchPoints });
    return isMobileDevice();
  };

  it("treats phones and tablets as mobile, including iPads that report a Mac", () => {
    expect(device("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile")).toBe(true);
    expect(device("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1")).toBe(true);
    expect(device("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1", 5)).toBe(true);
  });

  it("treats desktop browsers as not mobile", () => {
    expect(device("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0")).toBe(false);
    expect(device("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1")).toBe(false);
  });
});
