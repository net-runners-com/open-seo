import { buildCacheKey, getCached, setCached } from "@/server/lib/r2-cache";
import { isValidDomainHost, parseResearchTarget } from "@/shared/researchScope";
import {
  socialMentionsResultSchema,
  type SocialMentionsResult,
  type SocialSort,
  type SocialSource,
} from "@/types/schemas/social-mentions";
import { searchBluesky } from "./bluesky";
import { searchHatena } from "./hatena";
import { searchNote } from "./note";
import { searchQiita } from "./qiita";
import { searchYoutube } from "./youtube";

const CACHE_SECONDS = 15 * 60;

export type SocialQuery = { text: string; hostname: string | null };

const SEARCHES = {
  hatena: searchHatena,
  note: searchNote,
  bluesky: searchBluesky,
  youtube: searchYoutube,
  qiita: searchQiita,
};

export async function searchSocialMentions(input: {
  query: string;
  source: SocialSource;
  sort: SocialSort;
}): Promise<SocialMentionsResult> {
  const cacheKey = await buildCacheKey("social-mentions", input);
  const cached = socialMentionsResultSchema.safeParse(
    await getCached(cacheKey),
  );
  if (cached.success) return cached.data;

  const query = { text: input.query, hostname: readHostname(input.query) };
  const result = await SEARCHES[input.source](query, input.sort);
  // A notice goes away once the setting it asks for is made.
  if (!result.notice) await setCached(cacheKey, result, CACHE_SECONDS);
  return result;
}

/** Null when the search is for words rather than for links to a site. */
function readHostname(text: string): string | null {
  if (/\s/.test(text)) return null;
  const parsed = parseResearchTarget(text);
  if (!parsed.ok) return null;
  const { urlHostname } = parsed.target;
  return isValidDomainHost(urlHostname) ? urlHostname : null;
}
