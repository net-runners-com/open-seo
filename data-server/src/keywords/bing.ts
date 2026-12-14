import { z } from "zod";
import { RequestError } from "../backlinks/filters.ts";

const API = "https://ssl.bing.com/webmaster/api.svc/json/GetRelatedKeywords";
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
const answerSchema = z.object({
  d: z.array(z.object({ Query: z.string(), Impressions: z.number() })),
});
const refusalSchema = z.object({ Message: z.string() });

export type KeywordSearch = (task: unknown) => Promise<{
  since: string;
  until: string;
  items: { keyword: string; impressions: number }[];
}>;

/** Related searches and how often Bing saw them, from Bing Webmaster Tools. */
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
    const url = new URL(API);
    url.search = new URLSearchParams({
      q: keyword,
      country: country.toLowerCase(),
      language: language.includes("-")
        ? language
        : `${language}-${country.toUpperCase()}`,
      startDate: since,
      endDate: until,
      apikey: apiKey,
    }).toString();

    // The key is in the address, so no raw error may leave this function.
    const response = await request(url).catch(() => null);
    const body: unknown = await response?.json().catch(() => null);
    const answer = answerSchema.safeParse(body);
    if (!response?.ok || !answer.success) {
      const refusal = refusalSchema.safeParse(body);
      throw new RequestError(
        refusal.success
          ? `Bing refused: ${refusal.data.Message.replaceAll(apiKey, "***")}`
          : `Bing did not answer${response ? ` (HTTP ${response.status})` : ""}. Try again later.`,
      );
    }
    return {
      since,
      until,
      items: answer.data.d
        .map(({ Query, Impressions }) => ({
          keyword: Query,
          impressions: Impressions,
        }))
        .sort((a, b) => b.impressions - a.impressions)
        .slice(0, limit),
    };
  };
}

const dayBefore = (days: number) =>
  new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10);
