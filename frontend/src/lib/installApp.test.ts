import { describe, expect, it } from "vitest";
import { mainScriptFrom } from "./installApp";

describe("mainScriptFrom", () => {
  it("finds the build's main script so a new deploy can be detected", () => {
    expect(mainScriptFrom('<script type="module" crossorigin src="/assets/index-ClMCBh49.js"></script>')).toBe("/assets/index-ClMCBh49.js");
    expect(mainScriptFrom("<html></html>")).toBeNull();
  });
});
