import { Parser } from "htmlparser2";
import { getDomain } from "tldts";
import { forbidsFollowing, isAddressed } from "./robots.ts";

export type FoundLink = {
  urlTo: string;
  anchor: string;
  itemType: "anchor" | "image";
  rel: string[];
  dofollow: boolean;
};

const NOT_FOLLOWED = new Set(["nofollow", "ugc", "sponsored"]);
/** Nobody reads more than this; a page can hold 100,000 links to one site. */
const MAX_LINKS = 500;
const MAX_ANCHOR = 500;
const MAX_URL = 2000;
/** Their text is not shown, yet CSS-in-JS puts them inside links. */
const CODE = new Set(["style", "script"]);
const NOT_A_PAGE =
  /\.(?:jpe?g|png|gif|webp|svg|ico|pdf|zip|css|js|xml|json|mp[34]|woff2?|docx?|xlsx?|pptx?)$/i;

export const isOnDomain = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

export function toUrl(href: string, base: string): URL | null {
  const url = URL.canParse(href, base) ? new URL(href, base) : null;
  return url && /^https?:$/.test(url.protocol) ? url : null;
}

/** Links to `target` on this page, plus the same-site pages it leads to. */
export function extractPage(
  html: string,
  pageUrl: string,
  target: string,
  /** The page said so in a header. */
  nofollow = false,
): { links: FoundLink[]; internal: string[] } {
  const site = getDomain(pageUrl) ?? new URL(pageUrl).hostname;
  const links: FoundLink[] = [];
  const internal = new Set<string>();
  let base = pageUrl;
  let pageNofollow = nofollow;
  let inCode = false;
  let open: { link: FoundLink; text: string; alt: string | null } | null = null;

  const close = () => {
    if (!open) return;
    const text = open.text.replace(/\s+/g, " ").trim();
    open.link.anchor = (text || (open.alt ?? "").trim()).slice(0, MAX_ANCHOR);
    if (!text && open.alt !== null) open.link.itemType = "image";
    if (links.length < MAX_LINKS) links.push(open.link);
    open = null;
  };

  const parser = new Parser({
    onopentag(name, attributes) {
      if (name === "base" && attributes.href) {
        base = toUrl(attributes.href, pageUrl)?.href ?? base;
      }
      if (name === "meta" && isAddressed(attributes.name ?? "")) {
        pageNofollow ||= forbidsFollowing(attributes.content ?? "");
      }
      if (name === "img" && open) open.alt ??= attributes.alt ?? "";
      if (CODE.has(name)) inCode = true;
      if (name !== "a") return;
      close();
      const url = toUrl(attributes.href ?? "", base);
      if (!url || url.href.length > MAX_URL) return;
      if (isOnDomain(url.hostname, target)) {
        const rel = (attributes.rel ?? "")
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        open = {
          link: {
            urlTo: url.href,
            anchor: "",
            itemType: "anchor",
            rel,
            dofollow: !rel.some((token) => NOT_FOLLOWED.has(token)),
          },
          text: "",
          alt: null,
        };
      } else if (
        isOnDomain(url.hostname, site) &&
        !NOT_A_PAGE.test(url.pathname)
      ) {
        url.hash = "";
        internal.add(url.href);
      }
    },
    ontext(text) {
      if (open && !inCode) open.text += text;
    },
    onclosetag(name) {
      if (CODE.has(name)) inCode = false;
      if (name === "a") close();
    },
  });
  parser.end(html);
  close();

  if (!pageNofollow) return { links, internal: [...internal] };
  for (const link of links) link.dofollow = false;
  return { links, internal: [] };
}
