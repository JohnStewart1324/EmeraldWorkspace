/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { seoPages } from "./seoPages";
import { renderStaticPage, staticPages } from "./staticPages";

const template = readFileSync(new URL("../../index.html", import.meta.url), "utf8");

describe("static public pages", () => {
  it("covers every search page and the legal pages", () => {
    const paths = staticPages.map((page) => page.path);
    for (const page of seoPages) expect(paths).toContain(page.path);
    for (const path of ["/demo", "/privacy", "/terms", "/cookies", "/security", "/delete-account"]) expect(paths).toContain(path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("gives each page its own canonical address, title and summary", () => {
    for (const page of staticPages) {
      const html = renderStaticPage(template, page);
      expect(html).toContain(`<link rel="canonical" href="https://www.emeraldworkspace.com${page.path}" />`);
      expect(html).toContain(`<meta property="og:url" content="https://www.emeraldworkspace.com${page.path}" />`);
      expect(html).not.toContain('href="https://www.emeraldworkspace.com/" />');
      expect(html).toContain(`<title>${page.title.replace(/&/g, "&amp;")} — Emerald Workspace</title>`);
    }
  });

  it("puts a search page's text in the HTML for crawlers", () => {
    const page = staticPages.find((candidate) => candidate.path === "/mint-alternative")!;
    const html = renderStaticPage(template, page);
    expect(html).toContain(`<h1>${page.seo!.heading}</h1>`);
    expect(html).toContain('<a href="/fire-calculator">');
  });

  it("escapes text so it can't break the markup", () => {
    const html = renderStaticPage(template, { path: "/x", title: 'A <b> & "c"', description: "<script>" });
    expect(html).toContain("<title>A &lt;b&gt; &amp; &quot;c&quot; — Emerald Workspace</title>");
    expect(html).not.toContain("<script>\"");
    expect(html).toContain('content="&lt;script&gt;"');
  });
});
