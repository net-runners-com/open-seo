// Measures how many Google pages this machine can read before being refused,
// and how closely SearXNG's google engine matches. Stops at the first block.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { createBrowserSource } from "../src/google/browser.ts";
import { createSearxngSource, overlapAt10 } from "../src/searxng/client.ts";
import {
  BlockedError,
  ParseError,
  type SerpPage,
  type SerpRequest,
} from "../src/types.ts";

const maxPages = Number(process.argv[2] ?? 200);
const dataDir = new URL("../data/", import.meta.url);
const startedAt = new Date();
const keywords = (
  await readFile(new URL("./keywords-ja.txt", import.meta.url), "utf8")
)
  .split("\n")
  .filter(Boolean);

const browser = createBrowserSource();
const searxng = createSearxngSource({
  baseUrl: process.env.SEARXNG_URL ?? "http://127.0.0.1:8484",
  engine: "google",
});

const organic = (page: SerpPage) =>
  page.items.filter((item) => item.type === "organic");
const pages: Record<string, unknown>[] = [];
const overlaps: number[] = [];
let blockedAt: number | null = null;

await mkdir(new URL("failed/", dataDir), { recursive: true });
for (let index = 0; index < maxPages; index++) {
  const round = Math.floor(index / keywords.length);
  const request: SerpRequest = {
    keyword: keywords[index % keywords.length] ?? "",
    locationCode: 2392,
    locationName: "Japan",
    languageCode: "ja",
    device: round % 2 === 1 ? "mobile" : "desktop",
  };
  // Rounds 0-1 read page 1 on each device, rounds 2-3 page 2, and so on.
  const pageIndex = Math.floor(round / 2);
  const began = Date.now();
  const record: Record<string, unknown> = { ...request, pageIndex };
  try {
    const page = await browser.fetchPage(request, pageIndex);
    const results = organic(page);
    record.outcome = "ok";
    record.organic = results.length;
    record.withUrl = results.filter((item) => item.url).length;
    record.features = page.items
      .map((item) => item.type)
      .filter((type) => type !== "organic");
    record.aiCitations = page.aiCitations.length;
    record.top = results.slice(0, 10).map((item) => item.domain);
    if (round === 0) {
      try {
        const other = organic(await searxng.fetchPage(request, 0));
        const overlap = overlapAt10(
          results.map((item) => item.domain ?? ""),
          other.map((item) => item.domain ?? ""),
        );
        overlaps.push(overlap);
        record.searxngOverlap = overlap;
        record.searxngTop = other.slice(0, 10).map((item) => item.domain);
      } catch (error) {
        record.searxngError = String(error);
      }
    }
  } catch (error) {
    record.outcome = error instanceof Error ? error.name : "unknown";
    record.error = String(error);
    if (error instanceof ParseError) {
      await writeFile(
        new URL(`failed/measure-${index}.html`, dataDir),
        error.html,
      );
    }
    if (error instanceof BlockedError) blockedAt = index;
  }
  record.ms = Date.now() - began;
  pages.push(record);
  console.log(
    `${index + 1}/${maxPages} ${record.outcome} organic=${record.organic ?? "-"} url=${record.withUrl ?? "-"} overlap=${record.searxngOverlap ?? "-"} ${record.ms}ms ${request.device} p${pageIndex + 1} ${request.keyword}`,
  );
  await save();
  if (blockedAt !== null) break;
  await sleep(10_000 + Math.random() * 20_000);
}
await browser.close();

async function save() {
  const ok = pages.filter((page) => page.outcome === "ok");
  const sum = (key: string) =>
    ok.reduce((total, page) => total + Number(page[key] ?? 0), 0);
  const summary = {
    startedAt,
    pagesRead: ok.length,
    blockedAt,
    parseFailures: pages.filter((page) => page.outcome === "ParseError").length,
    urlRate: sum("withUrl") / Math.max(1, sum("organic")),
    meanSearxngOverlap:
      overlaps.reduce((a, b) => a + b, 0) / Math.max(1, overlaps.length),
    overlapSamples: overlaps.length,
  };
  const day = startedAt.toISOString().slice(0, 10);
  await writeFile(
    new URL(`measure-${day}.json`, dataDir),
    JSON.stringify({ summary, pages }, null, 2),
  );
}
