import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createCrawler } from "../src/crawl/crawler.ts";
import type { Fetcher, FetchResult } from "../src/crawl/fetcher.ts";
import { crawlSite } from "../src/crawl/site.ts";
import { openStore } from "../src/crawl/store.ts";
import { tempDir } from "./graph-fixture.ts";

const LINK = '<a href="https://example.com/">Example</a>';

/** Serves the given pages; everything else is a 404. Records what was asked. */
function fakeWeb(pages: Record<string, string | FetchResult>) {
  const asked: string[] = [];
  const fetcher: Fetcher = {
    async get(url, budget) {
      asked.push(url);
      if (budget) budget.left--;
      const page = pages[url] ?? { status: 404, url, body: "" };
      return typeof page === "string" ? { status: 200, url, body: page } : page;
    },
    sitemaps: async () => [],
  };
  return { asked, fetcher, pages };
}
const crawl = (fetcher: Fetcher) =>
  crawlSite(fetcher, { target: "example.com", domain: "a.jp" });

test("finds the page through the WordPress search and confirms it there", async () => {
  const { asked, fetcher } = fakeWeb({
    "https://a.jp/": '<link href="/wp-content/x.css"><a href="/old">old</a>',
    "https://a.jp/wp-json/wp/v2/posts?search=example.com&per_page=20&_fields=link,content":
      JSON.stringify([
        { link: "https://a.jp/review", content: { rendered: LINK } },
        { link: "https://a.jp/other", content: { rendered: "no mention" } },
      ]),
    "https://a.jp/review": LINK,
  });
  const result = await crawl(fetcher);
  assert.equal(result.status, "done");
  assert.deepEqual(
    result.pages.filter((page) => page.links.length > 0).map((p) => p.url),
    ["https://a.jp/review"],
  );
  assert.ok(!asked.includes("https://a.jp/other"));
});

test("a page that says nofollow in its header passes nothing on", async () => {
  const url = "https://a.jp/";
  const { asked, fetcher } = fakeWeb({
    [url]: {
      ...{ status: 200, url, nofollow: true },
      body: `${LINK}<a href="/example">next</a>`,
    },
  });
  const result = await crawl(fetcher);
  assert.equal(result.pages[0]?.links[0]?.dofollow, false);
  assert.ok(!asked.includes("https://a.jp/example"));
});

test("looks first at pages named after the target", async () => {
  const links = Array.from({ length: 40 }, (_, i) => `<a href="/p${i}">x</a>`);
  const { asked, fetcher } = fakeWeb({
    "https://a.jp/": `${links.join("")}<a href="/tools/example">x</a>`,
    "https://a.jp/tools/example": LINK,
  });
  const result = await crawl(fetcher);
  assert.equal(result.pages.at(-1)?.links[0]?.anchor, "Example");
  assert.ok(asked.length < 5);
});

test("gives up after 30 requests, and at once when refused", async () => {
  const links = Array.from({ length: 99 }, (_, i) => `<a href="/p${i}">x</a>`);
  const big = fakeWeb({ "https://a.jp/": links.join("") });
  assert.equal((await crawl(big.fetcher)).status, "done");
  assert.equal(big.asked.length, 30);

  const url = "https://a.jp/p0";
  const blocked = fakeWeb({
    "https://a.jp/": links.join(""),
    [url]: { status: 403, url, body: "" },
  });
  assert.equal((await crawl(blocked.fetcher)).status, "blocked");
  assert.equal(blocked.asked.at(-1), url);

  const search =
    "https://a.jp/wp-json/wp/v2/posts?search=example.com&per_page=20&_fields=link,content";
  const noSearch = fakeWeb({
    "https://a.jp/": `/wp-content/ ${links.join("")}`,
    [search]: { status: 403, url: search, body: "" },
  });
  assert.equal((await crawl(noSearch.fetcher)).status, "blocked");
  assert.equal(noSearch.asked.at(-1), search);
});

test("does not crawl the site a domain has moved to", async () => {
  const moved = { status: 200, url: "https://new.jp/", body: LINK };
  const { asked, fetcher } = fakeWeb({
    "https://a.jp/": moved,
    "https://www.a.jp/": moved,
    "http://a.jp/": moved,
  });
  const result = await crawl(fetcher);
  assert.equal(result.status, "unreachable");
  assert.deepEqual(result.pages, []);
  assert.equal(asked.length, 3);
});

test("a hostile sitemap is read in linear time", async () => {
  const { fetcher } = fakeWeb({
    "https://a.jp/": "home",
    "https://a.jp/sitemap.xml": `<loc><![CDATA[ https://a.jp/example ]]></loc><loc>${" ".repeat(200_000)}`,
    "https://a.jp/example": LINK,
  });
  const startedAt = performance.now();
  const result = await crawl(fetcher);
  assert.ok(performance.now() - startedAt < 1000);
  assert.equal(result.pages.at(-1)?.links.length, 1);
});

test("rechecking marks a link lost, found again, or leaves it when unsure", async () => {
  const web = fakeWeb({ "https://a.jp/": LINK });
  const store = openStore(":memory:");
  const crawler = createCrawler({ fetcher: web.fetcher, store });
  crawler.crawl("example.com", ["a.jp"]);
  await crawler.idle();
  const only = () => store.links("example.com")[0];
  assert.equal(only()?.lostAt, null);
  const firstSeen = only()?.firstSeen;

  const recheck = async (page: string | FetchResult) => {
    web.pages["https://a.jp/"] = page;
    crawler.recheck("example.com", ["https://a.jp/"]);
    await crawler.idle();
    return only()?.lostAt;
  };
  assert.notEqual(await recheck("link removed"), null);
  assert.equal(await recheck(LINK), null);
  const url = "https://a.jp/";
  assert.equal(await recheck({ error: "unreachable" }), null);
  assert.equal(await recheck({ status: 503, url, body: "" }), null);
  // Sent to another site's sign-in page: this one was never opened.
  const signIn = { status: 200, url: "https://login.jp/", body: "sign in" };
  assert.equal(await recheck(signIn), null);
  // The same link with a counter in its text.
  assert.equal(await recheck(LINK.replace("Example", "Example (2)")), null);
  assert.equal(store.links("example.com").length, 1);
  assert.equal(only()?.anchor, "Example (2)");
  assert.notEqual(await recheck({ status: 404, url, body: "" }), null);
  assert.equal(only()?.firstSeen, firstSeen);
  assert.equal(store.links("example.com").length, 1);
});

test("a restart resumes the sites that were still waiting", async () => {
  const path = join(tempDir(), "links.sqlite");
  const stuck: Fetcher = {
    get: () => new Promise(() => {}),
    sitemaps: async () => [],
  };
  createCrawler({ fetcher: stuck, store: openStore(path) }).crawl(
    "example.com",
    ["a.jp", "b.jp"],
  );

  const store = openStore(path);
  const { fetcher } = fakeWeb({ "https://a.jp/": LINK });
  await createCrawler({ fetcher, store }).idle();
  assert.deepEqual(store.progress("example.com"), {
    waiting: 0,
    checked: 2,
    sitesWithLinks: 1,
    links: 1,
  });
});
