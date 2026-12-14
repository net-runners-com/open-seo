import { z } from "zod";
import type {
  SocialMentionsResult,
  SocialSort,
} from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const responseSchema = z.array(
  z.object({
    url: z.string(),
    title: z.string(),
    created_at: z.string(),
    likes_count: z.number(),
    user: z.object({ id: z.string() }),
  }),
);

export async function searchQiita(
  query: SocialQuery,
  sort: SocialSort,
): Promise<SocialMentionsResult> {
  // Results only come newest first, so "popular" asks for articles people
  // saved and orders those.
  const text = query.hostname ?? query.text;
  const search = new URLSearchParams({
    query: sort === "popular" ? `${text} stocks:>=5` : text,
    per_page: "50",
  });
  const response = await fetchSource(
    "Qiita",
    `https://qiita.com/api/v2/items?${search}`,
  );
  const items = responseSchema.parse(await response.json()).map((item) => ({
    url: item.url,
    text: item.title,
    author: item.user.id,
    date: item.created_at,
    reactions: item.likes_count,
    discussionUrl: null,
  }));
  if (sort === "popular") items.sort((a, b) => b.reactions - a.reactions);
  const total = Number(response.headers.get("Total-Count") ?? NaN);
  return {
    items,
    total: Number.isNaN(total) ? null : total,
    notice: null,
  };
}
