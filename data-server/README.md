# Local data server

Answers the DataForSEO calls OpenSEO makes, from data kept on this machine.
Today it covers backlinks at the domain level: which domains link to a site.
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

## What the numbers mean

- **Referring domains** come from one Common Crawl release, so they are weeks to
  months old and only include pages it crawled. Subdomains count as their parent.
- **Rank** is our estimate: 0 to 100 on a log scale of referring domains.
- **`-`** means not collected, never zero.
