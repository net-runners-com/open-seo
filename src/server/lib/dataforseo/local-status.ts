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

/** Null when OpenSEO talks to DataForSEO itself. */
export async function getLocalDataStatus() {
  if (!(await getOptionalEnvValue("DATAFORSEO_BASE_URL"))) return null;
  return statusSchema.parse(await dataforseoGet("/local/status"));
}
