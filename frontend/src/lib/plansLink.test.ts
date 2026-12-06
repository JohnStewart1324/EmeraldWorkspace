import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberPlansRequest, takePlansRequest } from "./plansLink";
import { stubWindow } from "./testWindow";

describe("plans links from emails", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("opens the plans screen once and tidies the address", () => {
    const win = stubWindow("https://www.emeraldworkspace.com/?plans=1&utm_source=email");
    rememberPlansRequest();
    expect(win.location.search).toBe("?utm_source=email");
    expect(takePlansRequest()).toBe(true);
    expect(takePlansRequest()).toBe(false);
  });

  it("ignores ordinary visits", () => {
    stubWindow("https://www.emeraldworkspace.com/?ref=x");
    rememberPlansRequest();
    expect(takePlansRequest()).toBe(false);
  });
});
