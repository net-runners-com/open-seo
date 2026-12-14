import { parse } from "tldts";
import type { DomainGraph } from "../graph/domain-graph.ts";
import { RequestError, type RowFilter } from "./filters.ts";

/** Reading a million names takes about four seconds and blocks the server. */
const MAX_NAMED_REFERRERS = 1_000_000;
const NAME_BATCH = 50_000;

export const WHOLE_DOMAINS_ONLY =
  "Local backlink data covers whole domains only, not pages or subfolders. Look up the whole domain.";

/** The graph only knows registered domains; never answer for something else. */
export function findDomain(
  graph: DomainGraph,
  request: { target: string; include_subdomains?: boolean | undefined },
): { domain: string; node: number | null } {
  if (request.target.includes("/")) throw new RequestError(WHOLE_DOMAINS_ONLY);
  if (request.include_subdomains === false) {
    throw new RequestError(
      "Local backlink data cannot leave out subdomains. Switch the scope to Subdomains.",
    );
  }
  const host = request.target.toLowerCase();
  const { domain } = parse(host);
  if (domain && domain !== host) {
    throw new RequestError(
      parse(host, { allowPrivateDomains: true }).isPrivate
        ? `Local backlink data cannot separate ${host} from the other sites on ${domain}.`
        : `Local backlink data covers whole domains only. Look up ${domain} instead of ${host}.`,
    );
  }
  return { domain: host, node: graph.lookup(host) };
}

/** Refuses work that would hold the names of millions of domains. */
export function assertNameable(count: number): void {
  if (count <= MAX_NAMED_REFERRERS) return;
  throw new RequestError(
    `This domain has ${count.toLocaleString("en")} referring domains, too many to filter or sort by name.`,
  );
}

/** `nameFields` are the filter fields that hold the domain name here. */
export function filterReferrers(
  graph: DomainGraph,
  referrers: Uint32Array,
  filter: RowFilter,
  nameFields: string[],
  strengthField: string,
): Uint32Array {
  if (filter.fields.size === 0 && filter.matches(() => null)) return referrers;
  const needsName = nameFields.some((field) => filter.fields.has(field));
  if (needsName) assertNameable(referrers.length);

  let node = 0;
  let name: string | null = null;
  const read = (field: string) => {
    if (field === strengthField) return graph.rank(node);
    return nameFields.includes(field) ? name : null;
  };
  const kept = new Uint32Array(referrers.length);
  let count = 0;
  for (let start = 0; start < referrers.length; start += NAME_BATCH) {
    const batch = referrers.subarray(start, start + NAME_BATCH);
    const names = needsName ? graph.names(batch) : [];
    for (let i = 0; i < batch.length; i++) {
      node = batch[i] ?? 0;
      name = names[i] ?? null;
      if (filter.matches(read)) kept[count++] = node;
    }
  }
  return kept.subarray(0, count);
}

/** Counting sort: strengths are whole numbers from 0 to 100. */
export function sortByStrength(
  graph: DomainGraph,
  nodes: Uint32Array,
  ascending: boolean,
): Uint32Array {
  const slotOf = (node: number) =>
    ascending ? graph.rank(node) : 100 - graph.rank(node);
  const next = new Uint32Array(102);
  for (const node of nodes) {
    const slot = slotOf(node) + 1;
    next[slot] = (next[slot] ?? 0) + 1;
  }
  for (let i = 1; i < next.length; i++) {
    next[i] = (next[i] ?? 0) + (next[i - 1] ?? 0);
  }
  const sorted = new Uint32Array(nodes.length);
  for (const node of nodes) {
    const slot = slotOf(node);
    const at = next[slot] ?? 0;
    sorted[at] = node;
    next[slot] = at + 1;
  }
  return sorted;
}

export function sortByName(
  graph: DomainGraph,
  nodes: Uint32Array,
  ascending: boolean,
): Uint32Array {
  assertNameable(nodes.length);
  const names = graph.names(nodes);
  const sign = ascending ? 1 : -1;
  const order = Uint32Array.from(names.keys()).sort((a, b) =>
    (names[a] ?? "") < (names[b] ?? "") ? -sign : sign,
  );
  return order.map((i) => nodes[i] ?? 0);
}

/** Names in the order given; `graph.names` itself wants ascending ids. */
export function namesOf(graph: DomainGraph, nodes: Uint32Array): string[] {
  const ascending = nodes.slice().sort();
  const names = graph.names(ascending);
  const nameOf = new Map(Array.from(ascending, (node, i) => [node, names[i]]));
  return Array.from(nodes, (node) => nameOf.get(node) ?? "");
}
