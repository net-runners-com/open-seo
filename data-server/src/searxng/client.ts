import { z } from "zod";
import {
  BlockedError,
  ParseError,
  UnavailableError,
  type SerpSource,
} from "../types.ts";

const REQUEST_TIMEOUT_MS = 20_000;

// SearXNG takes a country, not a place. Countries not listed are refused
// rather than answered with another country's results.
const COUNTRY_BY_LOCATION_CODE = new Map([
  [2392, "JP"],
  [2840, "US"],
  [2826, "GB"],
]);

const responseSchema = z.object({
  results: z.array(
    z.object({
      url: z.string(),
      title: z.string().nullish(),
      content: z.string().nullish(),
      engines: z.array(z.string()),
      positions: z.array(z.number()).default([]),
    }),
  ),
  unresponsive_engines: z.array(z.array(z.string())).default([]),
});

export function createSearxngSource(options: {
  baseUrl: string;
  engine: "google" | "bing";
}): SerpSource {
  const { engine } = options;
  return {
    name: "searxng",
    async fetchPage(request, pageIndex) {
      const country = COUNTRY_BY_LOCATION_CODE.get(request.locationCode);
      if (!country || request.device !== "desktop") {
        throw new UnavailableError(
          "SearXNG only answers country-level desktop searches",
        );
      }
      const url = new URL("/search", options.baseUrl);
      url.search = new URLSearchParams({
        q: request.keyword,
        format: "json",
        engines: engine,
        language: `${request.languageCode}-${country}`,
        pageno: String(pageIndex + 1),
      }).toString();

      let body: string;
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        body = await response.text();
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
      } catch (error) {
        throw new UnavailableError("SearXNG did not answer", { cause: error });
      }

      const parsed = responseSchema.safeParse(parseJson(body));
      if (!parsed.success)
        throw new ParseError("unexpected SearXNG reply", body);
      const { results, unresponsive_engines: unresponsive } = parsed.data;

      const refusal = unresponsive.find(([name]) => name === engine);
      if (refusal) throw new BlockedError(`SearXNG ${engine}: ${refusal[1]}`);
      if (results.some((row) => row.engines.join() !== engine)) {
        throw new ParseError("SearXNG mixed in another engine", body);
      }
      if (results.length === 0) {
        throw new ParseError("SearXNG returned no rows and no reason", body);
      }

      const rows = results.toSorted(
        (a, b) => (a.positions[0] ?? Infinity) - (b.positions[0] ?? Infinity),
      );
      return {
        items: rows.map((row, index) => ({
          type: "organic",
          rankGroup: index + 1,
          domain: hostOf(row.url),
          url: row.url,
          title: row.title || null,
          description: row.content || null,
          pixelTop: null,
        })),
        aiCitations: [],
        confirmedEmpty: false,
      };
    },
  };
}

/** Share of the first list's top-10 domains that also appear in the second's. */
export function overlapAt10(a: string[], b: string[]): number {
  const first = new Set(a.slice(0, 10));
  if (first.size === 0) return 0;
  return first.intersection(new Set(b.slice(0, 10))).size / first.size;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function hostOf(url: string): string | null {
  return (
    URL.parse(url)
      ?.hostname.toLowerCase()
      .replace(/^www\./, "") || null
  );
}
