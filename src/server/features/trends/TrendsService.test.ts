import { beforeEach, expect, it, vi } from "vitest";
import { getTrendingSearches } from "./TrendsService";

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

it("reads what is trending in a country, with the news behind it", async () => {
  fetchMock.mockResolvedValue(
    new Response(`<rss><channel><title>Daily Search Trends</title><item>
      <title>帰れマンデー &amp; more</title><ht:approx_traffic>200+</ht:approx_traffic>
      <pubDate>Mon, 14 Dec 2026 02:20:00 -0800</pubDate>
      <ht:news_item><ht:news_item_title>News</ht:news_item_title>
        <ht:news_item_url>https://a.jp/1</ht:news_item_url>
        <ht:news_item_source>A</ht:news_item_source></ht:news_item>
    </item></channel></rss>`),
  );
  expect(await getTrendingSearches(2392)).toEqual([
    {
      keyword: "帰れマンデー & more",
      traffic: "200+",
      startedAt: "2026-12-14T10:20:00.000Z",
      news: [{ title: "News", url: "https://a.jp/1", source: "A" }],
    },
  ]);
  expect(fetchMock.mock.calls[0]?.[0]).toBe(
    "https://trends.google.com/trending/rss?geo=JP",
  );
});
