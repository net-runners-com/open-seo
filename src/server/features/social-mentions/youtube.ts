import { z } from "zod";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";
import type {
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const API_URL = "https://www.googleapis.com/youtube/v3";

const searchSchema = z.object({
  items: z.array(z.object({ id: z.object({ videoId: z.string() }) })),
});
const videosSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      snippet: z.object({
        title: z.string(),
        channelTitle: z.string(),
        publishedAt: z.string(),
      }),
      statistics: z.object({ viewCount: z.coerce.number().default(0) }),
    }),
  ),
});

export async function searchYoutube(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  const key = await getOptionalEnvValue("YOUTUBE_API_KEY");
  if (!key) {
    return {
      items: [],
      total: null,
      notice:
        "Set YOUTUBE_API_KEY to search YouTube. A key for the YouTube Data API v3 is free in the Google Cloud Console.",
    };
  }
  const search = new URLSearchParams({
    part: "id",
    type: "video",
    maxResults: "25",
    q: query.hostname ?? query.text,
    order: sort === "popular" ? "viewCount" : "date",
    key,
  });
  const found = searchSchema.parse(
    await (await fetchSource("YouTube", `${API_URL}/search?${search}`)).json(),
  );
  if (found.items.length === 0) return { items: [], total: null, notice: null };

  // Search results leave out view counts.
  const details = new URLSearchParams({
    part: "snippet,statistics",
    id: found.items.map((item) => item.id.videoId).join(","),
    key,
  });
  const videos = videosSchema.parse(
    await (await fetchSource("YouTube", `${API_URL}/videos?${details}`)).json(),
  );
  return {
    total: null,
    notice: null,
    items: videos.items.map(({ id, snippet, statistics }) => ({
      url: `https://www.youtube.com/watch?v=${id}`,
      text: snippet.title,
      author: snippet.channelTitle,
      date: snippet.publishedAt,
      reactions: statistics.viewCount,
      discussionUrl: null,
    })),
  };
}
