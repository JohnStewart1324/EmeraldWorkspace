import { CHECKED_DATE, seoPages, type SeoPage } from "./seoPages";

/**
 * Public pages written to their own HTML file at build time (see vite.config.ts).
 * Without this every address served the same index.html, whose canonical tag points
 * at "/", so search engines treated each page as a duplicate of the home page.
 * Titles must match what each page sets with usePageMeta once React loads.
 */
export type StaticPage = { path: string; title: string; description: string; seo?: SeoPage };

const SITE = "https://www.emeraldworkspace.com";

export const staticPages: StaticPage[] = [
  {
    path: "/demo",
    title: "Live Demo",
    description: "Try Emerald Workspace with sample data: a brokerage, checking and savings account, budgets, subscriptions and a FIRE plan. No sign-up needed.",
  },
  {
    path: "/privacy",
    title: "Privacy Policy",
    description: "How Emerald Workspace collects, uses, shares and protects your information, and the choices you have.",
  },
  {
    path: "/terms",
    title: "Terms of Service",
    description: "The terms that apply when you use Emerald Workspace, the private portfolio and budget tracker.",
  },
  {
    path: "/cookies",
    title: "Cookie Notice",
    description: "The cookies and browser storage Emerald Workspace uses, and how to change your choices.",
  },
  {
    path: "/security",
    title: "Information Security Policy",
    description: "How Emerald Workspace protects account and financial data: encryption, access control, monitoring and incident response.",
  },
  {
    path: "/delete-account",
    title: "Delete Your Emerald Account",
    description: "How to delete your Emerald Workspace account and data, what is deleted, and what is kept and for how long.",
  },
  ...seoPages.map((page) => ({ path: page.path, title: page.title, description: page.description, seo: page })),
];

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Replaces one tag in the template, failing the build if it is missing. */
function replaceTag(html: string, pattern: RegExp, replacement: string): string {
  if (!pattern.test(html)) throw new Error(`index.html is missing ${pattern}; static pages cannot be written.`);
  return html.replace(pattern, replacement);
}

/** The page's text as plain HTML, for crawlers that don't run JavaScript. React replaces it on load. */
function seoBody(page: SeoPage): string {
  const parts = [
    `<p class="public-eyebrow">${escapeHtml(page.eyebrow)}</p>`,
    `<h1>${escapeHtml(page.heading)}</h1>`,
    `<p class="seo-intro">${escapeHtml(page.intro)}</p>`,
    `<p><a href="/demo">Try the live demo</a> · <a href="/sign-up">Create a free account</a></p>`,
  ];
  if (page.comparison && page.competitor) {
    const rows = page.comparison
      .map((row) => `<tr><th scope="row">${escapeHtml(row.label)}</th><td>${escapeHtml(row.emerald)}</td><td>${escapeHtml(row.other)}</td></tr>`)
      .join("");
    parts.push(
      `<section><h2>At A Glance</h2><table><thead><tr><th scope="col">Feature</th><th scope="col">Emerald</th><th scope="col">${escapeHtml(page.competitor)}</th></tr></thead><tbody>${rows}</tbody></table>`,
      `<p>${escapeHtml(page.competitor)} details were checked in ${CHECKED_DATE} from public pricing and reviews and can change. ${escapeHtml(page.competitor)} is a trademark of its owner; Emerald is not affiliated with it.</p></section>`,
    );
  }
  for (const section of page.sections) {
    const paragraphs = (section.paragraphs ?? []).map((text) => `<p>${escapeHtml(text)}</p>`).join("");
    const bullets = section.bullets ? `<ul>${section.bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : "";
    parts.push(`<section><h2>${escapeHtml(section.heading)}</h2>${paragraphs}${bullets}</section>`);
  }
  const related = seoPages
    .filter((other) => other.path !== page.path)
    .map((other) => `<li><a href="${other.path}">${escapeHtml(other.linkLabel)}</a></li>`)
    .join("");
  parts.push(`<nav aria-label="Related pages"><h2>Related</h2><ul>${related}</ul></nav>`);
  return `<div class="legal-page seo-page"><main class="legal-content">${parts.join("")}</main></div>`;
}

/** Builds one page's HTML from the built index.html: its own title, summary, canonical address and text. */
export function renderStaticPage(template: string, page: StaticPage): string {
  const title = escapeHtml(`${page.title} — Emerald Workspace`);
  const description = escapeHtml(page.description);
  const url = `${SITE}${page.path}`;
  let html = template;
  html = replaceTag(html, /<title>[^<]*<\/title>/, `<title>${title}</title>`);
  html = replaceTag(html, /<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${description}" />`);
  html = replaceTag(html, /<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${url}" />`);
  html = replaceTag(html, /<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${url}" />`);
  html = replaceTag(html, /<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${title}" />`);
  html = replaceTag(html, /<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${description}" />`);
  html = replaceTag(html, /<meta name="twitter:title" content="[^"]*"\s*\/?>/, `<meta name="twitter:title" content="${title}" />`);
  html = replaceTag(html, /<meta name="twitter:description" content="[^"]*"\s*\/?>/, `<meta name="twitter:description" content="${description}" />`);
  if (page.seo) html = replaceTag(html, /<div id="root"><\/div>/, `<div id="root">${seoBody(page.seo)}</div>`);
  return html;
}
