import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createSearxngSource, overlapAt10 } from "../src/searxng/client.ts";
import {
  BlockedError,
  ParseError,
  UnavailableError,
  type SerpRequest,
  type SerpSource,
} from "../src/types.ts";

const request: SerpRequest = {
  keyword: "税理士 費用",
  locationCode: 2392,
  locationName: "Japan",
  languageCode: "ja",
  device: "desktop",
};

let server: Server;
let source: SerpSource;
let received = new URL("http://unset");
let reply: unknown;
before(async () => {
  server = createServer((req, res) => {
    received = new URL(req.url ?? "/", "http://localhost");
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(reply));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  source = createSearxngSource({
    baseUrl: `http://127.0.0.1:${port}`,
    engine: "google",
  });
});
after(() => server.close());

const row = (url: string, position: number, engines = ["google"]) => ({
  url,
  title: `title ${position}`,
  content: `text ${position}`,
  engines,
  positions: [position],
});

test("asks exactly one engine for the requested page and keeps rank order", async () => {
  reply = {
    results: [row("https://b.example/", 2), row("https://www.a.example/x", 1)],
    unresponsive_engines: [],
  };
  const page = await source.fetchPage(request, 1);
  assert.equal(received.searchParams.get("engines"), "google");
  assert.equal(received.searchParams.get("pageno"), "2");
  assert.equal(received.searchParams.get("language"), "ja-JP");
  assert.deepEqual(
    page.items.map((item) => [item.rankGroup, item.domain, item.url]),
    [
      [1, "a.example", "https://www.a.example/x"],
      [2, "b.example", "https://b.example/"],
    ],
  );
});

test("rows from another engine are rejected", async () => {
  reply = {
    results: [row("https://a.example/", 1, ["bing"])],
    unresponsive_engines: [],
  };
  await assert.rejects(source.fetchPage(request, 0), ParseError);
});

test("an unresponsive engine is a block, not an empty result", async () => {
  reply = { results: [], unresponsive_engines: [["google", "CAPTCHA"]] };
  await assert.rejects(source.fetchPage(request, 0), BlockedError);
});

test("zero rows without an explanation is not reported as empty", async () => {
  reply = { results: [], unresponsive_engines: [] };
  await assert.rejects(source.fetchPage(request, 0), ParseError);
});

test("requests it cannot honour are refused instead of approximated", async () => {
  for (const unsupported of [
    { locationCode: 1009309, locationName: "Shinjuku City,Tokyo,Japan" },
    { device: "mobile" as const },
  ]) {
    await assert.rejects(
      source.fetchPage({ ...request, ...unsupported }, 0),
      UnavailableError,
    );
  }
});

test("overlap compares top-10 domains regardless of order", () => {
  assert.equal(overlapAt10(["a", "b"], ["b", "c"]), 0.5);
  assert.equal(overlapAt10(["a", "b"], ["b", "a"]), 1);
  assert.equal(overlapAt10([], ["a"]), 0);
});
