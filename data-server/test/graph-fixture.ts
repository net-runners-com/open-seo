import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const binary = (value: number, width: number) =>
  width === 0 ? "" : value.toString(2).padStart(width, "0");
const unary = (n: number) => "0".repeat(n) + "1";

export function gamma(n: number): string {
  const width = Math.floor(Math.log2(n + 1));
  return unary(width) + binary(n + 1 - 2 ** width, width);
}

/** Zeta code with k = 3, written from the definition: minimal binary in [0, 7·8^h). */
export function zeta3(n: number): string {
  const value = n + 1;
  const h = Math.floor(Math.floor(Math.log2(value)) / 3);
  const left = 8 ** h;
  const offset = value - left;
  const width = 3 * h + 3;
  const short = 2 ** width - 7 * left;
  return (
    unary(h) +
    (offset < short ? binary(offset, width - 1) : binary(offset + short, width))
  );
}

const signed = (n: number) => (n >= 0 ? 2 * n : -2 * n - 1);

/** Adjacency lists covering copying, intervals, residuals and empty nodes. */
export const ADJACENCY = [
  [1, 2, 3, 4, 5, 9],
  [],
  [1, 3, 4, 5, 7, 30],
  [1, 3, 4, 5, 9],
  [0, 1, 3, 4, 5, 9],
  [10, 11, 12, 13, 20, 21, 22, 23, 24],
];

const RECORDS = [
  // Interval 1..5, residual 9.
  [gamma(6), unary(0), gamma(1), gamma(signed(1)), gamma(1), zeta3(signed(9))],
  [gamma(0)],
  // Copies 1 and 3..5 from node 0 (odd block count: the tail is skipped).
  [
    ...[gamma(6), unary(2), gamma(3), gamma(1), gamma(0), gamma(2)],
    ...[gamma(0), zeta3(signed(5)), zeta3(22)],
  ],
  // Copies 1 and everything after 2 (even block count: the tail is copied).
  [gamma(5), unary(3), gamma(2), gamma(1), gamma(0)],
  // Copies node 3 whole, which itself copies node 0.
  [gamma(6), unary(1), gamma(0), gamma(0), zeta3(signed(-4))],
  // Two intervals, no residuals.
  [
    ...[gamma(9), unary(0), gamma(2), gamma(signed(5)), gamma(0)],
    ...[gamma(5), gamma(1)],
  ],
];

export const PROPERTIES = `#BVGraph properties
nodes=6
arcs=32
copiedarcs=14
intervalisedarcs=14
residualarcs=4
compressionflags=
minintervallength=4
windowsize=7
zetak=3
`;

export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "openseo-graph-"));
}

export function writeGraph(path: string): void {
  // Nodes past the hand-written six link to nothing.
  const bits = RECORDS.flat().join("") + gamma(0).repeat(64);
  const bytes = bits.match(/.{1,8}/g) ?? [];
  writeFileSync(
    path,
    Buffer.from(bytes.map((byte) => parseInt(byte.padEnd(8, "0"), 2))),
  );
}

const RELEASE = "cc-main-test";

/** A release folder as Common Crawl ships it, before indexing. */
export function writeRelease(domains: string[]): string {
  const dir = join(tempDir(), RELEASE);
  mkdirSync(dir);
  const file = (suffix: string) => join(dir, `${RELEASE}-domain${suffix}`);
  writeGraph(file("-t.graph"));
  writeFileSync(
    file("-t.properties"),
    PROPERTIES.replace("nodes=6", `nodes=${domains.length}`),
  );
  writeFileSync(
    file("-vertices.txt.gz"),
    gzipSync(
      domains
        .map(
          (domain, id) =>
            `${id}\t${domain.split(".").reverse().join(".")}\t1\n`,
        )
        .join(""),
    ),
  );
  return dir;
}

/** 31 domains, so every node id the fixture graph mentions has a name. */
export const DOMAINS = [
  "example.ca",
  ...Array.from({ length: 27 }, (_, i) => `site${10 + i}.com`),
  // Suffixes people register under also appear as domains in the real graph.
  "github.io",
  "co.jp",
  "example.jp",
];
