import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { loadConfig } from "./config.ts";
import { createCrawler } from "./crawl/crawler.ts";
import { createFetcher } from "./crawl/fetcher.ts";
import { openStore } from "./crawl/store.ts";
import { openDomainGraph } from "./graph/domain-graph.ts";
import { createKeywordSearch } from "./keywords/bing.ts";
import { createLighthouse } from "./lighthouse/lighthouse.ts";
import { createHandler } from "./server.ts";

const config = loadConfig();
const graph = openDomainGraph(resolve(config.GRAPH_DIR));
const previous = config.PREVIOUS_GRAPH_DIR
  ? openDomainGraph(resolve(config.PREVIOUS_GRAPH_DIR))
  : null;

// Take the port first: a second copy must stop before it touches the queue.
const server = createServer().listen(config.PORT, "127.0.0.1");
await once(server, "listening");

const linksDb = resolve(config.LINKS_DB);
mkdirSync(dirname(linksDb), { recursive: true });
const store = openStore(linksDb);
const crawler = createCrawler({ fetcher: createFetcher(), store });
server.on(
  "request",
  createHandler({
    graph,
    previous,
    store,
    crawler,
    lighthouse: createLighthouse(),
    searchKeywords: createKeywordSearch(config.BING_WEBMASTER_API_KEY),
    token: config.LOCAL_API_TOKEN,
  }),
);
console.log(`Local data server on http://127.0.0.1:${config.PORT}`);
