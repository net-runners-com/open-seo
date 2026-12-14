import { existsSync, openSync, readFileSync, statSync } from "node:fs";
import { z } from "zod";
import { BitReader } from "./bit-reader.ts";
import { parseProperties, readSuccessors } from "./bvgraph.ts";
import { readFully, releaseFiles } from "./files.ts";

const metaSchema = z.object({
  release: z.string(),
  domains: z.number(),
  links: z.number(),
  namesPerBlock: z.number(),
});

export type DomainGraph = {
  release: string;
  domains: number;
  links: number;
  /** Null when the domain is not in this release, which is not "no links". */
  lookup(domain: string): number | null;
  /** Ids of the domains linking to `node`, ascending. Shared: do not modify. */
  referrers(node: number): Uint32Array;
  /** Their number, without reading a list that can hold millions. */
  referrerCount(node: number): number;
  /** 0-100, log scale of how many domains link to it. Our estimate. */
  rank(node: number): number;
  /** `nodes` must be ascending. */
  names(nodes: Uint32Array): string[];
};

const reverseLabels = (name: string) => name.split(".").reverse().join(".");

export function openDomainGraph(dir: string): DomainGraph {
  const files = releaseFiles(dir);
  if (!existsSync(files.meta)) {
    throw new Error(
      `No finished index in ${dir}. Run: npm --prefix data-server run build:graph`,
    );
  }
  const meta = metaSchema.parse(JSON.parse(readFileSync(files.meta, "utf8")));
  const props = parseProperties(readFileSync(files.properties, "utf8"));
  const reader = new BitReader(openSync(files.graph, "r"), 1 << 16);
  const offsetsFd = openSync(files.offsets, "r");
  const namesFd = openSync(files.names, "r");
  const ranks = readFileSync(files.ranks);
  const blockBytes = readFully(
    openSync(files.nameBlocks, "r"),
    statSync(files.nameBlocks).size,
    0,
  );
  const blocks = new Float64Array(blockBytes.buffer);

  const offsetOf = (node: number) =>
    readFully(offsetsFd, 8, node * 8).readDoubleLE();

  const readBlock = (block: number): string[] => {
    const start = blocks[block] ?? 0;
    const end = blocks[block + 1] ?? start;
    // Names are ASCII (IDNs arrive as punycode), so latin1 keeps byte order.
    return readFully(namesFd, end - start - 1, start)
      .toString("latin1")
      .split("\n");
  };

  /** Paging and starting a crawl ask for the same long list again. */
  let latest: { node: number; referrers: Uint32Array } | null = null;

  return {
    release: meta.release,
    domains: meta.domains,
    links: meta.links,
    lookup(domain) {
      const wanted = reverseLabels(domain);
      let low = 0;
      let high = blocks.length - 2;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if ((readBlock(middle)[0] ?? "") <= wanted) low = middle;
        else high = middle - 1;
      }
      const at = readBlock(low).indexOf(wanted);
      return at === -1 ? null : low * meta.namesPerBlock + at;
    },
    referrers(node) {
      if (latest?.node !== node) {
        const referrers = readSuccessors(reader, props, offsetOf, node);
        latest = { node, referrers };
      }
      return latest.referrers;
    },
    referrerCount(node) {
      // Every record starts with the length of its list.
      reader.seek(offsetOf(node));
      return reader.gamma();
    },
    rank: (node) => ranks[node] ?? 0,
    names(nodes) {
      const result: string[] = [];
      let loaded = -1;
      let names: string[] = [];
      for (const node of nodes) {
        const block = Math.floor(node / meta.namesPerBlock);
        if (block !== loaded) {
          names = readBlock(block);
          loaded = block;
        }
        result.push(reverseLabels(names[node % meta.namesPerBlock] ?? ""));
      }
      return result;
    },
  };
}
