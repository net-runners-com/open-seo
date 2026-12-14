import { z } from "zod";

export const trendsSearchSchema = z.object({
  loc: z.coerce.number().int().positive().optional().catch(undefined),
});

export const trendingSearchesInputSchema = z.object({
  projectId: z.string().min(1),
  locationCode: z.number().int().positive(),
});

export type TrendingSearch = {
  keyword: string;
  /** A floor Google rounds to, such as "200+". */
  traffic: string | null;
  startedAt: string | null;
  news: { title: string; url: string; source: string | null }[];
};
