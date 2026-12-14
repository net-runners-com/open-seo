import assert from "node:assert/strict";
import { test } from "node:test";
import { createKeywordSearch } from "../src/keywords/bing.ts";

const KEY = "secret-key";
const task = { keyword: "内装工事", country: "jp", language: "ja" };
const counted = (Query: string | null, Impressions: number) => ({
  Query,
  Impressions,
  BroadImpressions: Impressions,
});
/** Bing answers the keyword itself and its related searches separately. */
const answer = (related: unknown, own: unknown = related, status = 200) => {
  const asked: URL[] = [];
  const search = createKeywordSearch(KEY, async (url) => {
    asked.push(url);
    const body = url.pathname.endsWith("/GetKeyword") ? own : related;
    return new Response(JSON.stringify(body), { status });
  });
  return { asked, search };
};

test("lists the keyword, then searches that contain it, then the rest", async () => {
  const { asked, search } = answer(
    {
      d: [
        counted("グーグル", 878684),
        counted("越谷 内装 工事", 12),
        counted("内装工事 費用", 90),
        counted("リフォーム", 700),
      ],
    },
    { d: counted("内装工事", 50) },
  );
  const { items } = await search(task);
  assert.deepEqual(items, [
    { keyword: "内装工事", impressions: 50 },
    { keyword: "内装工事 費用", impressions: 90 },
    { keyword: "越谷 内装 工事", impressions: 12 },
    { keyword: "グーグル", impressions: 878684 },
    { keyword: "リフォーム", impressions: 700 },
  ]);
  assert.equal(asked[0]?.searchParams.get("country"), "jp");
  assert.equal(asked[0]?.searchParams.get("language"), "ja-JP");
});

test("a keyword Bing never saw gives an empty list", async () => {
  const { search } = answer({ d: [] }, { d: counted(null, 0) });
  assert.deepEqual((await search(task)).items, []);
});

test("a refusal says why without giving away the key", async () => {
  const { search } = answer(
    { ErrorCode: 3, Message: `ERROR!!! InvalidApiKey ${KEY}` },
    undefined,
    400,
  );
  await assert.rejects(search(task), (error: Error) => {
    assert.match(error.message, /InvalidApiKey/);
    assert.doesNotMatch(error.message, /secret-key/);
    return true;
  });
});

test("says which setting is missing", async () => {
  const search = createKeywordSearch(undefined);
  await assert.rejects(search(task), /BING_WEBMASTER_API_KEY/);
});
