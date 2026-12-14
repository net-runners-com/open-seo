export type Device = "desktop" | "mobile";

export type SerpRequest = {
  keyword: string;
  locationCode: number;
  locationName: string | null;
  languageCode: string;
  device: Device;
};

export type SerpItem = {
  type: string;
  /** Position among organic results on this page, 1-based. Null for features. */
  rankGroup: number | null;
  domain: string | null;
  /** Null when Google only exposes an opaque redirect. Never a guess. */
  url: string | null;
  title: string | null;
  description: string | null;
  pixelTop: number | null;
};

export type SerpPage = {
  items: SerpItem[];
  aiCitations: { url: string; domain: string }[];
  /** True only when Google itself says nothing matched. */
  confirmedEmpty: boolean;
};

export type LocalEntry = { name: string; website: string | null };

export interface SerpSource {
  readonly name: "browser" | "searxng";
  fetchPage(request: SerpRequest, pageIndex: number): Promise<SerpPage>;
}

/** The source refused us (CAPTCHA, 429). Stop and cool down; never retry. */
export class BlockedError extends Error {
  override name = "BlockedError";
}

/** The page loaded but we could not read it. Not the same as "no results". */
export class ParseError extends Error {
  override name = "ParseError";
  readonly html: string;
  constructor(message: string, html: string) {
    super(message);
    this.html = html;
  }
}

/** No data right now: cooling down, over the daily limit, or out of time. */
export class UnavailableError extends Error {
  override name = "UnavailableError";
}
