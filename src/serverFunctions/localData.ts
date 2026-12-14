import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  getLocalCrawl,
  getLocalDataStatus,
  getLocalLinkChanges,
  startLocalCrawl,
} from "@/server/lib/dataforseo/local-status";
import {
  requireAuthenticatedContext,
  requireProjectContext,
} from "@/serverFunctions/middleware";

const crawlInputSchema = z.object({
  projectId: z.string().min(1),
  domain: z.string().min(1),
});

export const getLocalData = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(() => getLocalDataStatus());

export const getLinkingPagesProgress = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(crawlInputSchema)
  .handler(({ data }) => getLocalCrawl(data.domain));

export const getLinkChanges = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(crawlInputSchema)
  .handler(({ data }) => getLocalLinkChanges(data.domain));

export const findLinkingPages = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(crawlInputSchema)
  .handler(({ data }) => startLocalCrawl(data.domain));
