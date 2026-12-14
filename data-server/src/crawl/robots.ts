/** Product token robots.txt authors can address, and the start of our UA. */
export const CRAWLER_NAME = "OpenSEO-LocalCrawler";

export type Robots = {
  allows(url: URL): boolean;
  crawlDelayMs: number;
  sitemaps: string[];
};

const AGENT = /^([a-z0-9_-]+)\s*:/;
const HAS_VALUE = /^(?:max-|unavailable_after)/;

/**
 * Reads robots directives as they appear in an X-Robots-Tag header or a meta
 * tag. Google counts as well: what it may not follow is no use as a backlink.
 */
export function forbidsFollowing(directives: string): boolean {
  let applies = true;
  return directives
    .toLowerCase()
    .split(",")
    .some((token) => {
      let rule = token.trim();
      const agent = HAS_VALUE.test(rule) ? null : AGENT.exec(rule);
      if (agent) {
        applies = isAddressed(agent[1] ?? "");
        rule = rule.slice(agent[0].length).trim();
      }
      return applies && (rule === "nofollow" || rule === "none");
    });
}

export const isAddressed = (agent: string) =>
  ["robots", "googlebot", CRAWLER_NAME.toLowerCase()].includes(
    agent.toLowerCase(),
  );

type Rule = {
  allow: boolean;
  matches: (path: string) => boolean;
  length: number;
};
type Group = { agents: string[]; rules: Rule[]; delaySeconds: number };

/** RFC 9309: our own group if there is one, else `*`; longest match wins. */
export function parseRobots(text: string): Robots {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let readingAgents = false;

  for (const raw of text.split(/\r\n?|\n/)) {
    const [line = ""] = raw.split("#", 1);
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (field === "sitemap" && value) sitemaps.push(value);
    if (field === "user-agent") {
      if (!readingAgents)
        groups.push({ agents: [], rules: [], delaySeconds: 0 });
      groups.at(-1)?.agents.push(value.toLowerCase());
      readingAgents = true;
      continue;
    }
    if (!["allow", "disallow", "crawl-delay"].includes(field)) continue;
    readingAgents = false;
    const group = groups.at(-1);
    // An empty Disallow means "nothing is disallowed".
    if (!group || !value) continue;
    if (field === "crawl-delay") {
      group.delaySeconds = Math.max(0, Number(value) || 0);
    } else {
      const pattern = normalizePath(value);
      group.rules.push({
        allow: field === "allow",
        matches: toMatcher(pattern),
        length: pattern.length,
      });
    }
  }

  const ours = CRAWLER_NAME.toLowerCase();
  const named = groups.filter((group) => group.agents.includes(ours));
  const active =
    named.length > 0
      ? named
      : groups.filter((group) => group.agents.includes("*"));
  const rules = active.flatMap((group) => group.rules);

  return {
    sitemaps,
    crawlDelayMs:
      1000 * Math.max(0, ...active.map((group) => group.delaySeconds)),
    allows(url) {
      const path = normalizePath(url.pathname + url.search);
      let best: Rule | null = null;
      for (const rule of rules) {
        if (!rule.matches(path)) continue;
        const wins =
          !best ||
          rule.length > best.length ||
          (rule.length === best.length && rule.allow);
        if (wins) best = rule;
      }
      return best?.allow ?? true;
    },
  };
}

/** Rules may hold raw characters or either case of percent-encoding. */
const normalizePath = (path: string) =>
  path
    .replace(/[^\x00-\x7f]+/g, encodeURIComponent)
    .replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());

/** `*` matches anything and a final `$` anchors. No regex: patterns are theirs. */
function toMatcher(value: string): (path: string) => boolean {
  const anchored = value.endsWith("$");
  const [head = "", ...parts] = (anchored ? value.slice(0, -1) : value).split(
    "*",
  );
  return (path) => {
    if (!path.startsWith(head)) return false;
    let at = head.length;
    for (const [i, part] of parts.entries()) {
      if (anchored && i === parts.length - 1) {
        return path.length - part.length >= at && path.endsWith(part);
      }
      const found = path.indexOf(part, at);
      if (found === -1) return false;
      at = found + part.length;
    }
    return !anchored || at === path.length;
  };
}
