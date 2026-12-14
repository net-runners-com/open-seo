import { createColumnHelper, type ColumnDef } from "@tanstack/react-table";
import type { ReactNode } from "react";
import {
  AppDataTable,
  useAppTable,
} from "@/client/components/table/AppDataTable";
import {
  formatCount,
  formatCtr,
  formatPosition,
  type Report,
} from "@/client/features/search-performance/SearchPerformanceColumns";

type LowCtrRow = Report["lowCtr"][number];
type CompetingRow = Report["competingPages"][number];
type FallingRow = Report["falling"][number];

const rightAligned = {
  headerClassName: "text-right",
  cellClassName: "text-right tabular-nums",
} as const;

const lowCtr = createColumnHelper<LowCtrRow>();
const LOW_CTR_COLUMNS: ColumnDef<LowCtrRow>[] = [
  lowCtr.accessor("query", { header: "Query" }),
  lowCtr.accessor("page", {
    header: "Page",
    cell: ({ getValue }) => <PageLink url={getValue()} />,
  }),
  lowCtr.accessor("position", {
    header: "Position",
    cell: ({ getValue }) => formatPosition(getValue()),
    meta: rightAligned,
  }),
  lowCtr.accessor("impressions", {
    header: "Impressions",
    cell: ({ getValue }) => formatCount(getValue()),
    meta: rightAligned,
  }),
  lowCtr.accessor("ctr", {
    header: "CTR",
    cell: ({ getValue }) => formatCtr(getValue()),
    meta: rightAligned,
  }),
  lowCtr.accessor("usualCtr", {
    header: "Usual CTR there",
    cell: ({ getValue }) => formatCtr(getValue()),
    meta: rightAligned,
  }),
];

const competing = createColumnHelper<CompetingRow>();
const COMPETING_COLUMNS: ColumnDef<CompetingRow>[] = [
  competing.accessor("query", { header: "Query" }),
  competing.accessor("impressions", {
    header: "Impressions",
    cell: ({ getValue }) => formatCount(getValue()),
    meta: rightAligned,
  }),
  competing.accessor("pages", {
    header: "Pages",
    cell: ({ getValue }) => (
      <ul className="space-y-1">
        {getValue().map(({ page, position, impressions }) => (
          <li key={page} className="flex items-baseline gap-3">
            <PageLink url={page} />
            <span className="shrink-0 text-xs tabular-nums text-base-content/60">
              position {formatPosition(position)}, {formatCount(impressions)}{" "}
              impressions
            </span>
          </li>
        ))}
      </ul>
    ),
  }),
];

const falling = createColumnHelper<FallingRow>();
const FALLING_COLUMNS: ColumnDef<FallingRow>[] = [
  falling.accessor("query", { header: "Query" }),
  falling.accessor("clicks", {
    header: "Clicks",
    cell: ({ row: { original } }) =>
      `${formatCount(original.previousClicks)} → ${formatCount(original.clicks)}`,
    meta: rightAligned,
  }),
  falling.accessor("position", {
    header: "Position",
    cell: ({ row: { original } }) =>
      `${formatPosition(original.previousPosition)} → ${
        original.position === null
          ? "not shown"
          : formatPosition(original.position)
      }`,
    meta: rightAligned,
  }),
];

export function LowCtrTable({ rows }: { rows: LowCtrRow[] }) {
  return (
    <OpportunityTable
      rows={rows}
      columns={LOW_CTR_COLUMNS}
      advice="First-page results clicked less than half as often as your other results at the same position. Rewrite the page's title and description to match what people search for."
      empty="No first-page query is clicked far less than your others at the same position. Queries with under 20 impressions are left out."
    />
  );
}

export function CompetingPagesTable({ rows }: { rows: CompetingRow[] }) {
  return (
    <OpportunityTable
      rows={rows}
      columns={COMPETING_COLUMNS}
      advice="Google shows several of your pages for the same query. Pick the one that should rank, merge the others into it or link them to it."
      empty="No query is split between your pages in this period."
    />
  );
}

export function FallingTable({
  rows,
  range,
}: {
  rows: FallingRow[];
  range: Report["range"];
}) {
  return (
    <OpportunityTable
      rows={rows}
      columns={FALLING_COLUMNS}
      advice={`Queries that lost at least a third of their clicks since ${range.prevStartDate} to ${range.prevEndDate}. Update the page if the position fell. If it held, fewer people may be searching.`}
      empty="No query with 5 or more clicks in the previous period lost a third of them."
    />
  );
}

function OpportunityTable<TRow>({
  rows,
  columns,
  advice,
  empty,
}: {
  rows: TRow[];
  columns: ColumnDef<TRow>[];
  advice: string;
  empty: ReactNode;
}) {
  const table = useAppTable({ data: rows, columns, enableSorting: false });
  if (rows.length === 0) {
    return <p className="p-6 text-sm text-base-content/60">{empty}</p>;
  }
  return (
    <div className="p-4">
      <p className="mb-3 text-sm text-base-content/60">{advice}</p>
      <AppDataTable
        table={table}
        className="table table-zebra table-sm"
        wrapperClassName="max-h-[32rem] overflow-auto"
      />
    </div>
  );
}

/** Search Console page keys are http(s) URLs, but they arrive as plain text. */
export function PageLink({ url }: { url: string }) {
  if (!/^https?:\/\//.test(url)) return <span>{url}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="link link-hover block max-w-sm truncate"
      title={url}
    >
      {url}
    </a>
  );
}
