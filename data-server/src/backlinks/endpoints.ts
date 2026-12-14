import { z } from "zod";
import type { Crawler } from "../crawl/crawler.ts";
import type { Store, StoredLink } from "../crawl/store.ts";
import type { DomainGraph } from "../graph/domain-graph.ts";
import {
  compileFilters,
  RequestError,
  type Column,
  type Value,
} from "./filters.ts";
import {
  filterReferrers,
  findDomain,
  namesOf,
  sortByName,
  sortByStrength,
  WHOLE_DOMAINS_ONLY,
} from "./referrers.ts";

export type Sources = { graph: DomainGraph; store: Store; crawler: Crawler };

const RECHECK_AFTER_MS = 24 * 60 * 60 * 1000;

const targetSchema = z.object({
  target: z.string().min(1),
  include_subdomains: z.boolean().optional(),
});
const listSchema = targetSchema.extend({
  limit: z.number().int().min(1).max(1000).default(100),
  offset: z.number().int().min(0).nullish(),
  order_by: z.array(z.string()).nullish(),
  filters: z.unknown().optional(),
  mode: z.string().nullish(),
});

const NUMBER: Column = { type: "number", collected: true };
const TEXT: Column = { type: "text", collected: true };
const NO_NUMBER: Column = { type: "number", collected: false };
const NO_TEXT: Column = { type: "text", collected: false };
const NO_SPAM_SCORE: Column = { ...NO_NUMBER, keepsUnknown: "<=" };

const REFERRING_DOMAIN_COLUMNS: Record<string, Column> = {
  domain: TEXT,
  rank: NUMBER,
  backlinks_spam_score: NO_SPAM_SCORE,
  backlinks: NO_NUMBER,
  referring_pages: NO_NUMBER,
  first_seen: NO_TEXT,
  broken_backlinks: NO_NUMBER,
};

const TOP_PAGE_COLUMNS: Record<string, Column> = {
  url: TEXT,
  backlinks: NUMBER,
  referring_domains: NUMBER,
  rank: NO_NUMBER,
  broken_backlinks: NO_NUMBER,
};

/** What can be asked about a link depends on having confirmed any. */
const backlinkColumns = (hasLinks: boolean): Record<string, Column> => ({
  domain_from: TEXT,
  // Unconfirmed rows match on the domain, the only known part of the URL.
  url_from: TEXT,
  domain_from_rank: NUMBER,
  first_seen: { type: "text", collected: hasLinks },
  dofollow: { type: "flag", collected: hasLinks },
  is_lost: { type: "flag", collected: hasLinks, keepsUnknown: "= false" },
  is_broken: { type: "flag", collected: false, keepsUnknown: "= false" },
  backlink_spam_score: NO_SPAM_SCORE,
  rank: NO_NUMBER,
  // OpenSEO sends this for subfolder lookups and shows the count as a total.
  url_to: { ...NO_TEXT, reason: WHOLE_DOMAINS_ONLY },
});

/** Handlers return the single `result` entry of a DataForSEO task. */
export const BACKLINK_ENDPOINTS: Record<
  string,
  (sources: Sources, task: unknown) => Record<string, unknown>
> = {
  "/v3/backlinks/summary/live": ({ graph }, task) => {
    const { domain, node } = findDomain(graph, targetSchema.parse(task));
    return {
      target: domain,
      referring_domains: node === null ? null : graph.referrerCount(node),
      rank: node === null ? null : graph.rank(node),
      // Confirmed links are only those we happened to find; not a total.
      backlinks: null,
      referring_pages: null,
      broken_backlinks: null,
      broken_pages: null,
      backlinks_spam_score: null,
    };
  },

  "/v3/backlinks/referring_domains/live": ({ graph }, task) => {
    const request = listSchema.parse(task);
    const filter = compileFilters(request.filters, REFERRING_DOMAIN_COLUMNS);
    const { field, ascending } = parseOrder(request, REFERRING_DOMAIN_COLUMNS);
    const { domain, node } = findDomain(graph, request);
    if (node === null) return { target: domain, total_count: null, items: [] };

    const kept = filterReferrers(
      graph,
      graph.referrers(node),
      filter,
      ["domain"],
      "rank",
    );
    // Columns we have not collected cannot order anything: strongest first.
    const ordered =
      field === "domain"
        ? sortByName(graph, kept, ascending)
        : sortByStrength(graph, kept, field === "rank" && ascending);
    const start = request.offset ?? 0;
    const page = ordered.slice(start, start + request.limit);
    const names = namesOf(graph, page);
    return {
      target: domain,
      total_count: kept.length,
      items: Array.from(page, (referrer, i) => ({
        domain: names[i],
        rank: graph.rank(referrer),
        backlinks: null,
        referring_pages: null,
        backlinks_spam_score: null,
        first_seen: null,
      })),
    };
  },

  "/v3/backlinks/backlinks/live": listBacklinks,

  // Releases differ too much in size to compare, so there is no trend yet.
  "/v3/backlinks/history/live": ({ graph }, task) => {
    const { domain } = findDomain(graph, targetSchema.parse(task));
    return { target: domain, items: [] };
  },

  "/v3/backlinks/domain_pages_summary/live": ({ graph, store }, task) => {
    const request = listSchema.parse(task);
    const filter = compileFilters(request.filters, TOP_PAGE_COLUMNS);
    const { field, ascending } = parseOrder(request, TOP_PAGE_COLUMNS);
    const { domain } = findDomain(graph, request);

    const linksByPage = new Map<string, StoredLink[]>();
    for (const link of store.links(domain)) {
      if (link.lostAt) continue;
      const page = pageKey(link.urlTo);
      const links = linksByPage.get(page);
      if (links) links.push(link);
      else linksByPage.set(page, [link]);
    }
    if (linksByPage.size === 0) {
      throw new RequestError(
        "Top pages are built from confirmed links, and there are none for this domain yet. Find linking pages first.",
      );
    }
    const key = field === "referring_domains" ? field : "backlinks";
    const direction = field === key && ascending ? 1 : -1;
    const pages = Array.from(linksByPage.values(), (links) => ({
      page: commonestUrl(links),
      backlinks: links.length,
      referring_domains: new Set(links.map((link) => link.domainFrom)).size,
      rank: null,
      broken_backlinks: null,
    }))
      .filter((row) =>
        filter.matches((name) =>
          name === "url"
            ? row.page
            : name === "backlinks" || name === "referring_domains"
              ? row[name]
              : null,
        ),
      )
      .sort((a, b) => direction * (a[key] - b[key]));
    const start = request.offset ?? 0;
    return {
      target: domain,
      total_count: pages.length,
      items: pages.slice(start, start + request.limit),
    };
  },
};

