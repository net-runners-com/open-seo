import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { buildIndex } from "../src/graph/build-index.ts";
import { openDomainGraph } from "../src/graph/domain-graph.ts";
import { DOMAINS, writeRelease } from "./graph-fixture.ts";

test("finds a domain and names the domains linking to it", async () => {
  const dir = writeRelease(DOMAINS);
  await buildIndex(dir, { namesPerBlock: 4 });
  const graph = openDomainGraph(dir);

  // First, last, and both sides of a block boundary.
  for (const id of [0, 3, 4, 7, 8, 29, 30]) {
    assert.equal(graph.lookup(DOMAINS[id] ?? ""), id);
  }
  assert.equal(graph.lookup("missing.com"), null);
  assert.equal(graph.lookup("zzz.zz"), null);
  assert.equal(graph.lookup("aaa.aa"), null);

  const referrers = graph.referrers(2);
  assert.deepEqual([...referrers], [1, 3, 4, 5, 7, 30]);
  assert.equal(graph.referrerCount(2), 6);
  assert.deepEqual(
    graph.names(referrers),
    [1, 3, 4, 5, 7, 30].map((id) => DOMAINS[id]),
  );
  // Strength is relative to the most-linked domain (node 5, nine referrers).
  assert.equal(graph.rank(5), 100);
  assert.equal(graph.rank(1), 0);
  assert.equal(graph.rank(0), Math.round((100 * Math.log(7)) / Math.log(10)));
  assert.equal(graph.domains, 31);
  assert.equal(graph.links, 32);
});

test("will not open a release whose index never finished", async () => {
  const dir = writeRelease(DOMAINS);
  await buildIndex(dir);
  rmSync(join(dir, "index", "meta.json"));
  assert.throws(() => openDomainGraph(dir), /build:graph/);
});

test("a failed rebuild leaves the working index alone", async () => {
  const dir = writeRelease(DOMAINS);
  await buildIndex(dir);
  const open = openDomainGraph(dir);
  writeFileSync(join(dir, `${basename(dir)}-domain-vertices.txt.gz`), "broken");
  await assert.rejects(buildIndex(dir));
  assert.equal(open.lookup("example.jp"), 30);
  assert.equal(openDomainGraph(dir).lookup("example.jp"), 30);
});

test("rejects a graph that does not match its published counts", async () => {
  // The graph has records for 31 nodes; claiming 5 drops nine arcs.
  const dir = writeRelease(DOMAINS.slice(0, 5));
  await assert.rejects(buildIndex(dir), /arcs/);
});

test("rejects a name list that is out of order", async () => {
  const dir = writeRelease([...DOMAINS].reverse());
  await assert.rejects(buildIndex(dir), /order/);
});
