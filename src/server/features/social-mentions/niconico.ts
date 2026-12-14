import { z } from "zod";
import type {
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const responseSchema = z.object({
  meta: z.object({ totalCount: z.number() }),
  data: z.array(
    z.object({
      contentId: z.string(),
      title: z.string(),
      viewCounter: z.number(),
      startTime: z.string(),
    }),
  ),
});

/** Their public search API, which is refreshed once a day. */
export async function searchNiconico(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  const search = new URLSearchParams({
    q: query.hostname ?? query.text,
    targets: "title,description,tags",
    fields: "contentId,title,viewCounter,startTime",
    _sort: sort === "popular" ? "-viewCounter" : "-startTime",
    _limit: "50",
    _context: "openseo",
  });
  const response = await fetchSource(
    "Niconico",
    `https://snapshot.search.nicovideo.jp/api/v2/snapshot/video/contents/search?${search}`,
  );
  const { data, meta } = responseSchema.parse(await response.json());
  return {
    total: meta.totalCount,
    notice: null,
    items: data.map((video) => ({
      url: `https://www.nicovideo.jp/watch/${video.contentId}`,
      text: video.title,
      author: null,
      date: video.startTime,
      reactions: video.viewCounter,
      discussionUrl: null,
    })),
  };
}
