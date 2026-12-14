import { chromium, devices, type Browser, type Page } from "playwright";
import {
  BlockedError,
  ParseError,
  UnavailableError,
  type Device,
  type LocalEntry,
  type SerpPage,
  type SerpRequest,
  type SerpSource,
} from "../types.ts";
import { extractSerp } from "./extract-serp.ts";
import { extractLocalFinder } from "./local-finder.ts";
import { localFinderUrl, serpUrl } from "./urls.ts";

const NAVIGATION_TIMEOUT_MS = 30_000;

/** Opens a Google page, turning refusals into BlockedError. */
export async function openGooglePage(page: Page, url: string): Promise<void> {
  let status: number | undefined;
  try {
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    status = response?.status();
  } catch (error) {
    throw new UnavailableError("Google did not load", { cause: error });
  }
  const reason =
    status === 429
      ? "HTTP 429"
      : new URL(page.url()).pathname.startsWith("/sorry/")
        ? "redirected to /sorry/"
        : (await page.locator("#captcha-form, .g-recaptcha").count()) > 0
          ? "challenge form on the page"
          : null;
  if (reason) throw new BlockedError(`Google refused the request: ${reason}`);
}

export async function readSerpPage(page: Page): Promise<SerpPage> {
  const serp = await page.evaluate(extractSerp);
  const hasOrganic = serp.items.some((item) => item.type === "organic");
  if (!hasOrganic && !serp.confirmedEmpty) {
    throw new ParseError("no organic results recognised", await page.content());
  }
  return serp;
}

export async function readLocalFinder(page: Page): Promise<LocalEntry[]> {
  const entries = await page.evaluate(extractLocalFinder);
  if (!entries) {
    throw new ParseError("no local results list", await page.content());
  }
  return entries;
}

export type BrowserSource = SerpSource & {
  fetchLocalFinder(request: SerpRequest): Promise<LocalEntry[]>;
  close(): Promise<void>;
};

export function createBrowserSource(
  options: { headed?: boolean } = {},
): BrowserSource {
  let launching: Promise<Browser> | null = null;

  const getBrowser = async () => {
    const running = await launching?.catch(() => null);
    if (running?.isConnected()) return running;
    launching = chromium.launch({ headless: !options.headed });
    return launching;
  };

  const deviceOptions = (device: Device) =>
    device === "mobile"
      ? devices["Pixel 7"]
      : { viewport: { width: 1366, height: 900 } };

  async function withPage<T>(
    request: SerpRequest,
    url: string,
    read: (page: Page) => Promise<T>,
  ): Promise<T> {
    const browser = await getBrowser();
    const context = await browser.newContext({
      ...deviceOptions(request.device),
      locale: request.languageCode,
    });
    try {
      const page = await context.newPage();
      await openGooglePage(page, url);
      return await read(page);
    } finally {
      await context.close().catch(() => undefined);
    }
  }

  return {
    name: "browser",
    fetchPage: (request, pageIndex) =>
      withPage(request, serpUrl(request, pageIndex), readSerpPage),
    fetchLocalFinder: (request) =>
      withPage(request, localFinderUrl(request), readLocalFinder),
    async close() {
      const browser = await launching?.catch(() => null);
      launching = null;
      await browser?.close();
    },
  };
}
