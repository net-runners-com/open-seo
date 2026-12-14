import { z } from "zod";
import type { DomainGraph } from "../graph/domain-graph.ts";
import {
  compileFilters,
  RequestError,
  type Column,
  type RowFilter,
} from "./filters.ts";

const targetSchema = z.object({ target: z.string().min(1) });
const listSchema = targetSchema.extend({
  limit: z.number().int().min(1).max(1000).default(100),
  offset: z.number().int().min(0).nullish(),
  order_by: z.array(z.string()).nullish(),
  filters: z.unknown().optional(),
  mode: z.string().nullish(),
});
type ListRequest = z.infer<typeof listSchema>;

const SPAM: Column = { kind: "unless-bad", operator: "<=" };
const HIDE_IF_TRUE: Column = {
  kind: "unless-bad",
  operator: "=",
  value: false,
};
const MISSING: Column = { kind: "missing" };

const REFERRING_DOMAIN_COLUMNS: Record<string, Column> = {
  domain: { kind: "domain" },
  rank: { kind: "strength" },
  backlinks_spam_score: SPAM,
  backlinks: MISSING,
  referring_pages: MISSING,
  first_seen: MISSING,
  broken_backlinks: MISSING,
};

const BACKLINK_COLUMNS: Record<string, Column> = {
  domain_from: { kind: "domain" },
  // Only the domain part of the source URL is known, so terms match that.
  url_from: { kind: "domain" },
  domain_from_rank: { kind: "strength" },
  backlink_spam_score: SPAM,
  is_lost: HIDE_IF_TRUE,
  is_broken: HIDE_IF_TRUE,
  rank: MISSING,
  dofollow: MISSING,
  url_to: MISSING,
  first_seen: MISSING,
};

/** Beyond this, holding every name in memory to sort or scan is not worth it. */
const MAX_NAMED_REFERRERS = 3_000_000;
const NAME_BATCH = 50_000;

/** Handlers return the single `result` entry of a DataForSEO task. */
export const BACKLINK_ENDPOINTS: Record<
  string,
  (graph: DomainGraph, task: unknown) => Record<string, unknown>
> = {
  "/v3/backlinks/summary/live": (graph, task) => {
    const { target } = targetSchema.parse(task);
    const node = findDomain(graph, target);
    return {
      target,
      referring_domains: node === null ? null : graph.referrers(node).length,
      rank: node === null ? null : graph.rank(node),
      backlinks: null,
      referring_pages: null,
      broken_backlinks: null,
      broken_pages: null,
      backlinks_spam_score: null,
    };
  },

  "/v3/backlinks/referring_domains/live": (graph, task) => {
    const request = listSchema.parse(task);
    const page = listReferrers(graph, request, REFERRING_DOMAIN_COLUMNS);
    return {
      target: request.target,
      total_count: page.total,
      items: page.rows.map(({ domain, strength }) => ({
        domain,
        rank: strength,
        backlinks: null,
        referring_pages: null,
        backlinks_spam_score: null,
        first_seen: null,
      })),
    };
  },

  "/v3/backlinks/backlinks/live": (graph, task) => {
    const request = listSchema.parse(task);
    const page = listReferrers(graph, request, BACKLINK_COLUMNS);
    return {
      target: request.target,
      // One row per domain is all we have; the number of links is unknown.
      total_count: request.mode === "one_per_domain" ? page.total : null,
      items: page.rows.map(({ domain, strength }) => ({
        domain_from: domain,
        domain_from_rank: strength,
        url_from: null,
        url_to: null,
        anchor: null,
        dofollow: null,
        rank: null,
        backlink_spam_score: null,
        first_seen: null,
      })),
    };
  },

  // Releases differ too much in size to compare, so there is no trend yet.
  "/v3/backlinks/history/live": (graph, task) => {
    const { target } = targetSchema.parse(task);
    findDomain(graph, target);
    return { target, items: [] };
  },

  "/v3/backlinks/domain_pages_summary/live": () => {
    throw new RequestError(
      "Top pages are not available from local data yet. They need the linking pages to be crawled.",
    );
  },
};

