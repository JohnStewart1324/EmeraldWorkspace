import { afterEach, describe, expect, it, vi } from "vitest";
import { inAndroidApp, launchedFromAndroidApp, rememberAndroidApp } from "./androidApp";
import { stubWindow } from "./testWindow";

describe("Android app detection", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("recognizes the app's start URL and referrer", () => {
    expect(launchedFromAndroidApp("?utm_source=android-app", "")).toBe(true);
    expect(launchedFromAndroidApp("", "android-app://com.emeraldworkspace.app/")).toBe(true);
    expect(launchedFromAndroidApp("?utm_source=reddit", "https://www.reddit.com/")).toBe(false);
    expect(launchedFromAndroidApp("", "android-app://com.example.other/")).toBe(false);
  });

  it("remembers an app launch for this tab only", () => {
    const win = stubWindow("https://www.emeraldworkspace.com/?utm_source=android-app");
    expect(inAndroidApp()).toBe(false);
    rememberAndroidApp();
    win.history.replaceState(null, "", "/sign-in");
    expect(inAndroidApp()).toBe(true);
    expect(win.localStorage.getItem("emerald:android-app")).toBeNull();
  });

  it("treats an ordinary browser visit as the website", () => {
    stubWindow("https://www.emeraldworkspace.com/", "https://www.google.com/");
    rememberAndroidApp();
    expect(inAndroidApp()).toBe(false);
  });
});
