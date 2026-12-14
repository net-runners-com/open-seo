import { AppError } from "@/server/lib/errors";

const TIMEOUT_MS = 15_000;

/** An outage must not look like "nobody mentions you". */
export async function fetchSource(
  name: string,
  url: string,
  { allowNotFound = false } = {},
): Promise<Response> {
  const response = await fetch(url, {
    headers: { "User-Agent": "OpenSEO/0.1" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch((error: unknown) => {
    console.warn("social-mentions.fetch-failed", name, error);
    return null;
  });
  if (response?.ok) return response;
  if (allowNotFound && response?.status === 404) return response;
  if (response) {
    console.warn("social-mentions.http-failed", name, response.status);
  }
  throw new AppError(
    response?.status === 429 ? "RATE_LIMITED" : "UPSTREAM_UNAVAILABLE",
    `${name} did not answer`,
  );
}
