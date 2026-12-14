import assert from "node:assert/strict";
import { openSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BitReader } from "../src/graph/bit-reader.ts";
import {
  parseProperties,
  readSuccessors,
  scanGraph,
} from "../src/graph/bvgraph.ts";
import { ADJACENCY, PROPERTIES, tempDir, writeGraph } from "./graph-fixture.ts";

test("scans and randomly reads copied, interval, residual and empty lists", () => {
  const path = join(tempDir(), "g.graph");
  writeGraph(path);
  const props = parseProperties(PROPERTIES);
  // Tiny chunks force refills in the middle of records.
  const reader = new BitReader(openSync(path, "r"), 4);

  const offsets: number[] = [];
  const degrees: number[] = [];
  const totals = scanGraph(reader, props, (_node, offset, degree) => {
    offsets.push(offset);
    degrees.push(degree);
  });

  assert.deepEqual(
    degrees,
    ADJACENCY.map((list) => list.length),
  );
  assert.deepEqual(totals, {
    arcs: 32,
    copiedArcs: 14,
    intervalisedArcs: 14,
    residualArcs: 4,
  });

  const offsetOf = (node: number) => offsets[node] ?? Number.NaN;
  for (const node of [5, 4, 0, 2, 1, 3]) {
    assert.deepEqual(
      [...readSuccessors(reader, props, offsetOf, node)],
      ADJACENCY[node],
    );
  }
});

test("refuses a graph compressed in a way we do not decode", () => {
  assert.throws(
    () =>
      parseProperties(
        PROPERTIES.replace(
          "compressionflags=",
          "compressionflags=RESIDUALS_GAMMA",
        ),
      ),
    /compressionflags/,
  );
  assert.throws(
    () => parseProperties(PROPERTIES.replace("zetak=3", "zetak=4")),
    /zetak/,
  );
});
