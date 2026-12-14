import { chunk, firstBy } from "remeda";
import {
  GscService,
  isExpectedGrantFailure,
} from "@/server/features/gsc/services/GscService";
import type {
  GscDateRange,
  GscPerformanceFilter,
} from "@/server/features/gsc/searchAnalytics";
import { RankCheckJobRepository } from "@/server/features/rank-tracking/repositories/RankCheckJobRepository";
import { RankTrackingRepository } from "@/server/features/rank-tracking/repositories/RankTrackingRepository";
import { AppError } from "@/server/lib/errors";
import { GSC_COUNTRY_BY_LOCATION } from "@/shared/gsc-countries";
import {
  computeNextCheckAt,
  devicesCount,
  isScheduledRankTrackingInterval,
} from "@/shared/rank-tracking";
import type { RankTrackingConfig } from "@/types/schemas/rank-tracking";

type GscRunConfig = Pick<
  RankTrackingConfig,
  | "id"
  | "domain"
  | "locationCode"
  | "locationName"
  | "devices"
  | "scheduleInterval"
>;

const CONCURRENT_KEYWORDS = 10;
/** A run is one request, so one this old was cut off and will never finish. */
const ABANDONED_AFTER_MS = 15 * 60_000;

/**
 * Check rankings with the positions Search Console reports: the average over
 * the latest week it has, or four weeks for a keyword that week has nothing on.
 * A keyword nobody saw the site for has no position.
 */
async function startGscRun(input: {
  config: GscRunConfig;
  projectId: string;
  keywordIds?: string[];
}): Promise<{ runId: string } | { error: "already_running" | "no_keywords" }> {
  const { config, projectId, keywordIds } = input;
  const baseFilters = await buildBaseFilters(config, projectId);

  const all = await RankTrackingRepository.getKeywordsForConfig(config.id);
  const keywords = keywordIds?.length
    ? all.filter(({ id }) => keywordIds.includes(id))
    : all;
  if (keywords.length === 0) return { error: "no_keywords" };

  const runId = crypto.randomUUID();
  const run = {
    id: runId,
    configId: config.id,
    projectId,
    keywordsTotal: keywords.length * devicesCount(config.devices),
    isSubsetRun: (keywordIds?.length ?? 0) > 0,
  };
  if (
    !(await RankTrackingRepository.tryCreateRun(run)) &&
    !(
      (await closeAbandonedRun(config.id)) &&
      (await RankTrackingRepository.tryCreateRun(run))
    )
  ) {
    return { error: "already_running" };
  }

  try {
    const devices =
      config.devices === "both"
        ? (["desktop", "mobile"] as const)
        : [config.devices];
    for (const batch of chunk(keywords, CONCURRENT_KEYWORDS)) {
      const snapshots = await Promise.all(
        batch.map(async ({ id, keyword }) => {
          const pages = await findPages(projectId, keyword, baseFilters);
          return devices.map((device) => ({
            runId,
            trackingKeywordId: id,
            keyword,
            device,
            position: pages[device]?.position ?? null,
            url: pages[device]?.url ?? null,
            serpFeatures: "[]",
            provider: "gsc" as const,
          }));
        }),
      );
      await RankTrackingRepository.insertSnapshots(snapshots.flat());
    }
  } catch (error) {
    const reason = isExpectedGrantFailure(error)
      ? "Search Console no longer accepts this connection. Reconnect it in the project settings."
      : "Search Console did not answer. Try again later.";
    await RankTrackingRepository.updateRun(runId, {
      status: "failed",
      errorMessage: reason,
      completedAt: new Date().toISOString(),
    });
    console.error("rank-tracking.gsc-run-failed", error);
    throw new AppError(
      isExpectedGrantFailure(error)
        ? "AUTH_CONFIG_MISSING"
        : "UPSTREAM_UNAVAILABLE",
      reason,
    );
  }

  const nowIso = new Date().toISOString();
  await RankTrackingRepository.updateRun(runId, {
    status: "completed",
    keywordsChecked: run.keywordsTotal,
    completedAt: nowIso,
  });
  await RankCheckJobRepository.markConfigChecked(config.id, {
    lastCheckedAt: nowIso,
    nextCheckAt: isScheduledRankTrackingInterval(config.scheduleInterval)
      ? computeNextCheckAt(config.scheduleInterval)
      : null,
  });
  return { runId };
}

async function buildBaseFilters(
  config: GscRunConfig,
  projectId: string,
): Promise<GscPerformanceFilter[]> {
  const connection = await GscService.getConnection(projectId);
  if (!connection) {
    throw new AppError(
      "AUTH_CONFIG_MISSING",
      "Connect Search Console in the project settings first.",
    );
  }
  if (config.locationName) {
    throw new AppError(
      "AUTH_CONFIG_MISSING",
      "Search Console reports positions by country, not by city. Set this domain to national targeting.",
    );
  }
  const { siteUrl } = connection;
  const isDomainProperty = siteUrl.startsWith("sc-domain:");
  // Neither a domain nor a site for properties such as "sc-creator-profile:".
  const host = isDomainProperty
    ? siteUrl.slice("sc-domain:".length)
    : new URL(siteUrl).hostname.replace(/^www\./, "") || siteUrl;
  const isSubdomain = isDomainProperty && config.domain.endsWith(`.${host}`);
  if (config.domain !== host && !isSubdomain) {
    throw new AppError(
      "AUTH_CONFIG_MISSING",
      `This project is connected to ${host} in Search Console, which does not cover ${config.domain}.`,
    );
  }

  const country = GSC_COUNTRY_BY_LOCATION[config.locationCode];
  return [
    ...(country
      ? [
          {
            dimension: "country",
            operator: "equals",
            expression: country,
          } as const,
        ]
      : []),
    ...(isSubdomain
      ? [
          {
            dimension: "page",
            operator: "contains",
            expression: `://${config.domain}/`,
          } as const,
        ]
      : []),
  ];
}

/** Per device, the page Google showed most often for a keyword. */
async function findPages(
  projectId: string,
  keyword: string,
  filters: GscPerformanceFilter[],
) {
  const ask = async (dateRange: GscDateRange) => {
    const { rows } = await GscService.getPerformance({
      projectId,
      dimensions: ["device", "page"],
      dateRange,
      filters: [
        {
          dimension: "query",
          operator: "equals",
          expression: keyword.toLowerCase(),
        },
        ...filters,
      ],
    });
    return rows;
  };
  const week = await ask("last_7_days");
  const rows = week.length > 0 ? week : await ask("last_28_days");
  const best = (device: string) => {
    const top = firstBy(
      rows.filter(({ keys }) => keys?.[0]?.toLowerCase() === device),
      [({ impressions }) => impressions, "desc"],
    );
    return top
      ? { position: Math.round(top.position), url: top.keys?.[1] ?? null }
      : null;
  };
  return { desktop: best("desktop"), mobile: best("mobile") };
}

async function closeAbandonedRun(configId: string): Promise<boolean> {
  const run = await RankTrackingRepository.getActiveRunForConfig(configId);
  if (!run) return true;
  const age = Date.now() - new Date(run.startedAt).getTime();
  if (age < ABANDONED_AFTER_MS) return false;
  await RankTrackingRepository.updateRun(run.id, {
    status: "failed",
    errorMessage: "The check was interrupted",
    completedAt: new Date().toISOString(),
  });
  return true;
}

export const GscRankService = { startGscRun };
