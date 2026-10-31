import { describe, expect, it } from "vitest";
import { formatPercent, signedToneClass } from "./format";

describe("signed percent styling", () => {
  it("marks positive percents as gains and negative as losses", () => {
    expect(formatPercent(1.25)).toBe("+1.25%");
    expect(formatPercent(-0.5)).toBe("-0.50%");
    expect(signedToneClass(0.18)).toBe("text-gain");
    expect(signedToneClass(0)).toBe("text-gain");
    expect(signedToneClass(-2.4)).toBe("text-loss");
  });
});
