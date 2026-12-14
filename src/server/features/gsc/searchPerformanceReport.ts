import { sort } from "remeda";
import type { GscSearchAnalyticsRow } from "@/server/lib/gscClient";

/**
 * Pure shaping helpers for the Search Performance page. Kept separate from the
 * server function so the aggregation and striking-distance rules are unit
 * testable without a GSC client.
 */

type SearchPerformanceTotals = {
  clicks: number;
  impressions: number;
  /** 0..1 (clicks / impressions). */
  ctr: number;
  /** Impression-weighted average position; 0 when there were no impressions. */
  position: number;
};

type SearchPerformanceDimensionRow = {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

type StrikingDistanceRow = {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  position: number;
};

// "Striking distance" = already ranking, not yet in the top spots: the queries
// where a content improvement most plausibly moves real traffic.
const STRIKING_DISTANCE_MIN_POSITION = 5;
const STRIKING_DISTANCE_MAX_POSITION = 20;
const STRIKING_DISTANCE_ROW_LIMIT = 100;

export function sumSearchTotals(
  rows: GscSearchAnalyticsRow[],
): SearchPerformanceTotals {
  let clicks = 0;
  let impressions = 0;
  let weightedPosition = 0;
  for (const row of rows) {
    clicks += row.clicks;
    impressions += row.impressions;
    weightedPosition += row.position * row.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? clicks / impressions : 0,
    position: impressions > 0 ? weightedPosition / impressions : 0,
  };
}

/** Flatten single-dimension rows (query or page) into a keyed table row. */
export function toDimensionRows(
  rows: GscSearchAnalyticsRow[],
): SearchPerformanceDimensionRow[] {
  const output: SearchPerformanceDimensionRow[] = [];
  for (const row of rows) {
    const key = row.keys?.[0];
    if (!key) continue;
    output.push({
      key,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    });
  }
  return output;
}

/** Reduce `["query","page"]` rows to one striking-distance row per query.
 *
 *  GSC returns a row per page that ranks for a query, so a query fans out across
 *  every page it appears on. A query only belongs in "striking distance" when
 *  the site's BEST-ranking page for it sits in the 5..20 band — if any page
 *  already ranks above position 5, the site effectively ranks near the top and
 *  improving a secondary page won't move traffic. So we collapse each query to
 *  its top page (lowest average position; ties broken by impressions) and keep
 *  it only when that top page is in band. Result is sorted by impressions. */
export function buildStrikingDistanceRows(
  rows: GscSearchAnalyticsRow[],
  limit: number = STRIKING_DISTANCE_ROW_LIMIT,
): StrikingDistanceRow[] {
  const topPageByQuery = new Map<string, StrikingDistanceRow>();
  for (const row of rows) {
    const query = row.keys?.[0];
    const page = row.keys?.[1];
    if (!query || !page) continue;

    const current = topPageByQuery.get(query);
    const isBetter =
      !current ||
      row.position < current.position ||
      (row.position === current.position &&
        row.impressions > current.impressions);
    if (!isBetter) continue;

    topPageByQuery.set(query, {
      query,
      page,
      clicks: row.clicks,
      impressions: row.impressions,
      position: row.position,
    });
  }

  return sort(
    Array.from(topPageByQuery.values()).filter(
      (row) =>
        row.position >= STRIKING_DISTANCE_MIN_POSITION &&
        row.position <= STRIKING_DISTANCE_MAX_POSITION,
    ),
    (a, b) => b.impressions - a.impressions,
  ).slice(0, limit);
}

/** The same-length period immediately before [startDate, endDate], for the
 *  totals comparison. Dates are YYYY-MM-DD in UTC. */
export function previousPeriod(
  startDate: string,
  endDate: string,
): { startDate: string; endDate: string } {
  const dayMs = 24 * 60 * 60 * 1000;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  const lengthMs = Math.max(end - start, 0);
  const prevEnd = start - dayMs;
  const prevStart = prevEnd - lengthMs;
  return {
    startDate: formatUtcDate(prevStart),
    endDate: formatUtcDate(prevEnd),
  };
}

function formatUtcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const OPPORTUNITY_ROW_LIMIT = 100;
/** Fewer impressions than this and one click swings the rate. */
const MIN_IMPRESSIONS = 20;

type LowCtrRow = StrikingDistanceRow & {
  ctr: number;
  /** What the site's other queries get at the same position. */
  usualCtr: number;
};

/**
 * First-page results clicked less than half as often as the site's own other
 * results at that position: the ranking is there, the title is not doing its
 * job. Compared with the site itself, because no public CTR curve fits all.
 */
export function buildLowCtrRows(rows: GscSearchAnalyticsRow[]): LowCtrRow[] {
  const ranked = rows.flatMap((row) => {
    const [query, page] = row.keys ?? [];
    return query && page && Math.round(row.position) <= 10
      ? [{ ...row, query, page, place: Math.round(row.position) }]
      : [];
  });
  const byPlace = new Map<number, { clicks: number; impressions: number }>();
  for (const { place, clicks, impressions } of ranked) {
    const sum = byPlace.get(place) ?? { clicks: 0, impressions: 0 };
    sum.clicks += clicks;
    sum.impressions += impressions;
    byPlace.set(place, sum);
  }

  const low = ranked.flatMap((row) => {
    const sum = byPlace.get(row.place);
    const othersSeen = (sum?.impressions ?? 0) - row.impressions;
    if (row.impressions < MIN_IMPRESSIONS || othersSeen < MIN_IMPRESSIONS) {
      return [];
    }
    const usualCtr = ((sum?.clicks ?? 0) - row.clicks) / othersSeen;
    if (row.ctr >= usualCtr / 2) return [];
    const { query, page, clicks, impressions, ctr, position } = row;
    return [{ query, page, clicks, impressions, ctr, position, usualCtr }];
  });
  return sort(low, (a, b) => missedClicks(b) - missedClicks(a)).slice(
    0,
    OPPORTUNITY_ROW_LIMIT,
  );
}

const missedClicks = (row: LowCtrRow) =>
  row.impressions * (row.usualCtr - row.ctr);

type CompetingPageRow = {
  query: string;
  impressions: number;
  pages: Array<Omit<StrikingDistanceRow, "query">>;
};

/** Queries Google answers with several of the site's pages, splitting them. */
export function buildCompetingPageRows(
  rows: GscSearchAnalyticsRow[],
): CompetingPageRow[] {
  const byQuery = new Map<string, CompetingPageRow>();
  for (const { keys, clicks, impressions, position } of rows) {
    const [query, page] = keys ?? [];
    if (!query || !page) continue;
    const row = byQuery.get(query) ?? { query, impressions: 0, pages: [] };
    row.impressions += impressions;
    row.pages.push({ page, clicks, impressions, position });
    byQuery.set(query, row);
  }
  const split = Array.from(byQuery.values(), (row) => ({
    ...row,
    // A page shown now and then is not competing.
    pages: sort(
      row.pages.filter((page) => page.impressions >= row.impressions / 10),
      (a, b) => b.impressions - a.impressions,
    ),
  })).filter(
    (row) => row.pages.length > 1 && row.impressions >= MIN_IMPRESSIONS,
  );
  return sort(split, (a, b) => b.impressions - a.impressions).slice(
    0,
    OPPORTUNITY_ROW_LIMIT,
  );
}

type FallingRow = {
  query: string;
  clicks: number;
  previousClicks: number;
  /** Null when the query brought no impressions this period. */
  position: number | null;
  previousPosition: number;
};

const FALLING_MIN_PREVIOUS_CLICKS = 5;

/** Queries that lost at least a third of their clicks, biggest loss first. */
export function buildFallingRows(
  current: GscSearchAnalyticsRow[],
  previous: GscSearchAnalyticsRow[],
): FallingRow[] {
  const now = new Map(current.map((row) => [row.keys?.[0], row]));
  const falling = previous.flatMap((before) => {
    const query = before.keys?.[0];
    if (!query || before.clicks < FALLING_MIN_PREVIOUS_CLICKS) return [];
    const after = now.get(query);
    const clicks = after?.clicks ?? 0;
    if (clicks > (before.clicks * 2) / 3) return [];
    return [
      {
        query,
        clicks,
        previousClicks: before.clicks,
        position: after?.position ?? null,
        previousPosition: before.position,
      },
    ];
  });
  return sort(falling, (a, b) => lostClicks(b) - lostClicks(a)).slice(
    0,
    OPPORTUNITY_ROW_LIMIT,
  );
}

const lostClicks = (row: FallingRow) => row.previousClicks - row.clicks;
