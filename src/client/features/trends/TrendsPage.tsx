import { useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, Search } from "lucide-react";
import { LocationSelect } from "@/client/components/LocationSelect";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { getTrendingSearches } from "@/serverFunctions/trends";
import { getIsoCountryCode } from "@/shared/keyword-locations";

const startedFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function TrendsPage({
  projectId,
  locationCode,
  onLocationChange,
}: {
  projectId: string;
  locationCode: number;
  onLocationChange: (locationCode: number) => void;
}) {
  const geo = getIsoCountryCode(locationCode).toUpperCase();
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ["trendingSearches", projectId, locationCode],
    queryFn: () => getTrendingSearches({ data: { projectId, locationCode } }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const form = useForm({
    defaultValues: { keyword: "" },
    onSubmit: ({ value }) => {
      const keyword = value.keyword.trim();
      if (!keyword) return;
      const search = new URLSearchParams({ q: keyword, geo });
      window.open(
        `https://trends.google.com/trends/explore?${search}`,
        "_blank",
        "noopener",
      );
    },
  });

  return (
    <div className="overflow-auto px-4 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Trends</h1>
            <p className="text-sm text-base-content/70">
              What people started searching for on Google, latest first.
            </p>
          </div>
          <LocationSelect
            className="w-56"
            value={locationCode}
            onChange={onLocationChange}
          />
        </div>

        <form
          className="card border border-base-300 bg-base-100"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <div className="card-body flex-row flex-wrap items-center gap-3">
            <form.Field name="keyword">
              {(field) => (
                <label className="input input-bordered flex min-w-60 flex-1 items-center gap-2">
                  <Search className="size-4 text-base-content/60" />
                  <input
                    aria-label="Keyword"
                    placeholder="See interest over time for a keyword"
                    maxLength={100}
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                </label>
              )}
            </form.Field>
            <button type="submit" className="btn gap-2">
              Open in Google Trends
              <ExternalLink className="size-4" />
            </button>
          </div>
        </form>

        {isPending ? (
          <div className="skeleton h-64" aria-label="Loading trends" />
        ) : null}
        {error ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-base-300 p-4 text-sm">
            <span>{getStandardErrorMessage(error)}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void refetch()}
            >
              Try again
            </button>
          </div>
        ) : null}
        {data ? (
          <ul className="divide-y divide-base-300 rounded-xl border border-base-300 bg-base-100">
            {data.map((trend) => (
              <li key={trend.keyword} className="space-y-1 px-4 py-3">
                <p className="flex flex-wrap items-baseline gap-x-3">
                  <Link
                    to="/p/$projectId/social-mentions"
                    params={{ projectId }}
                    search={{ q: trend.keyword }}
                    className="link link-hover font-semibold"
                    title="See what people say about this"
                  >
                    {trend.keyword}
                  </Link>
                  <span className="text-xs text-base-content/60">
                    {trend.traffic ? `${trend.traffic} searches` : null}
                    {trend.startedAt
                      ? ` · since ${startedFormat.format(new Date(trend.startedAt))}`
                      : null}
                  </span>
                </p>
                {trend.news.map((article) => (
                  <p key={article.url} className="text-sm">
                    <SafeExternalLink
                      url={article.url}
                      label={article.title}
                      className="link link-hover inline-flex items-center gap-1"
                    />
                    <span className="ml-2 text-xs text-base-content/60">
                      {article.source}
                    </span>
                  </p>
                ))}
              </li>
            ))}
            {data.length === 0 ? (
              <li className="p-4 text-sm text-base-content/60">
                Google lists no trending searches for this country right now.
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
