import { z } from "zod";
import type {
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const SEARCH_URL = "https://api.bsky.app/xrpc/app.bsky.feed.searchPosts";

const responseSchema = z.object({
  hitsTotal: z.number().optional(),
  posts: z.array(
    z.object({
      uri: z.string(),
      author: z.object({ handle: z.string() }),
      record: z.object({ text: z.string().default("") }),
      indexedAt: z.string(),
      likeCount: z.number().default(0),
      repostCount: z.number().default(0),
    }),
  ),
});

/** Public posts that link to a site, or that contain some text. */
export async function searchBluesky(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  const search = new URLSearchParams({
    ...(query.hostname === null
      ? { q: query.text }
      : { q: "*", domain: query.hostname }),
    sort: sort === "popular" ? "top" : "latest",
    limit: "50",
  });
  const response = await fetchSource("Bluesky", `${SEARCH_URL}?${search}`);
  const { posts, hitsTotal } = responseSchema.parse(await response.json());
  return {
    total: hitsTotal ?? null,
    notice: null,
    items: posts.map((post) => ({
      url: `https://bsky.app/profile/${post.author.handle}/post/${post.uri.split("/").at(-1)}`,
      text: post.record.text,
      author: post.author.handle,
      date: post.indexedAt,
      reactions: post.likeCount + post.repostCount,
      discussionUrl: null,
    })),
  };
}
