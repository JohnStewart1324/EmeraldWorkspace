import { describe, expect, it } from "vitest";
import { installDemoStorage } from "./demoStorage";

describe("demo storage", () => {
  it("swaps browser storage for memory so demo edits never touch saved settings", () => {
    const realBudget = JSON.stringify({ incomeAmount: "7200" });
    const real = new Map([["emerald.budget.v4:user-1", realBudget]]);
    const fakeWindow = {
      localStorage: { getItem: (key: string) => real.get(key) ?? null, setItem: (key: string, value: string) => real.set(key, value) },
      sessionStorage: {}
    } as unknown as Window;

    expect(installDemoStorage(fakeWindow)).toBe(true);
    // The demo cannot see what the signed-in person saved...
    expect(fakeWindow.localStorage.getItem("emerald.budget.v4:user-1")).toBeNull();
    // ...and what the demo saves stays in memory only.
    fakeWindow.localStorage.setItem("emerald.budget.v4:user-1", "{}");
    expect(real.get("emerald.budget.v4:user-1")).toBe(realBudget);
    expect(fakeWindow.localStorage.getItem("emerald.budget.v4:user-1")).toBe("{}");
  });

  it("starts empty every time the page loads", () => {
    const first = {} as Window;
    installDemoStorage(first);
    first.localStorage.setItem("midas.themeMode", "dark");
    const reloaded = {} as Window;
    installDemoStorage(reloaded);
    expect(reloaded.localStorage.getItem("midas.themeMode")).toBeNull();
  });
});
