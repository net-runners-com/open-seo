import { z } from "zod";
import { dataforseoGet, dataforseoPost } from "@/server/lib/dataforseo/core";
import { AppError } from "@/server/lib/errors";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";

const statusSchema = z.object({
  backlinks: z.object({
    release: z.string(),
    domains: z.number(),
    links: z.number(),
  }),
});

const crawlSchema = z.object({
  /** Sites queued or being visited right now. */
  waiting: z.number(),
  checked: z.number(),
  sitesWithLinks: z.number(),
  links: z.number(),
  /** Referring domains not visited within the last month. */
  remaining: z.number(),
});

const changedDomainsSchema = z
  .object({
    total: z.number(),
    items: z.array(z.object({ domain: z.string(), rank: z.number() })),
  })
  .nullable();
const linkChangesSchema = z
  .object({
    since: z.string(),
    until: z.string(),
    gained: changedDomainsSchema,
    lost: changedDomainsSchema,
  })
  .nullable();

const relatedSearchesSchema = z.object({
  items: z.array(z.object({ keyword: z.string(), impressions: z.number() })),
});

/** True when DATAFORSEO_BASE_URL points at our own data-server/. */
export async function usesLocalData(): Promise<boolean> {
  return Boolean(await getOptionalEnvValue("DATAFORSEO_BASE_URL"));
}

/** For text readers (MCP), who never see the notice on the Backlinks page. */
export const LOCAL_BACKLINKS_NOTE =
  "Local data: referring domains from a Common Crawl release, weeks to months old, always including subdomains. Linking pages are only those found so far by the local crawler. Rank is an estimate from referring-domain counts and is the default order. Empty or ? values have not been collected; they are not zero.";

/** Null when OpenSEO talks to DataForSEO itself. */
export async function getLocalDataStatus() {
  if (!(await usesLocalData())) return null;
  try {
    const status = statusSchema.parse(await dataforseoGet("/local/status"));
    return { reachable: true as const, ...status };
  } catch (error) {
    console.warn("local-data.status-failed", error);
    return { reachable: false as const };
  }
}

export async function getLocalCrawl(domain: string) {
  await assertLocalData();
  const query = new URLSearchParams({ target: domain });
  return crawlSchema.parse(await dataforseoGet(`/local/crawl?${query}`));
}

/** Null until the data server has an earlier release to compare with. */
export async function getLocalLinkChanges(domain: string) {
  await assertLocalData();
  const query = new URLSearchParams({ target: domain });
  return linkChangesSchema.parse(
    await dataforseoGet(`/local/changes?${query}`),
  );
}

/** Searches related to a keyword, counted by Bing over 30 days. */
export async function searchLocalKeywords(task: {
  keyword: string;
  country: string;
  language: string;
  limit: number;
}) {
  await assertLocalData();
  return relatedSearchesSchema.parse(
    await dataforseoPost("/local/keywords", [task]),
  );
}

/** Visits the next batch of referring sites from this machine. */
export async function startLocalCrawl(domain: string) {
  await assertLocalData();
  return crawlSchema.parse(
    await dataforseoPost("/local/crawl", [{ target: domain }]),
  );
}

/** These paths do not exist at DataForSEO, so never send them there. */
async function assertLocalData(): Promise<void> {
  if (await usesLocalData()) return;
  throw new AppError(
    "VALIDATION_ERROR",
    "Finding linking pages needs the local data server",
  );
}
