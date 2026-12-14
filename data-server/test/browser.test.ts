import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium, type Browser } from "playwright";
import {
  openGooglePage,
  readLocalFinder,
  readSerpPage,
} from "../src/google/browser.ts";
import { BlockedError, ParseError } from "../src/types.ts";

const SEARCH_URL = "https://www.google.com/search?q=test";
let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(() => browser.close());

// Serves a saved page under google.com so relative links resolve as they do live.
async function openFixture(name: string, status = 200) {
  const body = await readFile(
    new URL(`./fixtures/${name}`, import.meta.url),
    "utf8",
  );
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    route.request().isNavigationRequest()
      ? route.fulfill({ status, body, contentType: "text/html; charset=utf-8" })
      : route.abort(),
  );
  await openGooglePage(page, SEARCH_URL);
  return page;
}

test("opaque Google redirect keeps the domain but no invented URL", async () => {
  const serp = await readSerpPage(await openFixture("opaque-link.html"));
  assert.deepEqual(
    serp.items
      .filter((item) => item.type === "organic")
      .map((item) => [item.rankGroup, item.domain, item.url]),
    [
      [1, "direct.example", "https://direct.example/page"],
      [2, "opaque.example", null],
    ],
  );
});

test("title and description come from the same result", async () => {
  const serp = await readSerpPage(await openFixture("opaque-link.html"));
  const first = serp.items.find((item) => item.type === "organic");
  assert.equal(first?.title, "直接リンクの結果");
  assert.equal(first?.description, "最初の結果の説明文です。");
});

test("features are reported without taking an organic rank", async () => {
  const serp = await readSerpPage(await openFixture("features.html"));
  assert.deepEqual(
    serp.items.map((item) => [item.type, item.rankGroup]),
    [
      ["paid", null],
      ["ai_overview", null],
      ["organic", 1],
      ["people_also_ask", null],
      ["organic", 2],
    ],
  );
  assert.deepEqual(serp.aiCitations, [
    { url: "https://cited.example/source", domain: "cited.example" },
  ]);
});

test("extra links under one result do not add ranks", async () => {
  const serp = await readSerpPage(await openFixture("sitelinks.html"));
  assert.deepEqual(
    serp.items.map((item) => [item.rankGroup, item.domain]),
    [
      [1, "brand.example"],
      [2, "other.example"],
    ],
  );
});

test("no results message is a confirmed empty page", async () => {
  const serp = await readSerpPage(await openFixture("no-results.html"));
  assert.deepEqual(serp, { items: [], aiCitations: [], confirmedEmpty: true });
});

test("unrecognised page throws ParseError with its HTML", async () => {
  const page = await openFixture("unknown-layout.html");
  await assert.rejects(
    readSerpPage(page),
    (error: unknown) =>
      error instanceof ParseError && error.html.includes("brand-new-layout"),
  );
});

test("a challenge page is a block", async () => {
  await assert.rejects(openFixture("captcha.html"), (error: unknown) => {
    assert.ok(error instanceof BlockedError);
    assert.match(error.message, /challenge form/);
    return true;
  });
});

test("HTTP 429 is a block", async () => {
  await assert.rejects(
    openFixture("no-results.html", 429),
    (error: unknown) => {
      assert.ok(error instanceof BlockedError);
      assert.match(error.message, /HTTP 429/);
      return true;
    },
  );
});

test("local finder lists every business in order, with or without a site", async () => {
  const entries = await readLocalFinder(await openFixture("local-finder.html"));
  assert.deepEqual(entries, [
    { name: "サイトあり事務所", website: "https://first.example/" },
    { name: "サイトなし事務所", website: null },
    { name: "三番目の事務所", website: "https://www.third.example/shop" },
  ]);
});

test("a local finder page without a list is a parse failure", async () => {
  await assert.rejects(
    readLocalFinder(await openFixture("unknown-layout.html")),
    ParseError,
  );
});
