import { expect, it } from "vitest";
import { parseKeywordPlannerFile } from "./keywordPlannerFile";

function utf16(text: string): ArrayBuffer {
  const units = Uint16Array.from(`\uFEFF${text}`, (char) => char.charCodeAt(0));
  return units.buffer;
}

function utf8(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}

it("reads the tab-separated UTF-16 file Keyword Planner downloads", () => {
  const file = utf16(
    [
      "Keyword Stats 2026-12-14 at 10_00_00",
      '"December 1, 2025 - November 30, 2026"',
      "Keyword\tCurrency\tAvg. monthly searches\tCompetition\tCompetition (indexed value)\tSearches: Oct 2026\tSearches: Nov 2026",
      '税理士\tJPY\t"74,000"\tLow\t12\t74000\t"90,500"',
      "税理士 費用\tJPY\t1K – 10K\tLow\t\t\t",
      "",
    ].join("\n"),
  );
  expect(parseKeywordPlannerFile(file)).toEqual([
    {
      keyword: "税理士",
      searchVolume: 74000,
      competition: 0.12,
      monthlySearches: [
        { year: 2026, month: 10, searchVolume: 74000 },
        { year: 2026, month: 11, searchVolume: 90500 },
      ],
    },
    // A range is not a number to put in someone's plan.
    { keyword: "税理士 費用" },
  ]);
});

it("reads a plain CSV and refuses a file without search volumes", () => {
  expect(
    parseKeywordPlannerFile(
      utf8("キーワード,月間平均検索ボリューム\nseo,10\n"),
    ),
  ).toEqual([{ keyword: "seo", searchVolume: 10 }]);
  expect(parseKeywordPlannerFile(utf8("name,price\nseo,10\n"))).toBeNull();
});
