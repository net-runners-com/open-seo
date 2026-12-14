import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { chunk, sortBy } from "remeda";
import { PageLink } from "@/client/features/search-performance/OpportunityTables";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  getSitemapPages,
  inspectSitePages,
} from "@/serverFunctions/searchPerformance";
import { INSPECTION_BATCH_SIZE } from "@/types/schemas/search-performance";

type Inspection = Awaited<ReturnType<typeof inspectSitePages>>[number];

/** Asks Google, page by page, whether the sitemap's pages are in its index. */
export function IndexStatusPanel({ projectId }: { projectId: string }) {
  const [results, setResults] = useState<Inspection[]>([]);
  const sitemap = useQuery({
    queryKey: ["sitemapPages", projectId],
    queryFn: () => getSitemapPages({ data: { projectId } }),
    staleTime: 10 * 60_000,
  });
  const inspect = useMutation({
    mutationFn: async (pages: string[]) => {
      setResults([]);
      for (const urls of chunk(pages, INSPECTION_BATCH_SIZE)) {
        const batch = await inspectSitePages({ data: { projectId, urls } });
        setResults((done) => [...done, ...batch]);
      }
    },
  });

  if (sitemap.isPending) {
    return (
      <p className="p-6 text-sm text-base-content/60">Reading the sitemap…</p>
    );
  }
  const error = sitemap.error ?? inspect.error;
  const { pages, total } = sitemap.data ?? { pages: [], total: 0 };
  const missing = results.filter((row) => !row.isIndexed && !row.error).length;

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={inspect.isPending || pages.length === 0}
          onClick={() => inspect.mutate(pages)}
        >
          {inspect.isPending
            ? `Checking ${results.length} of ${pages.length}…`
            : `Check ${pages.length} ${pages.length === 1 ? "page" : "pages"}`}
        </button>
        <p className="min-w-0 flex-1 text-sm text-base-content/60">
          {results.length > 0
            ? `Not in Google's index: ${missing} of ${results.length} checked.`
            : total === 0
              ? "No sitemap found, so only the home page can be checked. Add a sitemap.xml to help Google find the rest."
              : `A page that Google has not indexed cannot rank. ${total > pages.length ? `The sitemap lists ${total.toLocaleString()} pages; this checks the first ${pages.length}.` : "This checks every page in the sitemap, about a second each."}`}
        </p>
      </div>
      {error ? (
        <p className="text-sm text-error">{getStandardErrorMessage(error)}</p>
      ) : null}
      {results.length > 0 ? (
        <ul className="max-h-[32rem] divide-y divide-base-200 overflow-y-auto text-sm">
          {sortBy(results, (row) => row.isIndexed).map((row) => (
            <InspectedPage key={row.url} row={row} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function InspectedPage({ row }: { row: Inspection }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
      <span
        className={`badge badge-sm ${row.error ? "badge-ghost" : row.isIndexed ? "badge-success" : "badge-warning"}`}
      >
        {row.error ? "Not checked" : row.isIndexed ? "Indexed" : "Not indexed"}
      </span>
      <PageLink url={row.url} />
      <span className="min-w-0 flex-1 text-base-content/60">
        {row.error ?? row.reason}
        {row.lastCrawled
          ? `, last crawled ${new Date(row.lastCrawled).toLocaleDateString()}`
          : ""}
        {row.indexedAs ? `. Google uses ${row.indexedAs} instead` : ""}
      </span>
      {row.consoleUrl ? (
        <a
          href={row.consoleUrl}
          target="_blank"
          rel="noreferrer"
          className="link link-primary shrink-0"
        >
          Open in Search Console
        </a>
      ) : null}
    </li>
  );
}
