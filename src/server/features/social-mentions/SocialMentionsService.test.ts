import { beforeEach, describe, expect, it, vi } from "vitest";
import { searchSocialMentions } from "./SocialMentionsService";

vi.mock("@/server/lib/r2-cache", () => ({
  buildCacheKey: async () => "key",
  getCached: async () => null,
  setCached: async () => undefined,
}));

const FEED = `<?xml version="1.0"?><rdf:RDF><channel><title>site</title></channel>
<item rdf:about="https://www.a.jp/x"><title>&#x7A0E;&#x7406; &amp; more</title>
<link>https://www.a.jp/x</link><dc:date>2026-12-04T07:00:53Z</dc:date>
<hatena:bookmarkcount>624</hatena:bookmarkcount>
<hatena:bookmarkCommentListPageUrl>https://b.hatena.ne.jp/entry/s/www.a.jp/x</hatena:bookmarkCommentListPageUrl>
</item></rdf:RDF>`;
const EMPTY = "<rdf:RDF><channel><title>site</title></channel></rdf:RDF>";

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const asked = () => fetchMock.mock.calls.map(([url]) => url);

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
  vi.advanceTimersByTime(0);
});

describe("searchSocialMentions", () => {
  it("reads Hatena and tries www. when the bare domain has nothing", async () => {
    fetchMock.mockImplementation(
      async (url) =>
        new Response(url.includes("/site/www.a.jp/") ? FEED : EMPTY),
    );
    const search = searchSocialMentions({
      query: "https://a.jp/",
      source: "hatena",
      sort: "popular",
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await search).toEqual({
      total: null,
      notice: null,
      items: [
        {
          url: "https://www.a.jp/x",
          text: "税理 & more",
          author: null,
          date: "2026-12-04T07:00:53Z",
          reactions: 624,
          discussionUrl: "https://b.hatena.ne.jp/entry/s/www.a.jp/x",
        },
      ],
    });
    expect(asked()).toHaveLength(2);
  });

  it("searches Hatena by text for anything that is not a domain", async () => {
    fetchMock.mockResolvedValue(new Response(EMPTY));
    await searchSocialMentions({
      query: "税理士 おすすめ",
      source: "hatena",
      sort: "recent",
    });
    expect(asked()).toEqual([
      "https://b.hatena.ne.jp/q/%E7%A8%8E%E7%90%86%E5%A3%AB%20%E3%81%8A%E3%81%99%E3%81%99%E3%82%81?mode=rss&sort=recent&target=text",
    ]);
  });

  it("reads the articles of a note tag, and notices when the page changes", async () => {
    const data = `97:["$","$L9c",null,{"initialData":{"notes":[{"id":1,"key":"n16be421c8f96","type":"TextNote","name":"税理士の\\"本音\\"","publishAt":"2026-12-04T19:47:03.000+09:00","user":{"id":2,"key":"d89c","urlname":"masaru65"},"likeCount":276}]}}]`;
    fetchMock.mockResolvedValueOnce(
      new Response(
        `<script>self.__next_f.push([1,${JSON.stringify(data)}])</script>`,
      ),
    );
    const search = { source: "note", sort: "recent" } as const;
    const result = await searchSocialMentions({
      query: "税理士 本音",
      ...search,
    });
    expect(asked()).toEqual([
      `https://note.com/tag/${encodeURIComponent("税理士本音")}?mode=new`,
    ]);
    expect(result.items).toEqual([
      {
        url: "https://note.com/masaru65/n/n16be421c8f96",
        text: '税理士の"本音"',
        author: "masaru65",
        date: "2026-12-04T19:47:03.000+09:00",
        reactions: 276,
        discussionUrl: null,
      },
    ]);
    fetchMock.mockResolvedValueOnce(new Response("<html></html>"));
    await expect(
      searchSocialMentions({ query: "税理士", ...search }),
    ).rejects.toThrow();
  });

  it("finds nothing under a note tag nobody has used", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 404 }));
    const search = {
      query: "unused",
      source: "note",
      sort: "popular",
    } as const;
    expect((await searchSocialMentions(search)).items).toEqual([]);
  });

  it("reads each PR TIMES release once though the page lists it twice", async () => {
    const release = `<article><h3><a href="/main/html/rd/p/17.1.html" class="link-title-item"> A &amp; B </a></h3>
      <time datetime="2026-12-14T19:00:00+0900">37分前</time><a class="link-name-company">Acme</a></article>`;
    fetchMock.mockResolvedValue(
      new Response(
        `<div id="itemThumbnailView">${release}</div><div id="itemListView">${release}</div>`,
      ),
    );
    const result = await searchSocialMentions({
      query: "税理士",
      source: "prtimes",
      sort: "recent",
    });
    expect(result.items).toEqual([
      {
        url: "https://prtimes.jp/main/html/rd/p/17.1.html",
        text: "A & B",
        author: "Acme",
        date: "2026-12-14T19:00:00+0900",
        reactions: null,
        discussionUrl: null,
      },
    ]);
  });

  it("lists the Wikipedia articles that cite a site, once each", async () => {
    const cites = [
      { title: "Cats & dogs", url: "https://www.a.jp/1" },
      { title: "Cats & dogs", url: "https://www.a.jp/2" },
    ];
    fetchMock.mockImplementation(async (url) =>
      Response.json({
        query: { exturlusage: url.startsWith("https://ja.") ? cites : [] },
      }),
    );
    const result = await searchSocialMentions({
      query: "www.a.jp",
      source: "wikipedia",
      sort: "popular",
    });
    expect(asked()[0]).toContain(`euquery=${encodeURIComponent("*.a.jp")}`);
    expect(result).toMatchObject({
      total: 1,
      items: [
        {
          url: "https://ja.wikipedia.org/wiki/Cats_%26_dogs",
          text: "Cats & dogs\nhttps://www.a.jp/1\nhttps://www.a.jp/2",
        },
      ],
    });
  });

  it("links Bluesky posts and asks for links to a domain", async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        hitsTotal: 46,
        posts: [
          {
            uri: "at://did:plc:abc/app.bsky.feed.post/3n4",
            author: { handle: "hiro.bsky.social" },
            record: { text: "hello" },
            indexedAt: "2026-12-13T00:26:32.045Z",
            likeCount: 2,
            repostCount: 1,
          },
        ],
      }),
    );
    const result = await searchSocialMentions({
      query: "a.jp",
      source: "bluesky",
      sort: "recent",
    });
    expect(result.total).toBe(46);
    expect(result.items[0]).toMatchObject({
      url: "https://bsky.app/profile/hiro.bsky.social/post/3n4",
      reactions: 3,
    });
    expect(new URL(asked()[0] ?? "").searchParams.get("domain")).toBe("a.jp");
  });

  it("fails instead of showing nothing when a source is down", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 503 }));
    await expect(
      searchSocialMentions({ query: "x", source: "bluesky", sort: "recent" }),
    ).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });
});
