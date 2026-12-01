import { useEffect } from "react";

const SITE = "https://www.emeraldworkspace.com";

/** Give a public page its own browser/search title, canonical address and, optionally, summary. */
export function usePageMeta(title: string, path: string, description?: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} — Emerald Workspace`;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const previousHref = canonical?.href;
    if (canonical) canonical.href = `${SITE}${path}`;
    const summary = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const previousSummary = summary?.content;
    if (summary && description) summary.content = description;
    return () => {
      document.title = previousTitle;
      if (canonical && previousHref) canonical.href = previousHref;
      if (summary && previousSummary !== undefined) summary.content = previousSummary;
    };
  }, [title, path, description]);
}
