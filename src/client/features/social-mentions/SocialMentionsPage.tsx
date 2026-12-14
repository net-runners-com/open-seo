import { useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { Clock, Flame, Search } from "lucide-react";
import { SafeExternalLink } from "@/client/components/SafeExternalLink";
import { SegmentedToggle } from "@/client/components/SegmentedToggle";
import { formatCompactDate } from "@/client/features/backlinks/backlinksPageUtils";
import { getSocialMentions } from "@/serverFunctions/socialMentions";
import {
  SOCIAL_SOURCES,
  type SocialMention,
  type SocialSort,
  type SocialSource,
} from "@/types/schemas/social-mentions";

const SOURCES: Record<SocialSource, { name: string; reaction: string }> = {
  hatena: { name: "Hatena Bookmark", reaction: "Bookmarks" },
  note: { name: "note", reaction: "Likes" },
  bluesky: { name: "Bluesky", reaction: "Likes and reposts" },
  prtimes: { name: "PR TIMES", reaction: "Likes" },
  wikipedia: { name: "Wikipedia", reaction: "Likes" },
  youtube: { name: "YouTube", reaction: "Views" },
  niconico: { name: "Niconico", reaction: "Views" },
  qiita: { name: "Qiita", reaction: "Likes" },
  hackernews: { name: "Hacker News", reaction: "Points" },
  mastodon: { name: "Mastodon", reaction: "Likes and boosts" },
};
/** Bluesky stops counting here. */
const TOTAL_CAP = 10_000;

export function SocialMentionsPage({
  projectId,
  query,
  sort,
  onSearch,
  onSortChange,
}: {
  projectId: string;
  query: string;
  sort: SocialSort;
  onSearch: (query: string) => void;
  onSortChange: (sort: SocialSort) => void;
}) {
  const form = useForm({
    defaultValues: { query },
    onSubmit: ({ value }) => {
      if (value.query.trim()) onSearch(value.query.trim());
    },
  });

  return (
    <div className="px-4 py-4 pb-24 overflow-auto md:px-6 md:py-6 md:pb-8">
      <div className="mx-auto max-w-7xl space-y-4">
        <div>
          <h1 className="text-2xl font-semibold">Social Mentions</h1>
          <p className="text-sm text-base-content/70">
            See what people share and say. Enter a domain for posts and
            bookmarks of its pages, or any words to search by text.
          </p>
        </div>

        <form
          className="card border border-base-300 bg-base-100"
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit();
          }}
        >
          <div className="card-body flex-row flex-wrap items-center gap-3">
            <form.Field name="query">
              {(field) => (
                <label className="input input-bordered flex min-w-60 flex-1 items-center gap-2">
                  <Search className="size-4 text-base-content/60" />
                  <input
                    aria-label="Domain or words"
                    placeholder="example.com, or a brand name"
                    maxLength={200}
                    value={field.state.value}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                </label>
              )}
            </form.Field>
            <button type="submit" className="btn btn-primary px-6">
              Search
            </button>
          </div>
        </form>

        {query ? (
          <>
            <SegmentedToggle
              showLabels
              value={sort}
              onChange={onSortChange}
              items={[
                {
                  value: "popular",
                  label: "Popular",
                  icon: <Flame className="size-3" />,
                },
                {
                  value: "recent",
                  label: "Recent",
                  icon: <Clock className="size-3" />,
                },
              ]}
            />
            <div className="grid items-start gap-4 lg:grid-cols-2">
              {SOCIAL_SOURCES.map((source) => (
                <SourceResults
                  key={source}
                  {...{ projectId, query, sort, source }}
                />
              ))}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function SourceResults({
  projectId,
  query,
  sort,
  source,
}: {
  projectId: string;
  query: string;
  sort: SocialSort;
  source: SocialSource;
}) {
  const { name, reaction } = SOURCES[source];
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["socialMentions", projectId, source, query, sort],
    queryFn: () =>
      getSocialMentions({ data: { projectId, query, source, sort } }),
    staleTime: 5 * 60_000,
    retry: false,
  });

  return (
    <section className="rounded-xl border border-base-300 bg-base-100">
      <header className="flex items-baseline justify-between gap-2 border-b border-base-300 px-4 py-3">
        <h2 className="font-semibold">{name}</h2>
        {data && data.items.length > 0 ? (
          <span className="text-xs text-base-content/60">
            {describeCount(data.items.length, data.total)}
          </span>
        ) : null}
      </header>
      {isPending ? (
        <div className="skeleton m-4 h-24" aria-label={`Searching ${name}`} />
      ) : null}
      {isError ? (
        <div className="flex items-center justify-between gap-3 p-4 text-sm">
          <span>{name} did not answer.</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void refetch()}
          >
            Try again
          </button>
        </div>
      ) : null}
      {data?.items.length === 0 ? (
        <p className="p-4 text-sm text-base-content/60">
          {data.notice ?? `Nothing found on ${name}.`}
        </p>
      ) : null}
      <ul className="max-h-[32rem] divide-y divide-base-300 overflow-y-auto">
        {data?.items.map((item) => (
          <Mention key={item.url} item={item} reaction={reaction} />
        ))}
      </ul>
    </section>
  );
}

function Mention({
  item,
  reaction,
}: {
  item: SocialMention;
  reaction: string;
}) {
  return (
    <li className="space-y-1 px-4 py-3 text-sm">
      <p className="line-clamp-4 whitespace-pre-line break-words">
        {item.text}
      </p>
      <p className="flex flex-wrap items-center gap-x-3 text-xs text-base-content/60">
        {item.reactions !== null ? (
          <span>
            {reaction}: {item.reactions.toLocaleString()}
          </span>
        ) : null}
        {item.date ? <span>{formatCompactDate(item.date)}</span> : null}
        <SafeExternalLink
          url={item.url}
          label={item.author ? `@${item.author}` : "Page"}
          className="link inline-flex items-center gap-1"
        />
        {item.discussionUrl ? (
          <SafeExternalLink
            url={item.discussionUrl}
            label="Comments"
            className="link inline-flex items-center gap-1"
          />
        ) : null}
      </p>
    </li>
  );
}

function describeCount(shown: number, total: number | null): string {
  if (total === null || total <= shown) return `${shown} shown`;
  const all = `${total.toLocaleString()}${total >= TOTAL_CAP ? "+" : ""}`;
  return `${shown} of ${all} shown`;
}
