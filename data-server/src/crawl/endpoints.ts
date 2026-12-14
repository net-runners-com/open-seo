import { z } from "zod";
import type { Sources } from "../backlinks/endpoints.ts";
import { findDomain, namesOf, sortByStrength } from "../backlinks/referrers.ts";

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
    const visited = new Set(
      Array.from(recentSites(sources, domain), (site) => graph.lookup(site)),
    );
    const fresh = graph.referrers(node).filter((site) => !visited.has(site));
    const ordinary = fresh.filter((site) => graph.rank(site) <= GIANT_STRENGTH);
    const giant = fresh.filter((site) => graph.rank(site) > GIANT_STRENGTH);
    const next = Uint32Array.from([
      ...sortByStrength(graph, ordinary, false).subarray(0, limit),
      ...sortByStrength(graph, giant, true).subarray(0, limit),
    ]).subarray(0, limit);
    crawler.crawl(domain, namesOf(graph, next));
  }
  return crawlProgress(sources, { target });
}

export function crawlProgress(sources: Sources, input: unknown) {
  const { target } = progressSchema.parse(input);
  const { graph, store } = sources;
  const { domain, node } = findDomain(graph, { target });
  const referring = node === null ? 0 : graph.referrers(node).length;
  return {
    ...store.progress(domain),
    /** Referring domains not looked at within the last month. */
    remaining: Math.max(0, referring - recentSites(sources, domain).size),
  };
}

const recentSites = ({ store }: Sources, domain: string) =>
  store.sitesSince(domain, new Date(Date.now() - REVISIT_AFTER_MS));
