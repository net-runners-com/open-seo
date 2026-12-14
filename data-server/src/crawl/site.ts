import { parse } from "tldts";
import { z } from "zod";
import {
  extractPage,
  isOnDomain,
  toUrl,
  type FoundLink,
} from "./extract-links.ts";
import type { Fetcher, Page } from "./fetcher.ts";

const MAX_REQUESTS = 30;
const MAX_MILLISECONDS = 5 * 60 * 1000;
const MAX_CANDIDATES = 20_000;
const MAX_LOCATION = 3000;
/** Words that tend to be in the URL of pages listing or discussing others. */
const LIKELY_PAGE =
  /link|partner|alliance|media|news|press|blog|column|article|case|voice|company|resource|tool/i;

export type SiteStatus = "done" | "blocked" | "disallowed" | "unreachable";
export type SiteResult = {
  status: SiteStatus;
  requests: number;
  /** Every page opened, including those without a link to the target. */
  pages: { url: string; links: FoundLink[] }[];
};

class BlockedError extends Error {}

const wordpressPosts = z.array(
  z.object({
    link: z.string(),
    content: z.object({ rendered: z.string() }),
  }),
);

/**
 * Looks for pages on `domain` that link to `target`. Most sites are far bigger
 * than the request limit, so "not found" never means "does not link".
 */
export async function crawlSite(
  fetcher: Fetcher,
  { target, domain }: { target: string; domain: string },
): Promise<SiteResult> {
  const startedAt = Date.now();
  const budget = { left: MAX_REQUESTS };
  const result: SiteResult = { status: "done", requests: 0, pages: [] };
  const opened = new Set<string>();
  const brand = parse(target).domainWithoutSuffix ?? target;
  const candidates = new Set<string>();

  const exhausted = () =>
    budget.left <= 0 || Date.now() - startedAt > MAX_MILLISECONDS;
  const isOurs = (url: string) =>
    URL.canParse(url) && isOnDomain(new URL(url).hostname, domain);
  const found = () => result.pages.some((page) => page.links.length > 0);

  const request = async (url: string) => {
    const reply = await fetcher.get(url, budget);
    result.requests = MAX_REQUESTS - budget.left;
    if (reply.status === 403 || reply.status === 429) throw new BlockedError();
    return reply;
  };

  const open = async (url: string) => {
    if (opened.has(url) || exhausted()) return null;
    opened.add(url);
    const reply = await request(url);
    if (reply.status !== 200) return reply;
    opened.add(reply.url);
    // A redirect may have left the site; that page is not this domain's link.
    if (!isOurs(reply.url)) return reply;
    const { links, internal } = extractPage(
      reply.body,
      reply.url,
      target,
      reply.nofollow,
    );
    result.pages.push({ url: reply.url, links });
    for (const next of internal) {
      if (candidates.size < MAX_CANDIDATES) candidates.add(next);
    }
    return reply;
  };

  const openHome = async (): Promise<Page | SiteStatus> => {
    let status: SiteStatus = "unreachable";
    for (const prefix of ["https://", "https://www.", "http://"]) {
      const reply = await open(`${prefix}${domain}/`);
      // Moved elsewhere: the new owner is not a site we were asked to visit.
      if (reply?.status === 200 && isOurs(reply.url)) return reply;
      if (reply && "error" in reply && reply.error === "disallowed") {
        status = "disallowed";
      }
    }
    return status;
  };

  const searchWordpress = async (home: Page) => {
    if (!/wp-(?:content|json|includes)/.test(home.body)) return;
    for (const kind of ["posts", "pages"]) {
      if (exhausted()) return;
      const url = new URL(`/wp-json/wp/v2/${kind}`, home.url);
      url.search = `search=${encodeURIComponent(target)}&per_page=20&_fields=link,content`;
      const reply = await request(url.href);
      if (reply.status !== 200) continue;
      for (const post of parsePosts(reply.body)) {
        const mentions = post.content.rendered.includes(target);
        if (mentions && isOurs(post.link)) await open(post.link);
      }
    }
  };

  const readSitemaps = async (home: Page) => {
    const listed = await fetcher.sitemaps(home.url);
    const queue = [listed[0] ?? new URL("/sitemap.xml", home.url).href];
    for (let read = 0; read < 4 && queue.length > 0 && !exhausted(); read++) {
      const reply = await request(queue.shift() ?? "");
      if (reply.status !== 200) continue;
      const isIndex = reply.body.includes("<sitemapindex");
      // No regex over the whole text: a hostile one could take hours.
      for (const part of reply.body.split("<loc>").slice(1)) {
        const [location = ""] = part
          .slice(0, MAX_LOCATION)
          .replace("<![CDATA[", "")
          .trimStart()
          .split(/[<\]\s]/, 1);
        const url = toUrl(location.replaceAll("&amp;", "&"), reply.url);
        if (!url || !isOnDomain(url.hostname, domain)) continue;
        if (isIndex) queue.push(url.href);
        else if (candidates.size < MAX_CANDIDATES) candidates.add(url.href);
      }
    }
  };

  const namesTarget = (url: string) =>
    url.toLowerCase().includes(brand.toLowerCase());
  const score = (url: string) =>
    (namesTarget(url) ? 2 : 0) + (LIKELY_PAGE.test(url) ? 1 : 0);

  const next = () => {
    let best: string | null = null;
    let bestScore = -1;
    for (const url of candidates) {
      const value = score(url);
      if (value > bestScore) [best, bestScore] = [url, value];
    }
    if (best) candidates.delete(best);
    return best;
  };

  try {
    const home = await openHome();
    if (typeof home === "string") return { ...result, status: home };
    await searchWordpress(home);
    if (!found()) await readSitemaps(home);
    while (!exhausted()) {
      const url = next();
      // Once there is a link, only pages about the target are worth more time.
      if (!url || (found() && !namesTarget(url))) break;
      await open(url);
    }
  } catch (error) {
    if (!(error instanceof BlockedError)) throw error;
    result.status = "blocked";
  }
  return result;
}

function parsePosts(body: string) {
  try {
    return wordpressPosts.parse(JSON.parse(body));
  } catch {
    return [];
  }
}
