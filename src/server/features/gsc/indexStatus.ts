import {
  GscNotConnectedError,
  GscService,
} from "@/server/features/gsc/services/GscService";
import { discoverUrls } from "@/server/lib/audit/discovery";
import {
  normalizeAndValidateStartUrl,
  resolveStartUrlRedirects,
} from "@/server/lib/audit/url-policy";

/** Google allows 2,000 inspections a day per property. */
const MAX_PAGES = 200;

/** The pages the site itself asks Google to index. */
export async function listSitemapPages(projectId: string) {
  const connection = await GscService.getConnection(projectId);
  if (!connection) throw new GscNotConnectedError(projectId);
  const { siteUrl } = connection;
  const startUrl = await resolveStartUrlRedirects(
    await normalizeAndValidateStartUrl(
      siteUrl.startsWith("sc-domain:")
        ? `https://${siteUrl.slice("sc-domain:".length)}`
        : siteUrl,
    ),
  );
  const { urls } = await discoverUrls(new URL(startUrl).origin);
  return {
    total: urls.length,
    // Without a sitemap there is still the home page to ask about.
    pages: urls.length > 0 ? urls.slice(0, MAX_PAGES) : [startUrl],
  };
}

export async function inspectPages(projectId: string, urls: string[]) {
  const { results } = await GscService.inspectUrls({ projectId, urls });
  return results.map(({ url, result, error }) => {
    const status = result?.indexStatusResult;
    return {
      url,
      error: error ?? null,
      isIndexed: status?.verdict === "PASS",
      /** Google's own wording, such as "Crawled - currently not indexed". */
      reason: status?.coverageState ?? null,
      lastCrawled: status?.lastCrawlTime ?? null,
      /** Set when Google files this page under another address. */
      indexedAs:
        status?.googleCanonical && status.googleCanonical !== url
          ? status.googleCanonical
          : null,
      consoleUrl: result?.inspectionResultLink ?? null,
    };
  });
}
