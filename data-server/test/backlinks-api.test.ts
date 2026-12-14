import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { buildIndex } from "../src/graph/build-index.ts";
import { openDomainGraph } from "../src/graph/domain-graph.ts";
import { createCrawler } from "../src/crawl/crawler.ts";
import { startCrawl } from "../src/crawl/endpoints.ts";
import type { Fetcher } from "../src/crawl/fetcher.ts";
import { openStore } from "../src/crawl/store.ts";
import { createKeywordSearch } from "../src/keywords/bing.ts";
import { createLighthouse } from "../src/lighthouse/lighthouse.ts";
import { createHandler } from "../src/server.ts";
import { DOMAINS, writeRelease } from "./graph-fixture.ts";

const TOKEN = "test-token-0123456789";
const SPAM_FILTER = ["backlinks_spam_score", "<=", 40];
const PAGE = `<a href="https://site11.com/a" rel="nofollow">one</a>
  <a href="https://site11.com/b">two</a>
  <a href="http://www.site11.com/b">two again</a>`;
/** site13 and site16 link to site11 from their home pages. Nobody else answers. */
const fetcher: Fetcher = {
  get: async (url) =>
    /^https:\/\/site1[36]\.com\/$/.test(url)
      ? { status: 200, url, body: PAGE }
      : { error: "unreachable" },
  sitemaps: async () => [],
};
const store = openStore(":memory:");
const crawler = createCrawler({ fetcher, store });
let server: ReturnType<typeof createServer>;
let base = "";
let dir = "";

