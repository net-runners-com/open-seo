import { z } from "zod";
import { dataforseoGet } from "@/server/lib/dataforseo/core";
import { getOptionalEnvValue } from "@/server/lib/runtime-env";

const statusSchema = z.object({
  backlinks: z.object({
    release: z.string(),
    domains: z.number(),
    links: z.number(),
  }),
});

/** True when DATAFORSEO_BASE_URL points at our own data-server/. */
export async function usesLocalData(): Promise<boolean> {
  return Boolean(await getOptionalEnvValue("DATAFORSEO_BASE_URL"));
}

/** For text readers (MCP), who never see the notice on the Backlinks page. */
export const LOCAL_BACKLINKS_NOTE =
  "Local data: referring domains from a Common Crawl release, weeks to months old, always including subdomains. Rank is an estimate from referring-domain counts and is the default order. Empty or ? values have not been collected; they are not zero.";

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
