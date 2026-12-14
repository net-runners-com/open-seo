import Papa from "papaparse";
import type { SaveKeywordsInput } from "@/types/schemas/keywords";

type KeywordMetric = NonNullable<SaveKeywordsInput["metrics"]>[number];

const KEYWORD = /^(keyword|キーワード)$/i;
const VOLUME = /^(avg\. monthly searches|月間平均検索)/i;
const COMPETITION_INDEX =
  /^(competition \(indexed value\)|競合性\s*[（(]インデックス)/i;
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

/**
 * Read a Google Keyword Planner download: UTF-16 separated by tabs, with a
 * title and a date range above the header. Also takes the file after a
 * spreadsheet has saved it as plain CSV. Null when it is some other file.
 */
export function parseKeywordPlannerFile(
  file: ArrayBuffer,
): KeywordMetric[] | null {
  const [first, second] = new Uint8Array(file);
  const encoding = first === 0xff && second === 0xfe ? "utf-16le" : "utf-8";
  const text = new TextDecoder(encoding).decode(file);
  const { data } = Papa.parse<string[]>(text, {
    delimiter: text.includes("\t") ? "\t" : ",",
    skipEmptyLines: true,
  });

  const headerIndex = data.findIndex(
    (row) =>
      row.some((cell) => KEYWORD.test(cell.trim())) &&
      row.some((cell) => VOLUME.test(cell.trim())),
  );
  if (headerIndex === -1) return null;
  const header = data[headerIndex].map((cell) => cell.trim());
  const keywordColumn = header.findIndex((name) => KEYWORD.test(name));
  const volumeColumn = header.findIndex((name) => VOLUME.test(name));
  const competitionColumn = header.findIndex((name) =>
    COMPETITION_INDEX.test(name),
  );
  const monthColumns = header.flatMap((name, column) => {
    const month = parseMonth(name);
    return month ? [{ ...month, column }] : [];
  });

  return data.slice(headerIndex + 1).flatMap((row) => {
    const keyword = row[keywordColumn]?.trim();
    if (!keyword) return [];
    const searchVolume = parseCount(row[volumeColumn]);
    const competition = parseCount(row[competitionColumn]);
    const monthlySearches = monthColumns.flatMap(({ year, month, column }) => {
      const count = parseCount(row[column]);
      return count === null ? [] : [{ year, month, searchVolume: count }];
    });
    return {
      keyword,
      ...(searchVolume !== null ? { searchVolume } : {}),
      ...(competition !== null && competition <= 100
        ? { competition: competition / 100 }
        : {}),
      ...(monthlySearches.length > 0 ? { monthlySearches } : {}),
    };
  });
}

/** Null for a blank, a dash, or the ranges shown to accounts that buy no ads. */
function parseCount(cell: string | undefined): number | null {
  const digits = cell?.trim().replaceAll(",", "") ?? "";
  return /^\d+$/.test(digits) ? Number(digits) : null;
}

/** "Searches: Nov 2026" */
function parseMonth(name: string): { year: number; month: number } | null {
  const match = /^searches: ([a-z]{3})[a-z]* (\d{4})$/i.exec(name);
  const month = MONTHS.indexOf(match?.[1]?.toLowerCase() ?? "") + 1;
  return match && month > 0 ? { year: Number(match[2]), month } : null;
}