before(async () => {
  dir = writeRelease(DOMAINS);
  await buildIndex(dir);
  const graph = openDomainGraph(dir);
  server = createServer(
    createHandler({
      graph,
      previous: null,
      store,
      crawler,
      lighthouse: createLighthouse(),
      searchKeywords: createKeywordSearch(undefined),
      token: TOKEN,
    }),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const headers = {
  Authorization: `Basic ${Buffer.from(`local:${TOKEN}`).toString("base64")}`,
};

async function post(path: string, task: Record<string, unknown>) {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify([task]),
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status_code, 20000);
  return body.tasks[0];
}

const REFERRING = "/v3/backlinks/referring_domains/live";
const ROWS = "/v3/backlinks/backlinks/live";
const domainsOf = async (task: Record<string, unknown>) => {
  const { result } = await post(REFERRING, { target: "site11.com", ...task });
  return result[0].items.map((item: { domain: string }) => item.domain);
};

test("rejects a wrong token", async () => {
  const response = await fetch(`${base}/local/status`, {
    // Same length as the real one, so only the content can give it away.
    headers: {
      Authorization: `Basic ${btoa(`local:${TOKEN.replace("0", "x")}`)}`,
    },
  });
  assert.equal(response.status, 401);
});

test("summary reports referring domains and leaves the rest unknown", async () => {
  const task = await post("/v3/backlinks/summary/live", {
    target: "site11.com",
  });
  assert.equal(task.status_code, 20000);
  assert.equal(task.cost, 0);
  assert.deepEqual(task.path, ["v3", "backlinks", "summary", "live"]);
  assert.equal(task.result[0].referring_domains, 6);
  assert.equal(task.result[0].rank, 85);
  assert.equal(task.result[0].backlinks, null);
});

test("a domain outside the graph is unknown, not zero", async () => {
  const summary = await post("/v3/backlinks/summary/live", {
    target: "nowhere.com",
  });
  assert.equal(summary.result[0].referring_domains, null);
  const list = await post(REFERRING, { target: "nowhere.com" });
  assert.equal(list.result[0].total_count, null);
  assert.deepEqual(list.result[0].items, []);
});

test("an unlisted domain under a public suffix is not sent to the suffix", async () => {
  // co.jp is itself in the real graph, as is github.io.
  const summary = await post("/v3/backlinks/summary/live", {
    target: "small-client.co.jp",
  });
  assert.equal(summary.result[0].referring_domains, null);
  const hosted = await post("/v3/backlinks/summary/live", {
    target: "someone.github.io",
  });
  assert.equal(hosted.status_code, 59000);
  assert.match(hosted.status_message, /cannot separate/);
});

test("lists referring domains strongest first, with the default spam filter on", async () => {
  const task = await post(REFERRING, {
    target: "site11.com",
    filters: [SPAM_FILTER],
    order_by: ["backlinks,desc"],
    limit: 2,
    offset: 1,
  });
  assert.equal(task.result[0].total_count, 6);
  assert.deepEqual(
    task.result[0].items.map((item: Record<string, unknown>) => [
      item.domain,
      item.rank,
      item.backlinks,
    ]),
    [
      ["site13.com", 85, null],
      ["site12.com", 78, null],
    ],
  );
});

test("applies include, exclude, rank and domain order", async () => {
  assert.deepEqual(
    await domainsOf({
      filters: [
        [["domain", "ilike", "%SITE1%"], "or", ["domain", "ilike", "%.jp%"]],
        "and",
        ["domain", "not_ilike", "%12%"],
        "and",
        ["rank", "<=", 90],
        "and",
        SPAM_FILTER,
      ],
      order_by: ["domain,asc"],
    }),
    ["example.jp", "site10.com", "site13.com", "site16.com"],
  );
  assert.deepEqual(await domainsOf({ order_by: ["rank,asc"], limit: 4 }), [
    "site10.com",
    "site16.com",
    "example.jp",
    "site12.com",
  ]);
  // An escaped underscore is a literal, not "any character".
  assert.deepEqual(
    await domainsOf({ filters: [["domain", "ilike", "%site1\\_%"]] }),
    [],
  );
});

test("backlink rows are domain-level until pages are crawled", async () => {
  const request = {
    target: "site11.com",
    order_by: ["rank,desc"],
    filters: [
      ["url_from", "ilike", "%site1%"],
      "and",
      ["is_lost", "=", false],
      "and",
      ["backlink_spam_score", "<=", 40],
    ],
  };
  const grouped = await post(ROWS, { ...request, mode: "one_per_domain" });
  // The rest of each URL is unknown, so five is not the total.
  assert.equal(grouped.result[0].total_count, null);
  assert.equal(grouped.result[0].items.length, 5);
  const [first] = grouped.result[0].items;
  assert.equal(first.domain_from, "site14.com");
  assert.equal(first.domain_from_rank, 100);
  assert.equal(first.url_from, null);
  // The number of individual links is not known.
  const all = await post(ROWS, { ...request, mode: "as_is" });
  assert.equal(all.result[0].total_count, null);
});

test("says so when it cannot answer, instead of returning nothing", async () => {
  const failures: [string, Record<string, unknown>, RegExp][] = [
    [ROWS, { target: "https://site11.com/page" }, /page/i],
    [REFERRING, { target: "blog.site11.com" }, /Look up site11\.com/],
    [
      REFERRING,
      { target: "site11.com", include_subdomains: false },
      /Subdomains/,
    ],
    [
      ROWS,
      { target: "site11.com", filters: [["dofollow", "=", true]] },
      /dofollow/,
    ],
    [
      ROWS,
      { target: "site11.com", filters: [["url_to", "ilike", "%/a/%"]] },
      /whole domain/,
    ],
    [
      REFERRING,
      { target: "site11.com", filters: [["domain", "regex", "a"]] },
      /regex/,
    ],
    [
      "/v3/backlinks/domain_pages_summary/live",
      { target: "site11.com" },
      /top pages/i,
    ],
    ["/v3/serp/google/organic/live/advanced", {}, /not supported/],
  ];
  for (const [path, task, message] of failures) {
    const result = await post(path, task);
    assert.equal(result.status_code, 59000, path);
    assert.match(result.status_message, message);
    assert.equal(result.cost, 0);
  }
});

test("keyword research without a key says which setting is missing", async () => {
  const response = await fetch(`${base}/local/keywords`, {
    method: "POST",
    headers,
    body: JSON.stringify([{ keyword: "seo", country: "jp", language: "ja" }]),
  });
  assert.equal(response.status, 400);
  assert.match(
    (await response.json()).status_message,
    /BING_WEBMASTER_API_KEY/,
  );
});

test("history is empty and status describes the graph", async () => {
  const history = await post("/v3/backlinks/history/live", {
    target: "site11.com",
  });
  assert.deepEqual(history.result[0].items, []);
  const status = await fetch(`${base}/local/status`, { headers });
  assert.deepEqual(await status.json(), {
    backlinks: { release: "cc-main-test", domains: 31, links: 32 },
  });
});

test("crawled links are laid over the domain rows", async () => {
  const crawl = await fetch(`${base}/local/crawl`, {
    method: "POST",
    headers,
    body: JSON.stringify([{ target: "site11.com", limit: 5 }]),
  });
  assert.equal(crawl.status, 200);
  await crawler.idle();
  const progress = await fetch(`${base}/local/crawl?target=site11.com`, {
    headers,
  });
  assert.deepEqual(await progress.json(), {
    waiting: 0,
    checked: 5,
    sitesWithLinks: 2,
    links: 6,
    remaining: 1,
  });

  const rows = async (task: Record<string, unknown>) => {
    const reply = await post(ROWS, {
      target: "site11.com",
      mode: "one_per_domain",
      order_by: ["first_seen,desc"],
      ...task,
    });
    assert.equal(reply.status_code, 20000, reply.status_message);
    return reply.result[0];
  };
  const pick = (result: { items: Record<string, unknown>[] }) =>
    result.items.map((item) => [item.domain_from, item.url_to, item.dofollow]);

  // Confirmed links first, each domain once, its followed link preferred.
  const grouped = await rows({});
  assert.equal(grouped.total_count, 6);
  assert.deepEqual(pick(grouped).slice(0, 3), [
    ["site13.com", "https://site11.com/b", true],
    ["site16.com", "https://site11.com/b", true],
    ["site14.com", null, null],
  ]);
  // By strength, confirmed and unconfirmed rows interleave across pages.
  const byStrength = { order_by: ["domain_from_rank,desc"], limit: 2 };
  assert.deepEqual(
    [
      ...pick(await rows(byStrength)),
      ...pick(await rows({ ...byStrength, offset: 2 })),
    ].map(([domain]) => domain),
    ["site14.com", "site13.com", "site12.com", "site16.com"],
  );
  // Expanding one domain lists all its links.
  assert.deepEqual(
    pick(
      await rows({
        mode: "as_is",
        filters: [["domain_from", "=", "site13.com"]],
      }),
    ),
    [
      ["site13.com", "https://site11.com/a", false],
      ["site13.com", "https://site11.com/b", true],
      ["site13.com", "http://www.site11.com/b", true],
    ],
  );
  // Unconfirmed domains cannot match a filter about the link itself.
  const followed = await rows({ filters: [["dofollow", "=", false]] });
  assert.deepEqual(pick(followed), [
    ["site13.com", "https://site11.com/a", false],
    ["site16.com", "https://site11.com/a", false],
  ]);
  // Four domains are unchecked, so two is not the total.
  assert.equal(followed.total_count, null);

  const pages = await post("/v3/backlinks/domain_pages_summary/live", {
    target: "site11.com",
    order_by: ["referring_domains,desc"],
    filters: [["url", "ilike", "%/b"]],
  });
  assert.deepEqual(pages.result[0].items, [
    {
      // http:// and www. are the same page.
      page: "https://site11.com/b",
      backlinks: 4,
      referring_domains: 2,
      rank: null,
      broken_backlinks: null,
    },
  ]);
  const summary = await post("/v3/backlinks/summary/live", {
    target: "site11.com",
  });
  assert.equal(summary.result[0].backlinks, null);
});

test("visits new sites before returning to old ones", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-01-01") });
  const queued: string[][] = [];
  const visits = openStore(":memory:");
  const sources = {
    graph: openDomainGraph(dir),
    store: visits,
    crawler: {
      ...crawler,
      crawl: (target: string, domains: string[]) => {
        queued.push(domains);
        visits.enqueue(target, domains);
        for (const domain of domains) {
          visits.finish({ target, domain }, "done", 1);
        }
      },
    },
  };
  const start = (limit: number) => {
    startCrawl(sources, { target: "site11.com", limit });
    return queued.at(-1);
  };
  assert.deepEqual(start(2), ["site10.com", "site16.com"]);
  t.mock.timers.tick(24 * 60 * 60 * 1000);
  assert.deepEqual(start(1), ["example.jp"]);
  // The giants were never tried, so even they come before a second visit.
  t.mock.timers.tick(40 * 24 * 60 * 60 * 1000);
  assert.deepEqual(start(5), [
    ...["site12.com", "site13.com", "site14.com"],
    ...["site10.com", "site16.com"],
  ]);
});
