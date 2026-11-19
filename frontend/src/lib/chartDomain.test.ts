import { describe, expect, it } from "vitest";
import { chartMoneyAxisFormatter } from "./chartDomain";

describe("chartMoneyAxisFormatter", () => {
  it("adds precision for narrow ranges so ticks are distinct", () => {
    const format = chartMoneyAxisFormatter([33800, 35200]);
    const labels = [33800, 34150, 34500, 34850, 35200].map(format);
    expect(new Set(labels).size).toBe(labels.length);
    expect(format(34500)).toBe("$34.5k");
  });

  it("keeps whole thousands for wide ranges", () => {
    expect(chartMoneyAxisFormatter([10000, 60000])(35000)).toBe("$35k");
  });

  it("shows full dollars for very narrow ranges", () => {
    expect(chartMoneyAxisFormatter([34500, 34650])(34550)).toBe("$34,550");
  });
});
