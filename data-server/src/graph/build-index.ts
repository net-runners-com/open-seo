import {
  closeSync,
  createReadStream,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename } from "node:path";
import { createGunzip } from "node:zlib";
import { BitReader } from "./bit-reader.ts";
import { parseProperties, scanGraph, type ScanTotals } from "./bvgraph.ts";
import { Float64Writer, releaseFiles, writeFully } from "./files.ts";

const TAB = 9;
const NEWLINE = 10;

export type IndexMeta = {
  release: string;
  domains: number;
  links: number;
  maxReferrers: number;
  namesPerBlock: number;
};

/**
 * One pass over a downloaded release. The index counts as finished only if the
 * scan reproduces the counts Common Crawl published with the graph.
 */
export async function buildIndex(
  dir: string,
  { namesPerBlock = 64 } = {},
): Promise<IndexMeta> {
  // Built beside the live index and swapped in at the end, so a failed or
  // interrupted build never costs a working one.
  const files = releaseFiles(dir, "index.building");
  rmSync(files.index, { recursive: true, force: true });
  const props = parseProperties(readFileSync(files.properties, "utf8"));
  mkdirSync(files.index);

  const degrees = new Uint32Array(props.nodes);
  let maxReferrers = 0;
  const graphFd = openSync(files.graph, "r");
  const offsetsFd = openSync(files.offsets, "w");
  const offsets = new Float64Writer(offsetsFd);
  const totals = scanGraph(
    new BitReader(graphFd, 1 << 26),
    props,
    (node, bitOffset, outdegree) => {
      offsets.push(bitOffset);
      degrees[node] = outdegree;
      if (outdegree > maxReferrers) maxReferrers = outdegree;
    },
  );
  offsets.flush();
  closeSync(offsetsFd);
  closeSync(graphFd);
  assertTotals(totals, props);

  const ranks = new Uint8Array(props.nodes);
  const scale = 100 / Math.log1p(maxReferrers);
  for (let node = 0; node < degrees.length; node++) {
    ranks[node] = Math.round(Math.log1p(degrees[node] ?? 0) * scale);
  }
  writeFileSync(files.ranks, ranks);

  await indexNames(files, props.nodes, namesPerBlock);

  const meta: IndexMeta = {
    release: basename(dir),
    domains: props.nodes,
    links: props.arcs,
    maxReferrers,
    namesPerBlock,
  };
  writeFileSync(files.meta, `${JSON.stringify(meta, null, 2)}\n`);
  const live = releaseFiles(dir).index;
  rmSync(live, { recursive: true, force: true });
  renameSync(files.index, live);
  return meta;
}

function assertTotals(actual: ScanTotals, expected: ScanTotals): void {
  for (const key of [
    "arcs",
    "copiedArcs",
    "intervalisedArcs",
    "residualArcs",
  ] as const) {
    if (actual[key] !== expected[key]) {
      throw new Error(
        `Graph check failed: ${key} is ${actual[key]}, published as ${expected[key]}`,
      );
    }
  }
}

/**
 * Turns the `id \t reversed.name \t hosts` list into a plain newline-separated
 * file plus the byte offset of every Nth name. Lookup relies on names being in
 * byte order and ids being line numbers, so both are checked.
 */
async function indexNames(
  files: ReturnType<typeof releaseFiles>,
  nodes: number,
  namesPerBlock: number,
): Promise<void> {
  const namesFd = openSync(files.names, "w");
  const blocksFd = openSync(files.nameBlocks, "w");
  const blocks = new Float64Writer(blocksFd);
  let node = 0;
  let written = 0;
  let previous: Buffer = Buffer.alloc(0);
  let carry: Buffer = Buffer.alloc(0);

  const source = createReadStream(files.vertices, { highWaterMark: 1 << 20 });
  const lines = source.pipe(createGunzip({ chunkSize: 1 << 22 }));
  source.on("error", (error) => lines.destroy(error));
  for await (const chunk of lines as AsyncIterable<Buffer>) {
    const input = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk;
    const output = Buffer.allocUnsafe(input.length);
    let filled = 0;
    let lineStart = 0;
    for (;;) {
      const end = input.indexOf(NEWLINE, lineStart);
      if (end === -1) break;
      let at = lineStart;
      let id = 0;
      for (; input[at] !== TAB; at++) id = id * 10 + (input[at] ?? 0) - 48;
      const nameStart = at + 1;
      const nameEnd = input.indexOf(TAB, nameStart);
      if (id !== node) {
        throw new Error(`Vertex list: expected id ${node}, found ${id}`);
      }
      if (!isAfter(input, nameStart, nameEnd, previous)) {
        throw new Error(`Vertex list is out of order at id ${node}`);
      }
      previous = input.subarray(nameStart, nameEnd);

      if (node % namesPerBlock === 0) blocks.push(written + filled);
      filled += input.copy(output, filled, nameStart, nameEnd);
      output[filled++] = NEWLINE;
      node++;
      lineStart = end + 1;
    }
    carry = input.subarray(lineStart);
    writeFully(namesFd, output.subarray(0, filled));
    written += filled;
  }
  if (node !== nodes) {
    throw new Error(`Vertex list has ${node} names, graph has ${nodes} nodes`);
  }
  // Closing offset, so every block has an end.
  blocks.push(written);
  blocks.flush();
  closeSync(namesFd);
  closeSync(blocksFd);
}

function isAfter(
  input: Buffer,
  start: number,
  end: number,
  previous: Buffer,
): boolean {
  const length = end - start;
  const shared = Math.min(length, previous.length);
  for (let i = 0; i < shared; i++) {
    const difference = (input[start + i] ?? 0) - (previous[i] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return length > previous.length;
}