/** The graph only knows registered domains; never answer for something else. */
function findDomain(graph: DomainGraph, target: string): number | null {
  if (target.includes("/")) {
    throw new RequestError(
      "Page and subfolder targets are not supported by the local data server yet. Look up the whole domain.",
    );
  }
  const domain = target.toLowerCase();
  const node = graph.lookup(domain);
  if (node !== null) return node;
  const labels = domain.split(".");
  for (let i = 1; i < labels.length - 1; i++) {
    const parent = labels.slice(i).join(".");
    if (graph.lookup(parent) !== null) {
      throw new RequestError(
        `Local backlink data covers whole domains only. Look up ${parent} instead of ${domain}.`,
      );
    }
  }
  return null;
}

type ReferrerPage = {
  rows: { domain: string; strength: number }[];
  total: number | null;
};

function listReferrers(
  graph: DomainGraph,
  request: ListRequest,
  columns: Record<string, Column>,
): ReferrerPage {
  const filter = compileFilters(request.filters, columns);
  const nameOrder = parseNameOrder(request.order_by, columns);
  const node = findDomain(graph, request.target);
  if (node === null) return { rows: [], total: null };

  const referrers = graph.referrers(node);
  if (
    (filter.needsName || nameOrder) &&
    referrers.length > MAX_NAMED_REFERRERS
  ) {
    throw new RequestError(
      `${request.target} has ${referrers.length} referring domains, too many to filter or sort by name`,
    );
  }
  const kept = filterReferrers(graph, referrers, filter);
  const offset = request.offset ?? 0;
  const ordered = nameOrder
    ? sortByName(graph, kept, nameOrder)
    : sortByStrength(graph, kept);
  return {
    rows: describe(graph, ordered.slice(offset, offset + request.limit)),
    total: kept.length,
  };
}

/** Null means strongest first, which also stands in for uncollected columns. */
function parseNameOrder(
  orderBy: string[] | null | undefined,
  columns: Record<string, Column>,
): "asc" | "desc" | null {
  const [field = "", direction] = orderBy?.[0]?.split(",") ?? [];
  if (field && !columns[field]) {
    throw new RequestError(`Unsupported sort: ${field}`);
  }
  if (columns[field]?.kind !== "domain") return null;
  return direction === "desc" ? "desc" : "asc";
}

function filterReferrers(
  graph: DomainGraph,
  referrers: Uint32Array,
  filter: RowFilter,
): Uint32Array {
  if (!filter.needsName) {
    return referrers.filter((node) => filter.matches("", graph.rank(node)));
  }
  const kept = new Uint32Array(referrers.length);
  let count = 0;
  for (let start = 0; start < referrers.length; start += NAME_BATCH) {
    const batch = referrers.subarray(start, start + NAME_BATCH);
    const names = graph.names(batch);
    for (const [i, node] of batch.entries()) {
      if (filter.matches(names[i] ?? "", graph.rank(node))) {
        kept[count++] = node;
      }
    }
  }
  return kept.subarray(0, count);
}

/** Counting sort: strengths are whole numbers from 0 to 100. */
function sortByStrength(graph: DomainGraph, nodes: Uint32Array): Uint32Array {
  const next = new Uint32Array(102);
  for (const node of nodes) {
    const slot = 101 - graph.rank(node);
    next[slot] = (next[slot] ?? 0) + 1;
  }
  for (let i = 1; i < next.length; i++) {
    next[i] = (next[i] ?? 0) + (next[i - 1] ?? 0);
  }
  const sorted = new Uint32Array(nodes.length);
  for (const node of nodes) {
    const slot = 100 - graph.rank(node);
    const at = next[slot] ?? 0;
    sorted[at] = node;
    next[slot] = at + 1;
  }
  return sorted;
}

function sortByName(
  graph: DomainGraph,
  nodes: Uint32Array,
  direction: "asc" | "desc",
): Uint32Array {
  const names = graph.names(nodes);
  const sign = direction === "asc" ? 1 : -1;
  const order = Uint32Array.from(names.keys()).sort((a, b) =>
    (names[a] ?? "") < (names[b] ?? "") ? -sign : sign,
  );
  return order.map((i) => nodes[i] ?? 0);
}

function describe(graph: DomainGraph, nodes: Uint32Array) {
  // `names` reads the list front to back, so it wants ascending ids.
  const ascending = nodes.slice().sort();
  const names = graph.names(ascending);
  const nameOf = new Map(Array.from(ascending, (node, i) => [node, names[i]]));
  return Array.from(nodes, (node) => ({
    domain: nameOf.get(node) ?? "",
    strength: graph.rank(node),
  }));
}
