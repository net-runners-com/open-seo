import assert from "node:assert/strict";
import { test } from "node:test";
import { localFinderUrl, serpUrl } from "../src/google/urls.ts";
import type { SerpRequest } from "../src/types.ts";

const request: SerpRequest = {
  keyword: "税理士 C++ & 費用",
  locationCode: 1009309,
  locationName: "Shinjuku City,Tokyo,Japan",
  languageCode: "ja",
  device: "desktop",
};

test("serpUrl keeps Japanese, symbols and location", () => {
  const url = new URL(serpUrl(request, 2));
  assert.equal(url.searchParams.get("q"), "税理士 C++ & 費用");
  assert.equal(url.searchParams.get("start"), "20");
  assert.equal(url.searchParams.get("hl"), "ja");
  assert.match(url.searchParams.get("uule") ?? "", /^w\+/);
});

test("uule decodes back to the canonical location name", () => {
  const uule = new URL(serpUrl(request, 0)).searchParams.get("uule") ?? "";
  const decoded = Buffer.from(uule.slice(2), "base64url");
  assert.equal(
    decoded.subarray(6).toString("utf8"),
    "Shinjuku City,Tokyo,Japan",
  );
});

test("localFinderUrl asks for the local results tab", () => {
  const url = new URL(localFinderUrl(request));
  assert.equal(url.searchParams.get("tbm"), "lcl");
});
