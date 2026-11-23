import { useEffect } from "react";

const SITE = "https://www.emeraldworkspace.com";

/** Give a public page its own browser/search title and canonical address. */
export function usePageMeta(title: string, path: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} — Emerald Workspace`;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const previousHref = canonical?.href;
    if (canonical) canonical.href = `${SITE}${path}`;
    return () => {
      document.title = previousTitle;
      if (canonical && previousHref) canonical.href = previousHref;
    };
  }, [title, path]);
}
