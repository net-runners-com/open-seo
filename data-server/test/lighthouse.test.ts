import assert from "node:assert/strict";
import { test } from "node:test";
import { createLighthouse } from "../src/lighthouse/lighthouse.ts";

const report = { categories: { seo: { score: 1 } }, audits: {} };

test("runs one check at a time, and a failed one does not stop the next", async () => {
  const running: string[] = [];
  let most = 0;
  const lighthouse = createLighthouse(async (url) => {
    running.push(url);
    most = Math.max(most, running.length);
    await new Promise((done) => setTimeout(done, 5));
    running.pop();
    if (url.includes("broken")) throw new Error("Chrome crashed");
    return report;
  });
  const results = await Promise.allSettled(
    ["https://a.com/", "https://broken.com/", "https://b.com/"].map((url) =>
      lighthouse({ url, for_mobile: true }),
    ),
  );
  assert.deepEqual(
    results.map((result) => result.status),
    ["fulfilled", "rejected", "fulfilled"],
  );
  assert.equal(most, 1);
});

test("a page that did not load is an error, not a report of empty scores", async () => {
  const lighthouse = createLighthouse(async () => ({
    ...report,
    runtimeError: { code: "NO_FCP", message: "The page did not paint" },
  }));
  await assert.rejects(
    lighthouse({ url: "https://a.com/" }),
    /following code: NO_FCP/,
  );
});

test("only opens web pages", async () => {
  const lighthouse = createLighthouse(async () => report);
  await assert.rejects(lighthouse({ url: "file:///etc/passwd" }));
  await assert.rejects(lighthouse({ url: "--output-path=/tmp/x" }));
});
