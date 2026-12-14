import { useMemo } from "react";
import { partition, sortBy } from "remeda";
import { parseTerms } from "@/client/features/keywords/utils";
import type { KeywordResearchRow } from "@/types/keywords";
import {
  parseIntentFilter,
  type KeywordFilterValues,
} from "@/client/features/keywords/keywordResearchTypes";
import type { SortDir, SortField } from "@/client/features/keywords/components";

export function applyKeywordFiltersAndSort(params: {
  rows: KeywordResearchRow[];
  filters: KeywordFilterValues;
  sortField: SortField;
  sortDir: SortDir;
  /** Lists rows that contain this keyword before the others. */
  firstIfContains?: string;
}): KeywordResearchRow[] {
  const includeTerms = parseTerms(params.filters.include);
  const excludeTerms = parseTerms(params.filters.exclude);
  const selectedIntents = parseIntentFilter(params.filters.intents);

  const filtered = params.rows.filter((row) => {
    const haystack = row.keyword.toLowerCase();
    if (
      includeTerms.length > 0 &&
      !includeTerms.every((term) => haystack.includes(term))
    ) {
      return false;
    }
    if (excludeTerms.some((term) => haystack.includes(term))) {
      return false;
    }

    if (selectedIntents.length > 0 && !selectedIntents.includes(row.intent)) {
      return false;
    }

    const vol = row.searchVolume ?? 0;
    const cpc = row.cpc ?? 0;
    const kd = row.keywordDifficulty ?? 0;

    if (params.filters.minVol && vol < Number(params.filters.minVol))
      return false;
    if (params.filters.maxVol && vol > Number(params.filters.maxVol))
      return false;
    if (params.filters.minCpc && cpc < Number(params.filters.minCpc))
      return false;
    if (params.filters.maxCpc && cpc > Number(params.filters.maxCpc))
      return false;
    if (params.filters.minKd && kd < Number(params.filters.minKd)) return false;
    if (params.filters.maxKd && kd > Number(params.filters.maxKd)) return false;
    return true;
  });

  const sorted = sortRows(filtered, params.sortField, params.sortDir);
  if (!params.firstIfContains) return sorted;
  const words = params.firstIfContains.toLowerCase().split(/\s+/);
  const [containing, others] = partition(sorted, (row) => {
    const text = row.keyword.toLowerCase().replace(/\s/g, "");
    return words.every((word) => text.includes(word));
  });
  return [...containing, ...others];
}

function sortRows(
  filtered: KeywordResearchRow[],
  sortField: SortField,
  sortDir: SortDir,
): KeywordResearchRow[] {
  if (sortField === "keyword") {
    return sortBy(filtered, [(row) => row.keyword, sortDir]);
  }
  if (sortField === "searchVolume") {
    return sortBy(filtered, [(row) => row.searchVolume ?? -1, sortDir]);
  }
  if (sortField === "cpc") {
    return sortBy(filtered, [(row) => row.cpc ?? -1, sortDir]);
  }
  if (sortField === "competition") {
    return sortBy(filtered, [(row) => row.competition ?? -1, sortDir]);
  }

  return sortBy(filtered, [(row) => row.keywordDifficulty ?? -1, sortDir]);
}

export function useKeywordFiltering(params: {
  rows: KeywordResearchRow[];
  filters: KeywordFilterValues;
  sortField: SortField;
  sortDir: SortDir;
  /** Lists rows that contain this keyword before the others. */
  firstIfContains?: string;
}) {
  const filteredRows = useMemo(
    () =>
      applyKeywordFiltersAndSort({
        rows: params.rows,
        filters: params.filters,
        sortField: params.sortField,
        sortDir: params.sortDir,
        firstIfContains: params.firstIfContains,
      }),
    [
      params.filters,
      params.firstIfContains,
      params.rows,
      params.sortDir,
      params.sortField,
    ],
  );

  const activeFilterCount = useMemo(
    () =>
      Object.values(params.filters).filter((value) => value.trim() !== "")
        .length,
    [params.filters],
  );

  return {
    filteredRows,
    activeFilterCount,
  };
}
