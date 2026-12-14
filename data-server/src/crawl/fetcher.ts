import { lookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { getDomain } from "tldts";
import { Agent, fetch } from "undici";
import {
  CRAWLER_NAME,
  forbidsFollowing,
  parseRobots,
  type Robots,
} from "./robots.ts";

const USER_AGENT = `${CRAWLER_NAME}/0.1`;
const MAX_BYTES = 3_000_000;
const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;
/** A site asking for longer pauses than this does not want a crawler. */
const MAX_CRAWL_DELAY_MS = 30_000;
const ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;

export type Page = {
  status: number;
  url: string;
  body: string;
  /** An X-Robots-Tag header rules out following its links. */
  nofollow?: boolean;
};
export type FetchFailure = {
  status?: undefined;
  /**
   * `refused`: not a public web address. `disallowed`: robots.txt says no, or
   * could not be read. `unreachable`: no usable answer this time.
   */
  error: "refused" | "disallowed" | "unreachable";
};
export type FetchResult = Page | FetchFailure;

/** Requests still allowed, counting robots.txt and every redirect. */
export type Budget = { left: number };

export type Fetcher = {
  get(url: string, budget?: Budget): Promise<FetchResult>;
  /** Sitemaps listed in the robots.txt of this URL's site. */
  sitemaps(url: string): Promise<string[]>;
};

const CLOSED: Robots = { allows: () => false, crawlDelayMs: 0, sitemaps: [] };

const privateNetworks = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  privateNetworks.addSubnet(network, prefix, "ipv4");
}
// Only global unicast is public in IPv6; NAT64 and 6to4 can wrap private IPv4.
const publicIpv6 = new BlockList();
publicIpv6.addSubnet("2000::", 3, "ipv6");
privateNetworks.addSubnet("2002::", 16, "ipv6");

const isPublicAddress = (address: string) =>
  isIP(address) === 4
    ? !privateNetworks.check(address, "ipv4")
    : publicIpv6.check(address, "ipv6") &&
      !privateNetworks.check(address, "ipv6");

class PrivateAddressError extends Error {}
class BudgetError extends Error {}

