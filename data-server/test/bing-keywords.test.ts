import assert from "node:assert/strict";
import { test } from "node:test";
import { createKeywordSearch } from "../src/keywords/bing.ts";

const KEY = "secret-key";
const task = { keyword: "内装工事", country: "jp", language: "ja" };
const answer = (body: unknown, status = 200) => {
  const asked: URL[] = [];
  const search = createKeywordSearch(KEY, async (url) => {
    asked.push(url);
    return new Response(JSON.stringify(body), { status });
  });
  return { asked, search };
};

test("lists related searches, most searched first, in the asked market", async () => {
  const { asked, search } = answer({
    d: [
      { Query: "内装工事 越谷", Impressions: 12, BroadImpressions: 40 },
      { Query: "内装工事 費用", Impressions: 90, BroadImpressions: 200 },
    ],
  });
  const { items } = await search(task);
  assert.deepEqual(items, [
    { keyword: "内装工事 費用", impressions: 90 },
    { keyword: "内装工事 越谷", impressions: 12 },
  ]);
  assert.equal(asked[0]?.searchParams.get("country"), "jp");
  assert.equal(asked[0]?.searchParams.get("language"), "ja-JP");
});

test("a refusal says why without giving away the key", async () => {
  const { search } = answer(
    { ErrorCode: 3, Message: `ERROR!!! InvalidApiKey ${KEY}` },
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
