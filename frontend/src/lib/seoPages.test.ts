/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { seoPageFor, seoPages } from "./seoPages";

describe("search landing pages", () => {
  it("have unique paths, titles and search summaries of a sensible length", () => {
    expect(new Set(seoPages.map((page) => page.path)).size).toBe(seoPages.length);
    expect(new Set(seoPages.map((page) => page.title)).size).toBe(seoPages.length);
    for (const page of seoPages) {
      expect(page.path).toMatch(/^\/[a-z0-9/-]+$/);
      expect(page.description.length).toBeGreaterThan(80);
      expect(page.description.length).toBeLessThanOrEqual(170);
      if (page.comparison) expect(page.competitor).toBeTruthy();
    }
  });

  it("are all listed in the sitemap", () => {
    const sitemap = readFileSync(new URL("../../public/sitemap.xml", import.meta.url), "utf8");
    for (const page of seoPages) expect(sitemap).toContain(`<loc>https://www.emeraldworkspace.com${page.path}</loc>`);
  });

  it("are found by exact path only", () => {
    expect(seoPageFor("/compare/empower")?.competitor).toBe("Empower");
    expect(seoPageFor("/compare")).toBeUndefined();
    expect(seoPageFor("")).toBeUndefined();
  });
});
