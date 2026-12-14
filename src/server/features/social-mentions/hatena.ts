import { Parser } from "htmlparser2";
import type {
  SocialMention,
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const BASE_URL = "https://b.hatena.ne.jp";
/** The Crawl-delay in their robots.txt. */
const PAUSE_MS = 5000;

/** Pages people bookmarked: those of a site, or those matching some text. */
export async function searchHatena(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  if (query.hostname === null) {
    const search = new URLSearchParams({ mode: "rss", sort, target: "text" });
    const path = `/q/${encodeURIComponent(query.text)}?${search}`;
    return { items: await readFeed(path), total: null, notice: null };
  }

  const search = new URLSearchParams({
    mode: "rss",
    sort: sort === "popular" ? "count" : "recent",
  });
  const readSite = (host: string) => readFeed(`/site/${host}/?${search}`);
  const items = await readSite(query.hostname);
  if (items.length > 0) return { items, total: null, notice: null };
  // Hatena keeps www. and the bare domain apart.
  await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  const other = query.hostname.startsWith("www.")
    ? query.hostname.slice(4)
    : `www.${query.hostname}`;
  return { items: await readSite(other), total: null, notice: null };
}

async function readFeed(path: string): Promise<SocialMention[]> {
  const response = await fetchSource("Hatena Bookmark", `${BASE_URL}${path}`);
  return parseFeed(await response.text());
}

function parseFeed(xml: string): SocialMention[] {
  const items: SocialMention[] = [];
  let fields: Map<string, string> | null = null;
  let tag = "";
  const parser = new Parser(
    {
      onopentag(name) {
        if (name === "item") fields = new Map();
        tag = name;
      },
      ontext(text) {
        if (fields) fields.set(tag, (fields.get(tag) ?? "") + text);
      },
      onclosetag(name) {
        tag = "";
        if (name !== "item" || !fields) return;
        const read = (key: string) => fields?.get(key)?.trim() || null;
        const url = read("link");
        if (url) {
          items.push({
            url,
            text: read("title") ?? url,
            author: null,
            date: read("dc:date"),
            reactions: Number(read("hatena:bookmarkcount") ?? 0),
            discussionUrl: read("hatena:bookmarkCommentListPageUrl"),
          });
        }
        fields = null;
      },
    },
    { xmlMode: true },
  );
  parser.end(xml);
  return items;
}
