import { z } from "zod";

export const SOCIAL_SOURCES = [
  "hatena",
  "note",
  "bluesky",
  "prtimes",
  "wikipedia",
  "youtube",
  "niconico",
  "qiita",
  "hackernews",
  "mastodon",
] as const;
export type SocialSource = (typeof SOCIAL_SOURCES)[number];

export const SOCIAL_SORTS = ["popular", "recent"] as const;
export type SocialSort = (typeof SOCIAL_SORTS)[number];

/** Keeps a search shareable through the URL. */
export const socialMentionsSearchSchema = z.object({
  q: z.string().optional().catch(undefined),
  sort: z.enum(SOCIAL_SORTS).optional().catch(undefined),
});

export const socialMentionsInputSchema = z.object({
  projectId: z.string().min(1),
  query: z.string().trim().min(1).max(200),
  source: z.enum(SOCIAL_SOURCES),
  sort: z.enum(SOCIAL_SORTS),
});

const socialMentionSchema = z.object({
  /** The bookmarked page, or the post. */
  url: z.string(),
  text: z.string(),
  author: z.string().nullable(),
  date: z.string().nullable(),
  /** Bookmarks, likes or views, whichever the source counts. */
  reactions: z.number().nullable(),
  discussionUrl: z.string().nullable(),
});
export type SocialMention = z.infer<typeof socialMentionSchema>;

export const socialMentionsResultSchema = z.object({
  items: z.array(socialMentionSchema),
  /** Null when the source does not say how many there are. */
  total: z.number().nullable(),
  /** Why a source could not be asked, when that is not a failure. */
  notice: z.string().nullable(),
});
export type SocialMentionsResult = z.infer<typeof socialMentionsResultSchema>;
