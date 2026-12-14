import { useQuery } from "@tanstack/react-query";
import { getLocalData } from "@/serverFunctions/localData";

/** Says what the numbers are when they come from data-server/, not DataForSEO. */
export function LocalBacklinksNotice() {
  const { data, isError } = useQuery({
    queryKey: ["localData"],
    queryFn: () => getLocalData(),
    staleTime: 60_000,
  });

  if (isError) {
    return (
      <div className="alert alert-warning text-sm">
        The local data server is not responding. Start it with{" "}
        <code>npm --prefix data-server start</code>.
      </div>
    );
  }
  if (!data) return null;

  const { release, domains } = data.backlinks;
  return (
    <div className="alert text-sm">
      <span>
        <strong>Local data.</strong> Which domains link to a site, from Common
        Crawl {release} ({domains.toLocaleString()} domains). Subdomains are
        always included. Rank is our estimate from the number of referring
        domains. Anything shown as “-”, including source pages and anchors, has
        not been collected yet.
      </span>
    </div>
  );
}
