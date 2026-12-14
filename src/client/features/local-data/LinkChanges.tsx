import { useQuery } from "@tanstack/react-query";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { getLinkChanges } from "@/serverFunctions/localData";

type Changes = NonNullable<Awaited<ReturnType<typeof getLinkChanges>>>;

/** Referring domains that only one of two Common Crawl releases has. */
export function LinkChanges({
  projectId,
  domain,
}: {
  projectId: string;
  domain: string;
}) {
  const { data, error } = useQuery({
    queryKey: ["linkChanges", projectId, domain],
    queryFn: () => getLinkChanges({ data: { projectId, domain } }),
    staleTime: Infinity,
  });

  if (error) {
    return (
      <p className="text-sm text-base-content/70">
        New and lost domains: {getStandardErrorMessage(error)}
      </p>
    );
  }
  if (!data) return null;
  const { since, until, gained, lost } = data;
  return (
    <section className="space-y-3 rounded-xl border border-base-300 bg-base-100 p-4">
      <div>
        <h2 className="text-sm font-medium">New and lost referring domains</h2>
        <p className="text-xs text-base-content/60">
          {gained && lost
            ? `Seen in only one of two Common Crawl releases: ${releaseMonths(since)} and ${releaseMonths(until)}. Each release misses some pages, so open a domain before you count its link as lost.`
            : `This site is not in the ${releaseMonths(since)} release, so there is nothing to compare with.`}
        </p>
      </div>
      {gained && lost ? (
        <div className="grid gap-4 md:grid-cols-2">
          <DomainList title="New" changes={gained} />
          <DomainList title="No longer seen" changes={lost} />
        </div>
      ) : null}
    </section>
  );
}

function DomainList({
  title,
  changes: { total, items },
}: {
  title: string;
  changes: NonNullable<Changes["gained"]>;
}) {
  return (
    <div>
      <h3 className="text-sm">
        {title} <span className="font-semibold">{total.toLocaleString()}</span>
        {total > items.length ? (
          <span className="text-xs text-base-content/60">
            {" "}
            (strongest {items.length})
          </span>
        ) : null}
      </h3>
      <ul className="mt-2 max-h-64 divide-y divide-base-200 overflow-y-auto text-sm">
        {items.map(({ domain, rank }) => (
          <li key={domain} className="flex justify-between gap-3 py-1.5 pr-3">
            <SafeExternalLink
              url={`https://${domain}`}
              label={domain}
              className="link link-hover inline-flex min-w-0 items-center gap-1 break-all"
            />
            <span className="shrink-0 tabular-nums text-base-content/60">
              Rank {rank}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "cc-main-2026-sep-oct-nov" is "sep–nov 2026" to a reader. */
function releaseMonths(release: string): string {
  const [, year, first, last] =
    /(\d{4})-([a-z]+)(?:-[a-z]+)*-([a-z]+)$/.exec(release) ?? [];
  return year ? `${first}–${last} ${year}` : release;
}
