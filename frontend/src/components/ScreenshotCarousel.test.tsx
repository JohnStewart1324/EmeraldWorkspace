/// <reference types="node" />
import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { ScreenshotCarousel, screenshots } from "./ScreenshotCarousel";

describe("ScreenshotCarousel", () => {
  const html = renderToStaticMarkup(<ScreenshotCarousel />);

  it("starts on the Overview screenshot with fixed dimensions", () => {
    expect(screenshots[0].title).toBe("Overview");
    expect(html).toContain('src="/landing/overview.webp"');
    expect(html).toContain('width="1200"');
    expect(html).toContain('height="720"');
    expect(html).toContain(`1 of ${screenshots.length}`);
  });

  it("labels both arrow buttons and keeps the live demo link", () => {
    expect(html).toContain('aria-label="Previous screenshot"');
    expect(html).toContain('aria-label="Next screenshot"');
    expect(html).toContain('href="/demo"');
  });

  it("only renders the current image so the others are not downloaded up front", () => {
    expect(html.match(/<img /g)).toHaveLength(1);
  });

  it("points every slide at a file that exists in public/", () => {
    for (const shot of screenshots) {
      expect(existsSync(resolve(__dirname, "../../public", shot.src.slice(1)))).toBe(true);
      expect(shot.alt.length).toBeGreaterThan(20);
    }
  });
});
