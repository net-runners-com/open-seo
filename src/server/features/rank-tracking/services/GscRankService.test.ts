import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GscPerformanceInput } from "@/server/features/gsc/searchAnalytics";
import { GscNotConnectedError } from "@/server/lib/gscErrors";
import { GscRankService } from "./GscRankService";

type Row = { keys: string[]; impressions: number; position: number };

const mocks = vi.hoisted(() => ({
  getConnection: vi.fn<() => Promise<{ siteUrl: string } | null>>(),
  getPerformance:
    vi.fn<(input: GscPerformanceInput) => Promise<{ rows: Row[] }>>(),
  tryCreateRun: vi.fn<() => Promise<boolean>>(),
  updateRun: vi.fn<(id: string, data: { status?: string }) => Promise<void>>(),
  insertSnapshots: vi.fn<(rows: unknown[]) => Promise<void>>(),
  getKeywordsForConfig: vi.fn(),
  getActiveRunForConfig: vi.fn(),
  markConfigChecked: vi.fn(),
}));

vi.mock("@/server/features/gsc/services/GscService", () => ({
  GscService: {
    getConnection: mocks.getConnection,
    getPerformance: mocks.getPerformance,
  },
  isExpectedGrantFailure: (error: unknown) =>
    error instanceof GscNotConnectedError,
}));
vi.mock(
  "@/server/features/rank-tracking/repositories/RankTrackingRepository",
  () => ({ RankTrackingRepository: mocks }),
);
vi.mock(
  "@/server/features/rank-tracking/repositories/RankCheckJobRepository",
  () => ({ RankCheckJobRepository: mocks }),
);

const config = {
  id: "cfg_1",
  domain: "acme.com",
  locationCode: 2392,
  locationName: null,
  devices: "both" as const,
  scheduleInterval: "weekly" as const,
};
const start = (overrides = {}) =>
  GscRankService.startGscRun({
    config: { ...config, ...overrides },
    projectId: "p1",
  });

beforeEach(() => {
  mocks.getConnection.mockResolvedValue({ siteUrl: "sc-domain:acme.com" });
  mocks.getKeywordsForConfig.mockResolvedValue([
    { id: "kw_1", keyword: "税理士" },
  ]);
  mocks.tryCreateRun.mockResolvedValue(true);
  mocks.getPerformance.mockResolvedValue({ rows: [] });
});

describe("GscRankService.startGscRun", () => {
  it("records the position of the page Google shows most, per device", async () => {
    mocks.getPerformance.mockResolvedValue({
      rows: [
        { keys: ["MOBILE", "https://acme.com/b"], impressions: 2, position: 1 },
        {
          keys: ["MOBILE", "https://acme.com/a"],
          impressions: 90,
          position: 6.6,
        },
      ],
    });
    expect(await start()).toHaveProperty("runId");
    expect(mocks.getPerformance.mock.calls[0]?.[0].filters).toEqual([
      { dimension: "query", operator: "equals", expression: "税理士" },
      { dimension: "country", operator: "equals", expression: "jpn" },
    ]);
    expect(mocks.insertSnapshots.mock.calls[0]?.[0]).toMatchObject([
      { device: "desktop", position: null, url: null, provider: "gsc" },
      { device: "mobile", position: 7, url: "https://acme.com/a" },
    ]);
    expect(mocks.updateRun.mock.lastCall?.[1].status).toBe("completed");
  });

  it("looks back 28 days for a keyword nobody searched in the last 7", async () => {
    mocks.getPerformance.mockImplementation(async ({ dateRange }) => ({
      rows:
        dateRange === "last_28_days"
          ? [
              {
                keys: ["MOBILE", "https://acme.com/"],
                impressions: 4,
                position: 4.5,
              },
            ]
          : [],
    }));
    await start({ devices: "mobile" });
    expect(mocks.insertSnapshots.mock.calls[0]?.[0]).toMatchObject([
      { device: "mobile", position: 5 },
    ]);
  });

  it("limits a property that covers more than the tracked host to that host", async () => {
    await start({ domain: "blog.acme.com" });
    expect(mocks.getPerformance.mock.calls[0]?.[0].filters).toContainEqual({
      dimension: "page",
      operator: "contains",
      expression: "://blog.acme.com/",
    });
  });

  it("refuses what Search Console cannot answer, before starting a run", async () => {
    await expect(start({ domain: "other.com" })).rejects.toThrow(/acme\.com/);
    await expect(start({ locationName: "Tokyo" })).rejects.toThrow(/city/);
    mocks.getConnection.mockResolvedValue({
      siteUrl: "sc-creator-profile:instagram.com/acme",
    });
    await expect(start()).rejects.toThrow(/instagram\.com\/acme/);
    mocks.getConnection.mockResolvedValue(null);
    await expect(start()).rejects.toThrow(/Connect/);
    expect(mocks.tryCreateRun).not.toHaveBeenCalled();
  });

  it("frees the config when Google fails halfway", async () => {
    mocks.getPerformance.mockRejectedValue(new Error("boom"));
    await expect(start()).rejects.toThrow();
    expect(mocks.updateRun.mock.lastCall?.[1].status).toBe("failed");
    expect(mocks.insertSnapshots).not.toHaveBeenCalled();
  });
});
