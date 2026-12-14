import type { SerpItem, SerpPage } from "../types.ts";

/**
 * Runs inside the page via page.evaluate, so it must stay self-contained: no
 * imports and no closure over module scope.
 *
 * Nothing keys off Google's class names, which rotate. Everything is anchored
 * on text shape, ARIA roles and stable attributes.
 */
export function extractSerp(): SerpPage {
  const text = (el: Element | null | undefined) =>
    (el as HTMLElement | null | undefined)?.innerText ?? "";
  const lines = (el: Element) =>
    text(el)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  const top = (el: Element) =>
    Math.round(el.getBoundingClientRect().top + window.scrollY);
  const isVisible = (el: Element) => el.getBoundingClientRect().height > 0;
  const isGoogle = (host: string) =>
    /(^|\.)google\.[a-z.]+$/.test(host) ||
    host.endsWith(".googleusercontent.com");
  const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, "");

  const externalUrl = (href: string): URL | null => {
    let url: URL;
    try {
      url = new URL(href, location.href);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(url.protocol)) return null;
    if (!isGoogle(url.hostname)) return url;
    // Google redirects sometimes carry the destination in the clear.
    for (const name of ["url", "q"]) {
      const target = url.searchParams.get(name);
      if (url.pathname !== "/search" && target?.match(/^https?:\/\//)) {
        const inner = new URL(target);
        if (!isGoogle(inner.hostname)) return inner;
      }
    }
    return null;
  };

  // "https://example.com › path" -> "example.com"
  const citeHost = (cite: Element | null): string | null => {
    const first = (cite?.textContent ?? "").trim().split(/[\s›»]/)[0] ?? "";
    if (!first.includes(".")) return null;
    try {
      const host = new URL(
        first.startsWith("http") ? first : `https://${first}`,
      ).hostname;
      return isGoogle(host) ? null : host;
    } catch {
      return null;
    }
  };

  const root =
    document.querySelector("#rso") ??
    document.querySelector("#search") ??
    document.querySelector("#main") ??
    document.body;

  // ── organic ──────────────────────────────────────────────────────────────
  const AD_LABEL = /^(スポンサー(広告)?|Sponsored( results?)?)$/i;
  const FEATURE_ANCESTOR =
    '#tads, #tadsb, #taw, [data-text-ad], [data-initq], [role="feed"]';
  const organic: SerpItem[] = [];
  const organicBlocks: Element[] = [];

  // The outermost result block: sitelinks and indented hits sit inside it and
  // are not separate rankings.
  const resultBlock = (heading: Element): Element => {
    let block: Element | null = null;
    for (
      let el: Element | null = heading;
      el && el !== root;
      el = el.parentElement
    ) {
      if (el.hasAttribute("data-rpos")) block = el;
    }
    if (block) return block;
    // No markers (mobile, older layouts): the direct child of the list, unless
    // that child wraps several cited results.
    let child: Element = heading;
    while (child.parentElement && child.parentElement !== root) {
      child = child.parentElement;
    }
    if (child.querySelectorAll("cite").length <= 1) return child;
    return heading.closest("a[href]")?.parentElement ?? heading;
  };

  // Desktop titles are <h3>; mobile uses a level-3 heading role instead.
  for (const heading of root.querySelectorAll(
    'h3, [role="heading"][aria-level="3"]',
  )) {
    const link =
      heading.closest<HTMLAnchorElement>("a[href]") ??
      heading.querySelector<HTMLAnchorElement>("a[href]");
    if (!link || !isVisible(heading)) continue;
    if (heading.closest(FEATURE_ANCESTOR)) continue;
    const block = resultBlock(heading);
    if (organicBlocks.some((seen) => seen === block || seen.contains(block))) {
      continue;
    }
    const blockLines = lines(block);
    if (AD_LABEL.test(blockLines[0] ?? "")) continue;

    const url = externalUrl(link.href);
    const host = url?.hostname ?? citeHost(block.querySelector("cite"));
    if (!host) continue;

    const title = (heading.textContent ?? "").trim();
    // The snippet follows the last of title / breadcrumb, whichever is lower.
    const cite = (block.querySelector("cite")?.textContent ?? "").trim();
    let from = -1;
    blockLines.forEach((line, index) => {
      if (line === title || (cite && line.includes(cite))) from = index;
    });
    const description = blockLines
      .slice(from + 1)
      .join(" ")
      .trim();

    organicBlocks.push(block);
    organic.push({
      type: "organic",
      rankGroup: organic.length + 1,
      domain: bareHost(host),
      url: url?.href ?? null,
      title,
      description: description || null,
      pixelTop: top(heading),
    });
  }

  // ── features ─────────────────────────────────────────────────────────────
  const LABELS: [string, RegExp][] = [
    ["paid", AD_LABEL],
    ["ai_overview", /^(AI による概要|AI Overview)$/],
    ["people_also_ask", /^(関連する質問|People also ask)$/],
    ["related_searches", /^(他の人はこちらも検索|People also search for)$/],
    ["video", /^(動画|Videos)$/],
  ];
  const features: SerpItem[] = [];
  const aiCitations: SerpPage["aiCitations"] = [];
  const feature = (type: string, el: Element): SerpItem => ({
    type,
    rankGroup: null,
    domain: null,
    url: null,
    title: null,
    description: null,
    pixelTop: top(el),
  });

  const visible = [...document.body.querySelectorAll("*")].filter(isVisible);
  for (const [type, label] of LABELS) {
    // A block is headed by its label and swallows no organic result: Google
    // shares wrappers between features and the list below them.
    const blocks = visible.filter(
      (el) =>
        label.test(lines(el)[0] ?? "") &&
        !organicBlocks.some((o) => el.contains(o)),
    );
    for (const block of blocks) {
      if (blocks.some((o) => o !== block && o.contains(block))) continue;
      const item = feature(type, block);
      if (
        features.some(
          (f) =>
            f.type === type &&
            Math.abs((f.pixelTop ?? 0) - (item.pixelTop ?? 0)) < 20,
        )
      ) {
        continue;
      }
      features.push(item);
      if (type !== "ai_overview") continue;
      for (const anchor of block.querySelectorAll<HTMLAnchorElement>(
        "a[href]",
      )) {
        const url = externalUrl(anchor.href);
        if (!url || aiCitations.some((c) => c.url === url.href)) continue;
        aiCitations.push({ url: url.href, domain: bareHost(url.hostname) });
      }
    }
  }

  const localPack =
    document.querySelector('[role="feed"]') ??
    [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].find(
      (a) => isVisible(a) && /[?&]tbm=lcl|[?&]udm=1(&|$)/.test(a.href),
    );
  if (localPack && isVisible(localPack)) {
    features.push(feature("local_pack", localPack));
  }

  const EMPTY =
    /に一致する(情報|結果)は見つかりませんでした|did not match any documents/;
  const items = [...organic, ...features].sort(
    (a, b) => (a.pixelTop ?? 0) - (b.pixelTop ?? 0),
  );
  return {
    items,
    aiCitations,
    confirmedEmpty: organic.length === 0 && EMPTY.test(text(document.body)),
  };
}
