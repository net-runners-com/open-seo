import { DomUtils, parseDocument } from "htmlparser2";
import { z } from "zod";
import type {
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const responseSchema = z.array(
  z.object({
    uri: z.string(),
    url: z.string().nullable(),
    content: z.string(),
    created_at: z.string(),
    favourites_count: z.number(),
    reblogs_count: z.number(),
    account: z.object({ acct: z.string() }),
  }),
);

/** Posts under a hashtag; searching their text needs an account. */
export async function searchMastodon(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  if (query.hostname !== null) {
    return {
      items: [],
      total: null,
      notice: "Mastodon can only be searched by words, not by domain.",
    };
  }
  const tag = encodeURIComponent(query.text.replace(/[\s#＃]+/g, ""));
  const response = await fetchSource(
    "Mastodon",
    `https://mastodon.social/api/v1/timelines/tag/${tag}?limit=40`,
  );
  const items = responseSchema.parse(await response.json()).map((post) => ({
    url: post.url ?? post.uri,
    text: DomUtils.textContent(parseDocument(post.content)).trim(),
    author: post.account.acct,
    date: post.created_at,
    reactions: post.favourites_count + post.reblogs_count,
    discussionUrl: null,
  }));
  if (sort === "popular") items.sort((a, b) => b.reactions - a.reactions);
  return { items, total: null, notice: null };
}