/** http or https, with or without www, is one page to anybody reading this. */
const pageKey = (url: string) =>
  url.replace(/^https?:\/\/(?:www\.)?/, "").replace(/#.*$/, "");

function commonestUrl(links: StoredLink[]): string {
  const counts = new Map<string, number>();
  for (const { urlTo } of links) {
    const url = urlTo.replace(/#.*$/, "");
    counts.set(url, (counts.get(url) ?? 0) + 1);
  }
  let [best = ""] = counts.keys();
  for (const [url, count] of counts) {
    if (count > (counts.get(best) ?? 0)) best = url;
  }
  return best;
}

type ConfirmedRow = { link: StoredLink; strength: number };

/**
 * Confirmed links laid over the graph: a referring domain with links shows
 * them, and one without shows as a bare domain row.
 */
function listBacklinks(
  { graph, store, crawler }: Sources,
  task: unknown,
): Record<string, unknown> {
  const request = listSchema.parse(task);
  const { domain, node } = findDomain(graph, request);
  const links = store.links(domain);
  const columns = backlinkColumns(links.length > 0);
  const filter = compileFilters(request.filters, columns);
  const { field, ascending } = parseOrder(request, columns);
  const grouped = request.mode === "one_per_domain";
  const bySeen = field === "first_seen";
  // Columns we have not collected cannot order anything: strongest first.
  const strengthAscending = field === "domain_from_rank" && ascending;

  const strengths = new Map<string, number>();
  const linkedNodes = new Set<number>();
  for (const { domainFrom } of links) {
    if (strengths.has(domainFrom)) continue;
    const linked = graph.lookup(domainFrom);
    strengths.set(domainFrom, linked === null ? 0 : graph.rank(linked));
    if (linked !== null) linkedNodes.add(linked);
  }

  let confirmed: ConfirmedRow[] = links
    .map((link) => ({ link, strength: strengths.get(link.domainFrom) ?? 0 }))
    .filter((row) => filter.matches((name) => readLink(row, name)));
  if (grouped) confirmed = bestPerDomain(confirmed);

  const seenOn = (row: ConfirmedRow) => row.link.firstSeen.slice(0, 10);
  confirmed.sort((a, b) => {
    const byDay = bySeen
      ? (ascending ? 1 : -1) * seenOn(a).localeCompare(seenOn(b))
      : 0;
    // One crawl finds many links on the same day: strongest first among them.
    return byDay || (strengthAscending ? 1 : -1) * (a.strength - b.strength);
  });

  const candidates = candidateReferrers(graph, node, request.filters);
  const unlinked =
    linkedNodes.size === 0
      ? candidates
      : candidates.filter((referrer) => !linkedNodes.has(referrer));
  const bare = sortByStrength(
    graph,
    filterReferrers(
      graph,
      unlinked,
      filter,
      ["domain_from", "url_from"],
      "domain_from_rank",
    ),
    strengthAscending,
  );

  const confirmedFirst = (row: ConfirmedRow, referrer: number) => {
    if (bySeen) return true;
    const difference = row.strength - graph.rank(referrer);
    return strengthAscending ? difference <= 0 : difference >= 0;
  };
  const page = mergePage(
    confirmed,
    bare,
    confirmedFirst,
    request.offset ?? 0,
    request.limit,
  );

  const staleBefore = new Date(Date.now() - RECHECK_AFTER_MS).toISOString();
  crawler.recheck(
    domain,
    page.flatMap((row) =>
      typeof row !== "number" && row.link.lastChecked < staleBefore
        ? [row.link.urlFrom]
        : [],
    ),
  );

  const bareOnPage = page.filter((row) => typeof row === "number");
  const names = namesOf(graph, Uint32Array.from(bareOnPage));
  const nameOf = new Map(bareOnPage.map((referrer, i) => [referrer, names[i]]));
  const total = confirmed.length + bare.length;
  // Ungrouped, the total would pass for the number of links. Filtered by what
  // a link is like, it would count unchecked domains as not matching.
  const isPartial =
    (!grouped && total > 0) ||
    ["url_from", "dofollow", "first_seen"].some((name) =>
      filter.fields.has(name),
    );
  return {
    target: domain,
    total_count: node === null || isPartial ? null : total,
    items: page.map((row) =>
      typeof row === "number"
        ? describeDomain(nameOf.get(row) ?? "", graph.rank(row))
        : describeLink(row),
    ),
  };
}

/** Expanding one domain must not read the names of all the others. */
function candidateReferrers(
  graph: DomainGraph,
  node: number | null,
  filters: unknown,
): Uint32Array {
  if (node === null) return new Uint32Array();
  const referrers = graph.referrers(node);
  const clauses = Array.isArray(filters) ? filters : [];
  // Joined with "or", a clause does not narrow the whole expression.
  if (clauses.includes("or")) return referrers;
  const exact = clauses.find(
    (clause) =>
      Array.isArray(clause) && clause[0] === "domain_from" && clause[1] === "=",
  );
  if (!exact) return referrers;
  const only = graph.lookup(String(exact[2]));
  return referrers.filter((referrer) => referrer === only);
}

function readLink({ link, strength }: ConfirmedRow, field: string): Value {
  switch (field) {
    case "domain_from":
      return link.domainFrom;
    case "url_from":
      return link.urlFrom;
    case "domain_from_rank":
      return strength;
    case "first_seen":
      return link.firstSeen;
    case "dofollow":
      return link.dofollow;
    case "is_lost":
      return link.lostAt !== null;
    default:
      return null;
  }
}

/** A live link speaks for its domain before a lost one, then a followed one. */
function bestPerDomain(rows: ConfirmedRow[]): ConfirmedRow[] {
  const score = ({ link }: ConfirmedRow) =>
    (link.lostAt === null ? 2 : 0) + (link.dofollow ? 1 : 0);
  const best = new Map<string, ConfirmedRow>();
  for (const row of rows) {
    const current = best.get(row.link.domainFrom);
    if (!current || score(row) > score(current)) {
      best.set(row.link.domainFrom, row);
    }
  }
  return [...best.values()];
}

/** One page out of two lists that are each already in order. */
function mergePage(
  confirmed: ConfirmedRow[],
  bare: Uint32Array,
  confirmedFirst: (row: ConfirmedRow, referrer: number) => boolean,
  offset: number,
  limit: number,
): (ConfirmedRow | number)[] {
  const page: (ConfirmedRow | number)[] = [];
  let i = 0;
  let j = 0;
  while (i + j < offset + limit) {
    const row = confirmed[i];
    const referrer = bare[j];
    if (row === undefined && referrer === undefined) break;
    const takeConfirmed =
      row !== undefined &&
      (referrer === undefined || confirmedFirst(row, referrer));
    const next = takeConfirmed ? row : referrer;
    if (i + j >= offset && next !== undefined) page.push(next);
    if (takeConfirmed) i++;
    else j++;
  }
  return page;
}

const describeLink = ({ link, strength }: ConfirmedRow) => ({
  domain_from: link.domainFrom,
  domain_from_rank: strength,
  url_from: link.urlFrom,
  url_to: link.urlTo,
  anchor: link.anchor,
  item_type: link.itemType,
  rel_attributes: link.rel,
  dofollow: link.dofollow,
  is_lost: link.lostAt !== null,
  is_broken: null,
  rank: null,
  backlink_spam_score: null,
  first_seen: link.firstSeen,
  last_visited: link.lastChecked,
  lost_date: link.lostAt,
});

const describeDomain = (domain: string, strength: number) => ({
  domain_from: domain,
  domain_from_rank: strength,
  url_from: null,
  url_to: null,
  anchor: null,
  dofollow: null,
  is_lost: null,
  is_broken: null,
  rank: null,
  backlink_spam_score: null,
  first_seen: null,
});

function parseOrder(
  request: z.infer<typeof listSchema>,
  columns: Record<string, Column>,
): { field: string; ascending: boolean } {
  const [field = "", direction] = request.order_by?.[0]?.split(",") ?? [];
  if (field && !columns[field]) {
    throw new RequestError(`Unsupported sort: ${field}`);
  }
  return { field, ascending: direction !== "desc" };
}
