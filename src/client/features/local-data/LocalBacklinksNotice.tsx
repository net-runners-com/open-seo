import { useQuery } from "@tanstack/react-query";
import { getLocalData } from "@/serverFunctions/localData";

/** Says what the numbers are when they come from data-server/, not DataForSEO. */
export function LocalBacklinksNotice() {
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
    <div className="alert text-sm">
      <span>
        <strong>Local data.</strong> Which domains link to a site, from Common
        Crawl {release} ({domains.toLocaleString()} domains). Subdomains are
        always included. Rank is our estimate from the number of referring
        domains, and lists follow it unless you sort by domain. Anything shown
        as “-”, including source pages and anchors, has not been collected yet.
      </span>
    </div>
  );
}
