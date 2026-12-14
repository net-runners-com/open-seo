import assert from "node:assert/strict";
import { test } from "node:test";
import { extractPage } from "../src/crawl/extract-links.ts";
import { parseRobots } from "../src/crawl/robots.ts";

test("robots: our own group wins, then the longest matching rule", () => {
  const robots = parseRobots(`
User-agent: *
Disallow: /
Sitemap: https://a.jp/map.xml

User-agent: Googlebot
User-agent: OpenSEO-LocalCrawler
Crawl-delay: 3
Disallow: /private   # comment
Allow: /private/open
Disallow: /*.pdf$
`);
  const allows = (path: string) => robots.allows(new URL(path, "https://a.jp"));
  assert.equal(allows("/blog"), true);
  assert.equal(allows("/private/x"), false);
  assert.equal(allows("/private/open/x"), true);
  assert.equal(allows("/a.pdf"), false);
  assert.equal(allows("/a.pdf?x=1"), true);
  assert.equal(robots.crawlDelayMs, 3000);
  assert.deepEqual(robots.sitemaps, ["https://a.jp/map.xml"]);

  const everyone = parseRobots("User-agent: *\nDisallow: /wp-admin/\n");
  assert.equal(everyone.allows(new URL("https://a.jp/wp-admin/x")), false);
  assert.equal(everyone.allows(new URL("https://a.jp/")), true);
  assert.equal(parseRobots("").allows(new URL("https://a.jp/")), true);
});

test("finds links to the target and its subdomains, with their attributes", () => {
  const page = extractPage(
    `<base href="https://a.jp/blog/">
     <a href="https://example.com/x?a=1&amp;b=2" rel="nofollow UGC">税理士 <b>なら</b>
       ここ</a>
     <a href="//help.example.com/"><style>.a{width:1px}</style><img src="i.png" alt="ロゴ"></a>
     <a href="https://notexample.com/">no</a>
     <a href="mailto:a@example.com">no</a>
     <a href="../about#team">about</a><a href="/file.zip">zip</a>`,
    "https://a.jp/post",
    "example.com",
  );
  assert.deepEqual(page.links, [
    {
      urlTo: "https://example.com/x?a=1&b=2",
      anchor: "税理士 なら ここ",
      itemType: "anchor",
      rel: ["nofollow", "ugc"],
      dofollow: false,
    },
    {
      urlTo: "https://help.example.com/",
      anchor: "ロゴ",
      itemType: "image",
      rel: [],
      dofollow: true,
    },
  ]);
  assert.deepEqual(page.internal, ["https://a.jp/about"]);
});

test("a page-wide nofollow applies to every link", () => {
  const page = extractPage(
    `<meta name="robots" content="noindex, nofollow"><a href="https://example.com">x</a>`,
    "https://a.jp/",
    "example.com",
  );
  assert.equal(page.links[0]?.dofollow, false);
});