/** Runs at connect time, so a name cannot resolve differently after a check. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "");
    if (!addresses.every(({ address }) => isPublicAddress(address))) {
      return callback(new PrivateAddressError(hostname), "");
    }
    if (options.all) return callback(null, addresses);
    const [first] = addresses;
    return callback(null, first?.address ?? "", first?.family);
  });
};

export function createFetcher({
  allowPrivate = false,
  minIntervalMs = 1000,
} = {}): Fetcher {
  const dispatcher = new Agent({
    connect: allowPrivate ? {} : { lookup: publicLookup },
  });
  const queues = new Map<string, Promise<unknown>>();
  const robotsByOrigin = new Map<
    string,
    { robots: Promise<Robots>; expiresAt: number }
  >();

  /** One request at a time per registered domain, with a pause after each. */
  function inTurn(url: URL, pauseMs: number, budget: Budget, isRobots = false) {
    if (budget.left <= 0) return Promise.reject(new BudgetError());
    budget.left--;
    const key = getDomain(url.hostname) ?? url.hostname;
    const result = (queues.get(key) ?? Promise.resolve()).then(() =>
      request(url, isRobots),
    );
    const settled = result
      .catch(() => undefined)
      .then(() => new Promise((done) => setTimeout(done, pauseMs)));
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    return result;
  }

  const isAllowedAddress = (url: URL) =>
    allowPrivate ||
    (url.port === "" && isIP(url.hostname.replace(/^\[|\]$/g, "")) === 0);

  async function request(url: URL, isRobots: boolean) {
    const response = await fetch(url, {
      dispatcher,
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*;q=0.5" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const type = response.headers.get("content-type") ?? "text/html";
    const location = response.headers.get("location");
    // robots.txt counts whatever type the server gives it.
    const readable =
      response.status < 300 && (isRobots || /text|html|xml|json/i.test(type));
    const body = readable
      ? decode(await readLimited(response.body), type)
      : (await response.body?.cancel(), "");
    const nofollow = forbidsFollowing(
      response.headers.get("x-robots-tag") ?? "",
    );
    return { status: response.status, location, body, nofollow };
  }

  /** Follows redirects, checking each hop's address before connecting. */
  async function loadRobots(origin: string, budget: Budget): Promise<Robots> {
    let url = new URL("/robots.txt", origin);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const target = url;
      if (!isAllowedAddress(target)) return CLOSED;
      const reply = await inTurn(target, minIntervalMs, budget, true);
      if (reply.location && URL.canParse(reply.location, url)) {
        url = new URL(reply.location, url);
        if (!/^https?:$/.test(url.protocol)) return CLOSED;
        continue;
      }
      if (reply.status < 300) {
        const robots = parseRobots(reply.body);
        return robots.crawlDelayMs > MAX_CRAWL_DELAY_MS ? CLOSED : robots;
      }
      // RFC 9309: "not there" means no rules, a server error means stay out.
      return reply.status >= 400 && reply.status < 500 && reply.status !== 429
        ? parseRobots("")
        : CLOSED;
    }
    return CLOSED;
  }

  function robotsFor(url: URL, budget: Budget): Promise<Robots> {
    const cached = robotsByOrigin.get(url.origin);
    if (cached && cached.expiresAt > Date.now()) return cached.robots;
    const robots = loadRobots(url.origin, budget);
    const entry = { robots, expiresAt: Date.now() + ROBOTS_TTL_MS };
    robotsByOrigin.set(url.origin, entry);
    // A failure is not an answer worth remembering for a day.
    robots.catch(() => robotsByOrigin.delete(url.origin));
    return robots;
  }

  return {
    async get(start, budget = { left: Infinity }) {
      if (!URL.canParse(start)) return { error: "refused" };
      let url = new URL(start);
      try {
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          const target = url;
          if (!/^https?:$/.test(target.protocol) || !isAllowedAddress(target)) {
            return { error: "refused" };
          }
          const robots = await robotsFor(target, budget);
          if (!robots.allows(target)) return { error: "disallowed" };
          const pause = Math.max(minIntervalMs, robots.crawlDelayMs);
          const reply = await inTurn(target, pause, budget);
          const { status, body, nofollow } = reply;
          if (status < 300 || status >= 400) {
            return { status, url: target.href, body, nofollow };
          }
          if (!reply.location || !URL.canParse(reply.location, target)) break;
          url = new URL(reply.location, target);
        }
        return { error: "unreachable" };
      } catch (error) {
        const refused =
          error instanceof Error && error.cause instanceof PrivateAddressError;
        return { error: refused ? "refused" : "unreachable" };
      }
    },
    async sitemaps(url) {
      const budget = { left: MAX_REDIRECTS };
      const robots = await robotsFor(new URL(url), budget).catch(() => CLOSED);
      return robots.sitemaps;
    },
  };
}

async function readLimited(
  body: AsyncIterable<Uint8Array> | null,
): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    chunks.push(chunk);
    size += chunk.length;
    // Leaving the loop cancels the stream.
    if (size >= MAX_BYTES) break;
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES);
}

/** Names for Shift_JIS that pages use and TextDecoder does not know. */
const SHIFT_JIS_ALIAS = /^(?:cp|ms|windows-?)932$/i;

/** The first declared charset that exists wins: headers are often wrong. */
function decode(bytes: Buffer, contentType: string): string {
  const head = bytes.subarray(0, 4096).toString("latin1");
  const declared = [
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1],
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1],
    /^\s*<\?xml[^>]+encoding\s*=\s*["']([\w-]+)/i.exec(head)?.[1],
  ];
  for (const label of declared) {
    if (!label) continue;
    try {
      const name = SHIFT_JIS_ALIAS.test(label) ? "shift_jis" : label;
      return new TextDecoder(name).decode(bytes);
    } catch {
      // Not a charset. Try the next declaration.
    }
  }
  return bytes.toString("utf8");
}
