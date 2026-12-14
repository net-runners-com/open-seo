import { DomUtils, parseDocument } from "htmlparser2";
import type { SocialMentionsResult } from "@/types/schemas/social-mentions";
import type { SocialQuery } from "./SocialMentionsService";
import { fetchSource } from "./fetchSource";

const BASE_URL = "https://prtimes.jp";

/** Press releases under a keyword, which only come newest first. */
export async function searchPrTimes(
  query: SocialQuery,
): Promise<SocialMentionsResult> {
  if (query.hostname !== null) {
    return {
      items: [],
      total: null,
      notice: "PR TIMES can only be searched by words, not by domain.",
    };
  }
  const response = await fetchSource(
    "PR TIMES",
    `${BASE_URL}/topics/keywords/${encodeURIComponent(query.text)}`,
    { allowNotFound: true },
  );
  // A keyword no release carries has no page.
  if (response.status === 404) return { items: [], total: null, notice: null };

  // The page holds the same releases twice, as thumbnails and as a list.
  const list = DomUtils.getElementById(
    "itemThumbnailView",
    parseDocument(await response.text()),
  );
  if (!list) throw new Error("PR TIMES changed its keyword page");
  const items = DomUtils.getElementsByTagName("article", list).flatMap(
    (article) => {
      const byClass = (name: string) =>
        DomUtils.getElementsByClassName(name, article)[0];
      const link = byClass("link-title-item");
      const href = link?.attribs.href;
      if (!link || !href) return [];
      const company = byClass("link-name-company");
      const [time] = DomUtils.getElementsByTagName("time", article);
      return {
        url: new URL(href, BASE_URL).href,
        text: DomUtils.textContent(link).trim(),
        author: company ? DomUtils.textContent(company).trim() : null,
        date: time?.attribs.datetime ?? null,
        reactions: null,
        discussionUrl: null,
      };
    },
  );
  return { items, total: null, notice: null };
}
