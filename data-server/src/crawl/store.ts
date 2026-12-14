import { DatabaseSync } from "node:sqlite";
import type { FoundLink } from "./extract-links.ts";
import type { SiteStatus } from "./site.ts";

export type StoredLink = FoundLink & {
  domainFrom: string;
  urlFrom: string;
  firstSeen: string;
  lastChecked: string;
  /** When the page was last opened and the link was gone. Null while live. */
  lostAt: string | null;
};

export type Store = ReturnType<typeof openStore>;

type LinkRow = {
  id: number;
  domain_from: string;
  url_from: string;
  url_to: string;
  anchor: string;
  item_type: "anchor" | "image";
  rel: string;
  dofollow: number;
  first_seen: string;
  last_checked: string;
  lost_at: string | null;
};

const linkKey = (link: { urlTo: string; anchor: string }) =>
  `${link.urlTo} ${link.anchor}`;

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS crawl_sites (
      id INTEGER PRIMARY KEY,
      target TEXT NOT NULL,
      domain TEXT NOT NULL,
      status TEXT NOT NULL,
      requests INTEGER,
      crawled_at TEXT,
      UNIQUE (target, domain)
    );
    CREATE INDEX IF NOT EXISTS crawl_sites_status ON crawl_sites (status, id);
    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY,
      target TEXT NOT NULL,
      domain_from TEXT NOT NULL,
      url_from TEXT NOT NULL,
      url_to TEXT NOT NULL,
      anchor TEXT NOT NULL,
      item_type TEXT NOT NULL,
      rel TEXT NOT NULL,
      dofollow INTEGER NOT NULL,
      first_seen TEXT NOT NULL,
      last_checked TEXT NOT NULL,
      lost_at TEXT,
      UNIQUE (target, url_from, url_to, anchor)
    );
    -- Work cut short by a restart starts over.
    UPDATE crawl_sites SET status = 'queued' WHERE status = 'running';
  `);

  const enqueue = db.prepare(`
    INSERT INTO crawl_sites (target, domain, status) VALUES (?, ?, 'queued')
    ON CONFLICT (target, domain) DO UPDATE SET status = 'queued'
    WHERE status <> 'running'`);
  const takeNext = db.prepare(`
    UPDATE crawl_sites SET status = 'running'
    WHERE id = (SELECT id FROM crawl_sites WHERE status = 'queued'
                ORDER BY id LIMIT 1)
    RETURNING target, domain`);
  const finish = db.prepare(`
    UPDATE crawl_sites SET status = ?, requests = ?, crawled_at = ?
    WHERE target = ? AND domain = ?`);
  const pageLinks = db.prepare(`
    SELECT id, url_to, anchor FROM links WHERE target = ? AND url_from = ?`);
  const markLost = db.prepare(`
    UPDATE links SET last_checked = :now, lost_at = coalesce(lost_at, :now)
    WHERE id = :id`);
  const insertLink = db.prepare(`
    INSERT INTO links (target, domain_from, url_from, url_to, anchor,
      item_type, rel, dofollow, first_seen, last_checked)
    VALUES (:target, :domainFrom, :urlFrom, :urlTo, :anchor,
      :itemType, :rel, :dofollow, :now, :now)`);
  const updateLink = db.prepare(`
    UPDATE links SET anchor = :anchor, item_type = :itemType, rel = :rel,
      dofollow = :dofollow, last_checked = :now, lost_at = NULL
    WHERE id = :id`);
  const selectLinks = db.prepare(
    "SELECT * FROM links WHERE target = ? ORDER BY id",
  );
  const listSites = db.prepare(`
    SELECT domain, CASE WHEN status IN ('queued', 'running') THEN NULL
                        ELSE crawled_at END AS crawled_at
    FROM crawl_sites WHERE target = ? ORDER BY crawled_at, id`);
  const countSites = db.prepare(`
    SELECT count(*) FILTER (WHERE status IN ('queued', 'running')) AS waiting,
           count(*) FILTER (WHERE status NOT IN ('queued', 'running')) AS checked
    FROM crawl_sites WHERE target = ?`);
  const countLinks = db.prepare(`
    SELECT count(*) AS links, count(DISTINCT domain_from) AS sites
    FROM links WHERE target = ? AND lost_at IS NULL`);

  const transaction = (run: () => void) => {
    db.exec("BEGIN");
    try {
      run();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  return {
    enqueue(target: string, domains: string[]) {
      transaction(() => {
        for (const domain of domains) enqueue.run(target, domain);
      });
    },
    takeNext() {
      return takeNext.get() as { target: string; domain: string } | undefined;
    },
    finish(
      site: { target: string; domain: string },
      status: SiteStatus,
      requests: number,
    ) {
      const now = new Date().toISOString();
      finish.run(status, requests, now, site.target, site.domain);
    },
    /** The page was opened and these are all its links to the target. */
    savePage(
      target: string,
      domainFrom: string,
      urlFrom: string,
      links: FoundLink[],
    ) {
      const now = new Date().toISOString();
      const found = new Map(links.map((link) => [linkKey(link), link]));
      transaction(() => {
        const known = pageLinks.all(target, urlFrom) as unknown as Pick<
          LinkRow,
          "id" | "url_to" | "anchor"
        >[];
        const byKey = new Map(
          known.map((row) => [
            linkKey({ urlTo: row.url_to, anchor: row.anchor }),
            row,
          ]),
        );
        const unseen = new Set(
          [...byKey].filter(([key]) => !found.has(key)).map(([, row]) => row),
        );
        for (const [key, link] of found) {
          // A link whose text changed is still the same link.
          const row =
            byKey.get(key) ??
            unseen.values().find((other) => other.url_to === link.urlTo);
          if (row) unseen.delete(row);
          const { urlTo, anchor, itemType } = link;
          const state = {
            ...{ anchor, itemType, now },
            rel: link.rel.join(" "),
            dofollow: Number(link.dofollow),
          };
          if (row) updateLink.run({ ...state, id: row.id });
          else {
            insertLink.run({ ...state, target, domainFrom, urlFrom, urlTo });
          }
        }
        for (const { id } of unseen) markLost.run({ id, now });
      });
    },
    links(target: string): StoredLink[] {
      const rows = selectLinks.all(target) as unknown as LinkRow[];
      return rows.map((row) => ({
        domainFrom: row.domain_from,
        urlFrom: row.url_from,
        urlTo: row.url_to,
        anchor: row.anchor,
        itemType: row.item_type,
        rel: row.rel.split(" ").filter(Boolean),
        dofollow: row.dofollow === 1,
        firstSeen: row.first_seen,
        lastChecked: row.last_checked,
        lostAt: row.lost_at,
      }));
    },
    /** Every site tried, longest ago first. No date while it is waiting. */
    sites(target: string): { domain: string; crawledAt: string | null }[] {
      return listSites.all(target).map((row) => ({
        domain: String(row.domain),
        crawledAt: row.crawled_at === null ? null : String(row.crawled_at),
      }));
    },
    progress(target: string) {
      const sites = countSites.get(target);
      const live = countLinks.get(target);
      return {
        waiting: Number(sites?.waiting),
        checked: Number(sites?.checked),
        sitesWithLinks: Number(live?.sites),
        links: Number(live?.links),
      };
    },
  };
}
