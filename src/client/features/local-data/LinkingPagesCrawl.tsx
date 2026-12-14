import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import {
  findLinkingPages,
  getLinkingPagesProgress,
} from "@/serverFunctions/localData";

/** Lists that show what the crawl finds. */
const CRAWLED_LISTS = [
  "backlinksRows",
  "backlinksDomainLinks",
  "backlinksTopPages",
];

/** Starts the local crawler on the next referring sites and follows along. */
export function LinkingPagesCrawl({
  projectId,
  domain,
}: {
  projectId: string;
  domain: string;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["linkingPagesProgress", projectId, domain];
  const { data: progress } = useQuery({
    queryKey,
    queryFn: () => getLinkingPagesProgress({ data: { projectId, domain } }),
    refetchInterval: (query) => (query.state.data?.waiting ? 3000 : false),
  });
  const start = useMutation({
    mutationFn: () => findLinkingPages({ data: { projectId, domain } }),
    onSuccess: (started) => queryClient.setQueryData(queryKey, started),
  });

  const isRunning = Boolean(progress?.waiting);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !isRunning) {
      for (const list of CRAWLED_LISTS) {
        void queryClient.invalidateQueries({ queryKey: [list, projectId] });
      }
    }
    wasRunning.current = isRunning;
  }, [isRunning, projectId, queryClient]);

  if (!progress) return null;
  const { waiting, checked, sitesWithLinks, remaining } = progress;
  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={isRunning || start.isPending || remaining === 0}
        onClick={() => start.mutate()}
      >
        {isRunning ? "Finding linking pages…" : "Find linking pages"}
      </button>
      <span className="text-xs text-base-content/70" role="status">
        {isRunning
          ? `${waiting.toLocaleString()} sites to go. `
          : checked === 0
            ? "Visits the next 100 referring sites. "
            : ""}
        {checked > 0
          ? `Links found on ${sitesWithLinks.toLocaleString()} of ${checked.toLocaleString()} sites visited.`
          : ""}
      </span>
      {start.error ? (
        <span className="text-xs text-error">
          {getStandardErrorMessage(start.error)}
        </span>
      ) : null}
    </div>
  );
}
