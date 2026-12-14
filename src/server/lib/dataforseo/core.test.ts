import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getOptionalEnvValue } = vi.hoisted(() => ({
  getOptionalEnvValue: vi.fn<(name: string) => Promise<string | undefined>>(),
}));
vi.mock("@/server/lib/runtime-env", () => ({
  getOptionalEnvValue,
  getRequiredEnvValue: vi.fn(async () => "encoded-credentials"),
}));

import {
  dataforseoPost,
  dataforseoPostResponse,
} from "@/server/lib/dataforseo/core";
import { probeSerpLocation } from "@/server/lib/dataforseo/serp-location-validate";

beforeEach(() => {
  getOptionalEnvValue.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DataForSEO transport", () => {
  it("retries a transient 5xx on idempotent reads and returns the parsed envelope", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("upstream failure", { status: 503 }))
      .mockResolvedValueOnce(Response.json({ status_code: 20000, tasks: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      dataforseoPost("/v3/backlinks/summary/live", []),
    ).resolves.toEqual({ status_code: 20000, tasks: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.dataforseo.com/v3/backlinks/summary/live");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Basic encoded-credentials",
    );
  });

  // The key only works against the server it was made for, so the sandbox probe
  // has to follow the override too.
  it("sends every call, sandbox included, to DATAFORSEO_BASE_URL when set", async () => {
    getOptionalEnvValue.mockResolvedValue("http://127.0.0.1:8795/");
    const fetchMock = vi.fn<typeof fetch>(async () =>
      Response.json({
        status_code: 20000,
        tasks: [{ status_code: 20000, status_message: "Ok." }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await dataforseoPost("/v3/backlinks/summary/live", []);
    await dataforseoPostResponse("/v3/on_page/lighthouse/live/json", []);
    await probeSerpLocation("Tokyo,Japan", "ja");

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "http://127.0.0.1:8795/v3/backlinks/summary/live",
      "http://127.0.0.1:8795/v3/on_page/lighthouse/live/json",
      "http://127.0.0.1:8795/sandbox/v3/serp/google/organic/live/advanced",
    ]);
  });

  // The request-deadline abort arrives as a bare DOMException. Left unclassified
  // it escapes as an anonymous INTERNAL_ERROR; retrying it would replay a call
  // DataForSEO may already have billed. Both names are reachable: the shared
  // budget aborts with TimeoutError, Lighthouse's own controller with AbortError.
  it.each(["TimeoutError", "AbortError"])(
    "maps a %s abort to UPSTREAM_UNAVAILABLE without retrying",
    async (name) => {
      const fetchMock = vi
        .fn<typeof fetch>()
        .mockRejectedValue(new DOMException("aborted", name));
      vi.stubGlobal("fetch", fetchMock);

      await expect(
        dataforseoPost("/v3/serp/google/organic/live/advanced", []),
      ).rejects.toMatchObject({
        code: "UPSTREAM_UNAVAILABLE",
        name: "DataForSEOTimeoutError",
      });
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );
});
