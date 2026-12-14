import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  searchLocalKeywords: vi.fn(),
  upsertKeywordMetric: vi.fn(async () => {}),
  setCached: vi.fn(async () => {}),
}));

vi.mock("cloudflare:workers", () => ({ waitUntil: vi.fn() }));
vi.mock("@/server/lib/dataforseo", () => ({ createDataforseoClient: vi.fn() }));
vi.mock("@/server/lib/r2-cache", () => ({
  buildCacheKey: vi.fn(async () => "key"),
  getCached: vi.fn(async () => null),
  setCached: mocks.setCached,
  CACHE_TTL: {},
}));
vi.mock("@/server/lib/dataforseo/local-status", () => ({
  usesLocalData: async () => true,
  searchLocalKeywords: mocks.searchLocalKeywords,
}));
vi.mock(
  "@/server/features/keywords/repositories/KeywordResearchRepository",
  () => ({
    KeywordResearchRepository: {
      upsertKeywordMetric: mocks.upsertKeywordMetric,
    },
  }),
);

import { research } from "./research";

describe("research on local data", () => {
  it("returns Bing's counts without storing them as Google volumes", async () => {
    mocks.searchLocalKeywords.mockResolvedValue({
      items: [{ keyword: "SEO 対策", impressions: 120 }],
    });

    const result = await research(
      {
        projectId: "proj_1",
        keywords: ["seo"],
        locationCode: 2392,
        languageCode: "ja",
        resultLimit: 150,
        mode: "auto",
        clickstream: false,
      },
      { organizationId: "org_1", userId: "user_1", userEmail: "a@example.com" },
    );

    expect(mocks.searchLocalKeywords).toHaveBeenCalledWith({
      keyword: "seo",
      country: "jp",
      language: "ja",
      limit: 150,
    });
    expect(result.source).toBe("bing");
    expect(result.rows).toMatchObject([
      { keyword: "seo 対策", searchVolume: 120 },
    ]);
    expect(mocks.upsertKeywordMetric).not.toHaveBeenCalled();
    expect(mocks.setCached).not.toHaveBeenCalled();
  });
});
