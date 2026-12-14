import { z } from "zod";
import type {
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const responseSchema = z.object({
  nbHits: z.number(),
  hits: z.array(
    z.object({
      objectID: z.string(),
      title: z.string(),
      url: z.string().nullish(),
      author: z.string(),
      points: z.number().nullish(),
      created_at: z.string(),
    }),
  ),
});

export async function searchHackerNews(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  const search = new URLSearchParams({
    query: query.hostname ?? query.text,
    tags: "story",
    typoTolerance: "false",
    hitsPerPage: "50",
    ...(query.hostname ? { restrictSearchableAttributes: "url" } : {}),
  });
  const path = sort === "popular" ? "search" : "search_by_date";
  const response = await fetchSource(
    "Hacker News",
    `https://hn.algolia.com/api/v1/${path}?${search}`,
  );
  const { hits, nbHits } = responseSchema.parse(await response.json());
  return {
    total: nbHits,
    notice: null,
    items: hits.map((story) => {
      const discussionUrl = `https://news.ycombinator.com/item?id=${story.objectID}`;
      return {
        url: story.url || discussionUrl,
        text: story.title,
        author: story.author,
        date: story.created_at,
        reactions: story.points ?? 0,
        discussionUrl,
      };
    }),
  };
}
