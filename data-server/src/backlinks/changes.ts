import { z } from "zod";
import type { Store } from "../crawl/store.ts";
import type { DomainGraph } from "../graph/domain-graph.ts";
import {
  assertNameable,
  findDomain,
  namesOf,
  sortByStrength,
} from "./referrers.ts";

const LISTED = 100;

const requestSchema = z.object({ target: z.string().min(1) });

type Comparison = {
  graph: DomainGraph;
  previous: DomainGraph | null;
  store: Store;
};

/**
 * Referring domains that only one of two releases has. A release misses pages
 * it did not crawl, so this says what was seen, not what happened.
 */
export function linkChanges(
  { graph, previous, store }: Comparison,
  input: unknown,
) {
  if (!previous) return null;
  const request = requestSchema.parse(input);
  const { domain, node } = findDomain(graph, request);
  const releases = { since: previous.release, until: graph.release };
  const before = previous.lookup(domain);
  if (node === null || before === null) {
    return { ...releases, gained: null, lost: null };
  }

  const now = readReferrers(graph, node);
  const then = readReferrers(previous, before);
  // The crawler may have opened a page the newer release missed.
  const live = new Set(
    store
      .links(domain)
      .filter((link) => link.lostAt === null)
      .map((link) => link.domainFrom),
  );
  return {
    ...releases,
    gained: strongest(graph, now, (name) => then.names.has(name)),
    lost: strongest(
      previous,
      then,
      (name) => now.names.has(name) || live.has(name),
    ),
  };
}

type Referrers = { nodes: Uint32Array; names: Set<string> };

function readReferrers(graph: DomainGraph, node: number): Referrers {
  assertNameable(graph.referrerCount(node));
  const nodes = graph.referrers(node);
  return { nodes, names: new Set(graph.names(nodes)) };
}

/** Sets keep their order, so the n-th name belongs to the n-th node. */
function strongest(
  graph: DomainGraph,
  { nodes, names }: Referrers,
  skip: (name: string) => boolean,
) {
  const kept: number[] = [];
  let i = 0;
  for (const name of names) {
    const node = nodes[i++];
    if (node !== undefined && !skip(name)) kept.push(node);
  }
  const top = sortByStrength(graph, Uint32Array.from(kept), false).slice(
    0,
    LISTED,
  );
  const topNames = namesOf(graph, top);
  return {
    total: kept.length,
    items: Array.from(top, (node, n) => ({
      domain: topNames[n] ?? "",
      rank: graph.rank(node),
    })),
  };
}
