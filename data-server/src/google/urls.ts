import type { SerpRequest } from "../types.ts";

const RESULTS_PER_PAGE = 10;

// UULE v2 "canonical name": protobuf {1:2, 2:32, 4:<name>} with a one-byte
// length, base64url, "w+" prefix.
function encodeUule(canonicalName: string): string {
  const name = Buffer.from(canonicalName, "utf8");
  if (name.length > 127) throw new Error("location name is too long for uule");
  const header = Buffer.from([0x08, 0x02, 0x10, 0x20, 0x22, name.length]);
  return `w+${Buffer.concat([header, name]).toString("base64url")}`;
}

function searchUrl(request: SerpRequest, extra: Record<string, string>) {
  const params = new URLSearchParams({
    q: request.keyword,
    hl: request.languageCode,
    ...extra,
  });
  if (request.locationName) {
    params.set("uule", encodeUule(request.locationName));
  }
  return `https://www.google.com/search?${params}`;
}

export function serpUrl(request: SerpRequest, pageIndex: number): string {
  return searchUrl(
    request,
    pageIndex > 0 ? { start: String(pageIndex * RESULTS_PER_PAGE) } : {},
  );
}

export function localFinderUrl(request: SerpRequest): string {
  return searchUrl(request, { tbm: "lcl" });
}
