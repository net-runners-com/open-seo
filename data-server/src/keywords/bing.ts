import { z } from "zod";
import { RequestError } from "../backlinks/filters.ts";

const API = "https://ssl.bing.com/webmaster/api.svc/json";
const TIMEOUT_MS = 20_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Bing's counts arrive a few days late. */
const LAG_DAYS = 5;
const PERIOD_DAYS = 30;

const taskSchema = z.object({
  keyword: z.string().trim().min(1),
  /** ISO 3166 alpha-2. */
  country: z.string().length(2),
  /** "ja", or a full tag such as "zh-TW". */
  language: z.string().min(2),
  limit: z.number().int().min(1).max(1000).default(500),
});
const relatedSchema = z.object({
  d: z.array(z.object({ Query: z.string(), Impressions: z.number() })),
});
/** Query is null when Bing never saw the keyword. */
const ownSchema = z.object({
  d: z.object({ Query: z.string().nullable(), Impressions: z.number() }),
});
const refusalSchema = z.object({ Message: z.string() });

export type KeywordSearch = (task: unknown) => Promise<{
  since: string;
  until: string;
  items: { keyword: string; impressions: number }[];
}>;

/**
 * A keyword and its related searches, with how often Bing saw them, from Bing
 * Webmaster Tools. Bing also relates whatever the same people searched for, so
 * searches that contain the keyword come first.
 */
export function createKeywordSearch(
  apiKey: string | undefined,
  request: (url: URL) => Promise<Response> = (url) =>
    fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }),
): KeywordSearch {
  return async (task) => {
    const { keyword, country, language, limit } = taskSchema.parse(task);
    if (!apiKey) {
      throw new RequestError(
        "Keyword research needs a free Bing Webmaster Tools API key. Set BING_WEBMASTER_API_KEY in data-server/.env and restart the data server.",
      );
    }
    const until = dayBefore(LAG_DAYS);
    const since = dayBefore(LAG_DAYS + PERIOD_DAYS);
    const query = new URLSearchParams({
      q: keyword,
      country: country.toLowerCase(),
      language: language.includes("-")
        ? language
        : `${language}-${country.toUpperCase()}`,
      startDate: since,
      endDate: until,
      apikey: apiKey,
    });

    // The key is in the address, so no raw error may leave this function.
    const ask = async <T>(method: string, schema: z.ZodType<T>): Promise<T> => {
      const response = await request(
        new URL(`${API}/${method}?${query}`),
      ).catch(() => null);
      const body: unknown = await response?.json().catch(() => null);
      const answer = schema.safeParse(body);
      if (response?.ok && answer.success) return answer.data;
      const refusal = refusalSchema.safeParse(body);
      throw new RequestError(
        refusal.success
          ? `Bing refused: ${refusal.data.Message.replaceAll(apiKey, "***")}`
          : `Bing did not answer${response ? ` (HTTP ${response.status})` : ""}. Try again later.`,
      );
    };
    const [own, related] = await Promise.all([
      ask("GetKeyword", ownSchema),
      ask("GetRelatedKeywords", relatedSchema),
    ]);

    const words = keyword.toLowerCase().split(/\s+/);
    const containsKeyword = (query: string) => {
      const text = query.toLowerCase().replace(/\s/g, "");
      return words.every((word) => text.includes(word));
    };
    const found = related.d
      .filter(({ Query }) => Query !== own.d.Query)
      .map(({ Query, Impressions }) => ({
        keyword: Query,
        impressions: Impressions,
      }))
      .sort(
        (a, b) =>
          Number(containsKeyword(b.keyword)) -
            Number(containsKeyword(a.keyword)) || b.impressions - a.impressions,
      );
    return {
      since,
      until,
      items: [
        ...(own.d.Query
          ? [{ keyword: own.d.Query, impressions: own.d.Impressions }]
          : []),
        ...found,
      ].slice(0, limit),
    };
  };
}

const dayBefore = (days: number) =>
  new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
