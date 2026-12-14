import { z } from "zod";
import type {
  SocialMention,
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const LANGUAGES = ["ja", "en"];
/** The most the API returns at once. */
const CITATION_LIMIT = 500;

const citationsSchema = z.object({
  continue: z.unknown().optional(),
  query: z.object({
    exturlusage: z.array(z.object({ title: z.string(), url: z.string() })),
  }),
});
const searchSchema = z.object({
  query: z.object({
    searchinfo: z.object({ totalhits: z.number() }),
    search: z.array(z.object({ title: z.string(), timestamp: z.string() })),
  }),
});

/** Articles that cite a site, or that contain the words. */
export async function searchWikipedia(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  const { hostname, text } = query;
  const results = await Promise.all(
    LANGUAGES.map((language) =>
      hostname === null
        ? findArticles(language, text, sort)
        : findCitations(language, hostname.replace(/^www\./, "")),
    ),
  );
  return {
    items: results.flatMap(({ items }) => items),
    total: results.reduce<number | null>(
      (sum, { total }) => (sum === null || total === null ? null : sum + total),
      0,
    ),
    notice: null,
  };
}

async function findCitations(language: string, hostname: string) {
  const data = citationsSchema.parse(
    await ask(language, {
      list: "exturlusage",
      euquery: `*.${hostname}`,
      eunamespace: "0",
      eulimit: String(CITATION_LIMIT),
    }),
  );
  const cited = new Map<string, string[]>();
  for (const { title, url } of data.query.exturlusage) {
    cited.set(title, [...(cited.get(title) ?? []), url]);
  }
  return {
    items: Array.from(cited, ([title, urls]) =>
      toMention(language, title, [title, ...urls].join("\n"), null),
    ),
    total: data.continue ? null : cited.size,
  };
}

async function findArticles(language: string, text: string, sort: SocialSort) {
  const { query } = searchSchema.parse(
    await ask(language, {
      list: "search",
      srsearch: `"${text.replaceAll('"', " ")}"`,
      srlimit: "25",
      srprop: "timestamp",
      srsort: sort === "recent" ? "last_edit_desc" : "relevance",
    }),
  );
  return {
    items: query.search.map(({ title, timestamp }) =>
      toMention(language, title, title, timestamp),
    ),
    total: query.searchinfo.totalhits,
  };
}

async function ask(
  language: string,
  params: Record<string, string>,
): Promise<unknown> {
  const search = new URLSearchParams({
    action: "query",
    format: "json",
    ...params,
  });
  const response = await fetchSource(
    "Wikipedia",
    `https://${language}.wikipedia.org/w/api.php?${search}`,
  );
  return response.json();
}

function toMention(
  language: string,
  title: string,
  text: string,
  date: string | null,
): SocialMention {
  const path = encodeURIComponent(title.replaceAll(" ", "_"));
  return {
    url: `https://${language}.wikipedia.org/wiki/${path}`,
    text,
    author: null,
    date,
    reactions: null,
    discussionUrl: null,
  };
}
