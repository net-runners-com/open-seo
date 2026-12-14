# Local data server

Answers the DataForSEO calls OpenSEO makes, from data kept on this machine.
Today it covers backlinks: which domains link to a site and, once you have it
look for them, the linking pages. It also runs Lighthouse for Site Audit, with
the Google Chrome installed here.
Everything else returns an error that says it is not available yet.

Needs Node 24 and about 10 GB of disk.

Google pages are read with the rank runner's browser (`runner/lib/browser.mjs`,
cloakbrowser), so `npm --prefix data-server run setup` also installs `runner/`.

## Set up

1. Install: `npm --prefix data-server install`
2. Download a [Common Crawl domain graph](https://commoncrawl.org/web-graphs)
   (about 5 GB) into `data-server/data/commoncrawl/<release>/`. Three files are
   needed, with their names unchanged:
   - `<release>-domain-t.graph`
   - `<release>-domain-t.properties`
   - `<release>-domain-vertices.txt.gz`
3. Index it (about a minute, 1 GB of memory):
   `npm --prefix data-server run build:graph -- data/commoncrawl/<release>`
4. Copy `.env.example` to `.env` and set `LOCAL_API_TOKEN` and `GRAPH_DIR`.
5. In OpenSEO's `.env.local`, set `DATAFORSEO_BASE_URL=http://127.0.0.1:8795`
   and `DATAFORSEO_API_KEY` to the base64 of `local:<LOCAL_API_TOKEN>`.
6. Start it with `npm --prefix data-server start`, then start OpenSEO.

To go back to DataForSEO, remove `DATAFORSEO_BASE_URL` and restore your key.

## Finding linking pages

The graph knows domains, not pages. **Find linking pages** on the Backlinks page
visits 100 referring sites at a time and keeps what it finds in
`data/links.sqlite`. It looks at the home page, the site's WordPress search if it
has one, and the sitemap, so it misses pages that none of those lead to.

The crawler names itself (`OpenSEO-LocalCrawler`), obeys `robots.txt`, makes at
most one request a second and 30 in total per site, and leaves when a site
refuses it. Known links are checked again when you view them, once a day at most.

## New and lost domains

With a second, older release, the Backlinks page lists the referring domains that
only one of the two has. Download and index it as above, then set
`PREVIOUS_GRAPH_DIR`. Choose one that shares no crawl months with the current
release. Each release misses pages, so a domain that is gone from the list may
still link to you.

## Keyword research

Keyword Research lists related searches from Bing Webmaster Tools. It is free.
Searches that contain your keyword come first. The rest are whatever else the
same people searched for, so some have nothing to do with it.

1. Sign in to [Bing Webmaster Tools](https://www.bing.com/webmasters), add a site
   you own, and create a key under Settings > API access.
2. Set `BING_WEBMASTER_API_KEY` in `.env`, then restart this server.

## What the numbers mean

- **Keyword volume** is how often Bing showed results for a keyword in 30 days.
  Google's numbers are much larger. Use Bing's to compare keywords, not to
  estimate traffic. OpenSEO does not save them as a keyword's volume.
- **Referring domains** come from one Common Crawl release, so they are weeks to
  months old and only include pages it crawled. Subdomains count as their parent.
- **Rank** is our estimate: 0 to 100 on a log scale of referring domains.
- **First seen** is when this server first found the link, not when it was made.
- **Top pages** count confirmed links only, not every link to the page.
- **`-`** means not collected, never zero.
