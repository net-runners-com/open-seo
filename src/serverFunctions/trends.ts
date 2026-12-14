import { createServerFn } from "@tanstack/react-start";
import { getTrendingSearches as fetchTrendingSearches } from "@/server/features/trends/TrendsService";
import { requireProjectContext } from "@/serverFunctions/middleware";
import { trendingSearchesInputSchema } from "@/types/schemas/trends";

export const getTrendingSearches = createServerFn({ method: "POST" })
  .middleware(requireProjectContext)
  .validator(trendingSearchesInputSchema)
  .handler(({ data }) => fetchTrendingSearches(data.locationCode));
