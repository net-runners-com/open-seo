import { useQuery } from "@tanstack/react-query";
import { getLocalData } from "@/serverFunctions/localData";
import { LinkChanges } from "./LinkChanges";
import { LinkingPagesCrawl } from "./LinkingPagesCrawl";

/** Says what the numbers are when they come from data-server/, not DataForSEO. */
export function LocalBacklinksNotice({
  projectId,
  domain,
}: {
  projectId: string;
  /** Set once the lookup has found referring domains to visit. */
  domain: string | null;
}) {
  const { data } = useQuery({
    queryKey: ["localData"],
    queryFn: () => getLocalData(),
    staleTime: 60_000,
  });

  if (!data) return null;
  if (!data.reachable) {
    return (
      <div className="alert alert-warning text-sm">
        <span>
          The local data server did not answer. Start it with{" "}
          <code>npm --prefix data-server start</code>, and check that
          DATAFORSEO_API_KEY matches its token.
        </span>
      </div>
    );
  }

  const { release, domains } = data.backlinks;
  return (
    <>
      <div className="alert flex-wrap text-sm">
        <span className="min-w-0 flex-1 basis-96">
          <strong>Local data.</strong> Which domains link to a site, from Common
          Crawl {release} ({domains.toLocaleString()} domains). Subdomains are
          always included. Rank is our estimate from the number of referring
          domains. Confirmed links come first, then domains by rank, and top
          pages count confirmed links only. Anything shown as “-” has not been
          collected yet.
        </span>
        {domain ? (
          <LinkingPagesCrawl
            key={domain}
            projectId={projectId}
            domain={domain}
          />
        ) : null}
      </div>
      {domain ? <LinkChanges projectId={projectId} domain={domain} /> : null}
    </>
  );
}
