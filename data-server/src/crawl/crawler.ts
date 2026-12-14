import { getDomain } from "tldts";
import { extractPage } from "./extract-links.ts";
import type { Fetcher } from "./fetcher.ts";
import { crawlSite } from "./site.ts";
import type { Store } from "./store.ts";

const MAX_PARALLEL = 20;

export type Crawler = ReturnType<typeof createCrawler>;

/** Works through the stored queue of sites, plus rechecks of known pages. */
export function createCrawler({
  fetcher,
  store,
}: {
  fetcher: Fetcher;
  store: Store;
}) {
  const rechecks = new Map<string, { target: string; url: string }>();
  let running = 0;
  let waitingForIdle: (() => void)[] = [];

  async function crawlNext(site: { target: string; domain: string }) {
    const { status, requests, pages } = await crawlSite(fetcher, site);
    for (const page of pages) {
      store.savePage(site.target, site.domain, page.url, page.links);
    }
    store.finish(site, status, requests);
  }

  async function recheckPage({ target, url }: { target: string; url: string }) {
    const reply = await fetcher.get(url);
    const gone = reply.status === 404 || reply.status === 410;
    // Anything else (timeout, 5xx, 403) says nothing about the link.
    if (reply.status !== 200 && !gone) return;
    // Sent to another site, such as a sign-in page: this one never opened.
    if (getDomain(reply.url) !== getDomain(url)) return;
    const links = gone
      ? []
      : extractPage(reply.body, reply.url, target, reply.nofollow).links;
    store.savePage(target, getDomain(url) ?? "", url, links);
  }

  function nextJob(): (() => Promise<void>) | null {
    const [entry] = rechecks;
    if (entry) {
      rechecks.delete(entry[0]);
      return () => recheckPage(entry[1]);
    }
    const site = store.takeNext();
    if (!site) return null;
    return () =>
      crawlNext(site).catch((error: unknown) => {
        console.error("crawl failed", site, error);
        store.finish(site, "unreachable", 0);
      });
  }

  function pump(): void {
    while (running < MAX_PARALLEL) {
      const job = nextJob();
      if (!job) break;
      running++;
      void job()
        .catch((error: unknown) => console.error("recheck failed", error))
        .finally(() => {
          running--;
          pump();
        });
    }
    if (running === 0) {
      for (const resolve of waitingForIdle) resolve();
      waitingForIdle = [];
    }
  }

  pump();

  return {
    crawl(target: string, domains: string[]): void {
      store.enqueue(target, domains);
      pump();
    },
    recheck(target: string, urls: string[]): void {
      for (const url of urls) rechecks.set(`${target} ${url}`, { target, url });
      pump();
    },
    idle: () =>
      new Promise<void>((resolve) => {
        waitingForIdle.push(resolve);
        pump();
      }),
  };
}
