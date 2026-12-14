import { z } from "zod";
import type {
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const FLIGHT_CHUNK = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
const ARTICLE =
  /"key":"(n[0-9a-f]{12})","type":"[^"]*","name":("(?:[^"\\]|\\.)*"),"publishAt":"([^"]+)".{0,1500}?"urlname":"([^"]+)".{0,1500}?"likeCount":(\d+)/g;

/**
 * Articles under a hashtag. note's robots.txt closes its search page and its
 * API to everyone but search engines; tag pages are open.
 */
export async function searchNote(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  if (query.hostname !== null) {
    return {
      items: [],
      total: null,
      notice: "note can only be searched by words, not by domain.",
    };
  }
  const tag = encodeURIComponent(query.text.replace(/[\s#＃]+/g, ""));
  const mode = sort === "recent" ? "?mode=new" : "";
  const response = await fetchSource(
    "note",
    `https://note.com/tag/${tag}${mode}`,
    { allowNotFound: true },
  );
  // A tag nobody has used has no page.
  if (response.status === 404) return { items: [], total: null, notice: null };
  const page = readFlightData(await response.text());
  // Without this marker the page has changed, which is not "no articles".
  if (!page.includes('"initialData":{"notes":[')) {
    throw new Error("note changed its tag page");
  }
  const articles = new Map(
    Array.from(page.matchAll(ARTICLE), ([, key, name, date, user, likes]) => [
      key,
      {
        url: `https://note.com/${user}/n/${key}`,
        text: z
          .string()
          .parse(JSON.parse(name ?? '""'))
          .trim(),
        author: user ?? null,
        date: date ?? null,
        reactions: Number(likes),
        discussionUrl: null,
      },
    ]),
  );
  return { items: [...articles.values()], total: null, notice: null };
}

/** The page carries its data as strings of JSON for React to pick up. */
function readFlightData(html: string): string {
  return Array.from(html.matchAll(FLIGHT_CHUNK), ([, chunk]) =>
    z.string().parse(JSON.parse(chunk ?? '""')),
  ).join("");
}
