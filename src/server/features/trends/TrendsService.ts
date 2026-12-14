import { DomUtils, parseDocument } from "htmlparser2";
import { fetchSource } from "@/server/features/social-mentions/fetchSource";
import { getIsoCountryCode } from "@/shared/keyword-locations";
import type { TrendingSearch } from "@/types/schemas/trends";

type Element = ReturnType<typeof DomUtils.getElementsByTagName>[number];

/** Google's own feed of its "Trending now" page: the latest ten searches. */
export async function getTrendingSearches(
  locationCode: number,
): Promise<TrendingSearch[]> {
  const country = getIsoCountryCode(locationCode).toUpperCase();
  const response = await fetchSource(
    "Google Trends",
    `https://trends.google.com/trending/rss?geo=${country}`,
  );
  const feed = parseDocument(await response.text(), { xmlMode: true });
  return DomUtils.getElementsByTagName("item", feed).flatMap((item) => {
    const keyword = read(item, "title");
    if (!keyword) return [];
    const published = new Date(read(item, "pubDate") ?? NaN);
    return {
      keyword,
      traffic: read(item, "ht:approx_traffic"),
      startedAt: Number.isNaN(published.getTime())
        ? null
        : published.toISOString(),
      news: DomUtils.getElementsByTagName("ht:news_item", item).flatMap(
        (article) => {
          const title = read(article, "ht:news_item_title");
          const url = read(article, "ht:news_item_url");
          if (!title || !url) return [];
          return { title, url, source: read(article, "ht:news_item_source") };
        },
      ),
    };
  });
}

function read(parent: Element, name: string): string | null {
  const [element] = DomUtils.getElementsByTagName(name, parent);
  return element ? DomUtils.textContent(element).trim() || null : null;
}
