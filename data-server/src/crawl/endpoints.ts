import { z } from "zod";
import type { Sources } from "../backlinks/endpoints.ts";
import type { DomainGraph } from "../graph/domain-graph.ts";
import { findDomain, namesOf } from "../backlinks/referrers.ts";

const REVISIT_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * Above this are sites like YouTube, where 30 requests will not turn up the
 * one page that links here. They go last.
 */
const GIANT_STRENGTH = 60;

const progressSchema = z.object({ target: z.string().min(1) });
const startSchema = progressSchema.extend({
  limit: z.number().int().min(1).max(500).default(100),
});

/** Queues the referring sites most likely to give up their linking page. */
export function startCrawl(sources: Sources, input: unknown) {
  const { target, limit } = startSchema.parse(input);
  const { graph, store, crawler } = sources;
  const { domain, node } = findDomain(graph, { target });
  if (node !== null) {
    const tried = store.sites(domain);
    const triedNames = new Set(tried.map((site) => site.domain));
    // Nothing tried can crowd out `limit` new sites from this many.
    const best = bestSites(graph, node, limit + tried.length);
    const unseen = namesOf(graph, best).filter((name) => !triedNames.has(name));
    const due = tried.filter((site) => !isRecent(site));
    crawler.crawl(
      domain,
      [...unseen, ...due.map((site) => site.domain)].slice(0, limit),
    );
  }
  return crawlProgress(sources, { target });
}

export function crawlProgress(sources: Sources, input: unknown) {
  const { target } = progressSchema.parse(input);
  const { graph, store } = sources;
  const { domain, node } = findDomain(graph, { target });
  const referring = node === null ? 0 : graph.referrerCount(node);
  const recent = store.sites(domain).filter(isRecent).length;
  return {
    ...store.progress(domain),
    /** Referring domains not looked at within the last month. */
    remaining: Math.max(0, referring - recent),
  };
}

const isRecent = ({ crawledAt }: { crawledAt: string | null }) =>
  crawledAt === null || Date.parse(crawledAt) > Date.now() - REVISIT_AFTER_MS;

/**
 * Ordinary sites strongest first, then giants weakest first. A domain can have
 * 18 million referrers, so this counts them by strength instead of sorting.
 */
function bestSites(
  graph: DomainGraph,
  node: number,
  limit: number,
): Uint32Array {
  const placeOf = (site: number) => {
    const strength = graph.rank(site);
    return strength <= GIANT_STRENGTH ? GIANT_STRENGTH - strength : strength;
  };
  const referrers = graph.referrers(node);
  const sizes = new Uint32Array(101);
  for (const site of referrers) {
    const place = placeOf(site);
    sizes[place] = (sizes[place] ?? 0) + 1;
  }
  let last = 0;
  for (let total = sizes[0] ?? 0; total < limit && last < 100; last++) {
    total += sizes[last + 1] ?? 0;
  }
  const places: number[][] = Array.from({ length: last + 1 }, () => []);
  for (const site of referrers) {
    const place = places[placeOf(site)];
    if (place && place.length < limit) place.push(site);
  }
  return Uint32Array.from(places.flat().slice(0, limit));
}
