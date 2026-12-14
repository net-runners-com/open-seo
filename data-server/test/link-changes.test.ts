import assert from "node:assert/strict";
import { before, test } from "node:test";
import { linkChanges } from "../src/backlinks/changes.ts";
import { openStore } from "../src/crawl/store.ts";
import { buildIndex } from "../src/graph/build-index.ts";
import {
  openDomainGraph,
  type DomainGraph,
} from "../src/graph/domain-graph.ts";
import { DOMAINS, writeRelease } from "./graph-fixture.ts";

const open = async (domains: string[]) => {
  const dir = writeRelease(domains);
  await buildIndex(dir);
  return openDomainGraph(dir);
};
let graph: DomainGraph;
let previous: DomainGraph;

before(async () => {
  graph = await open(DOMAINS);
  // The same links, but site120 stood where site12 does now.
  previous = await open(
    DOMAINS.map((name) => (name === "site12.com" ? "site120.com" : name)),
  );
});

const changes = (target: string, store = openStore(":memory:")) =>
  linkChanges({ graph, previous, store }, { target });

test("lists the domains that only one of the two releases has", () => {
  const { gained, lost } = changes("site11.com") ?? {};
  assert.equal(gained?.total, 1);
  assert.equal(gained?.items[0]?.domain, "site12.com");
  assert.equal(lost?.total, 1);
  assert.equal(lost?.items[0]?.domain, "site120.com");
});

test("a site the earlier release never met has no history, not all new links", () => {
  const result = changes("site12.com");
  assert.equal(result?.gained, null);
  assert.equal(result?.lost, null);
});

test("says nothing without an earlier release", () => {
  const store = openStore(":memory:");
  assert.equal(
    linkChanges({ graph, previous: null, store }, { target: "site11.com" }),
    null,
  );
});
