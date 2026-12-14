import type { LocalEntry } from "../types.ts";

/** Runs inside the page via page.evaluate. Null means there is no list. */
export function extractLocalFinder(): LocalEntry[] | null {
  const feed = document.querySelector('[role="feed"]');
  if (!feed) return null;
  const entries: LocalEntry[] = [];
  for (const child of feed.children) {
    const heading = child.querySelector('[role="heading"]');
    if (!heading) continue;
    const website = [...child.querySelectorAll<HTMLAnchorElement>("a[href]")]
      .filter((a) => /^https?:$/.test(a.protocol))
      .find((a) => !/(^|\.)google\.[a-z.]+$/.test(a.hostname));
    entries.push({
      name: (heading.textContent ?? "").trim(),
      website: website?.href ?? null,
    });
  }
  return entries;
}
