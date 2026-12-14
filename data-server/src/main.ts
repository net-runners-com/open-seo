import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { loadConfig } from "./config.ts";
import { createCrawler } from "./crawl/crawler.ts";
import { createFetcher } from "./crawl/fetcher.ts";
import { openStore } from "./crawl/store.ts";
import { openDomainGraph } from "./graph/domain-graph.ts";
import { createServer } from "./server.ts";

const config = loadConfig();
const graph = openDomainGraph(resolve(config.GRAPH_DIR));
const linksDb = resolve(config.LINKS_DB);
mkdirSync(dirname(linksDb), { recursive: true });
const store = openStore(linksDb);
const crawler = createCrawler({ fetcher: createFetcher(), store });
createServer({ graph, store, crawler, token: config.LOCAL_API_TOKEN }).listen(
  config.PORT,
  "127.0.0.1",
  () => console.log(`Local data server on http://127.0.0.1:${config.PORT}`),
);
