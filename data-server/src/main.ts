import { resolve } from "node:path";
import { loadConfig } from "./config.ts";
import { openDomainGraph } from "./graph/domain-graph.ts";
import { createServer } from "./server.ts";

const config = loadConfig();
const graph = openDomainGraph(resolve(config.GRAPH_DIR));
createServer({ graph, token: config.LOCAL_API_TOKEN }).listen(
  config.PORT,
  "127.0.0.1",
  () => console.log(`Local data server on http://127.0.0.1:${config.PORT}`),
);
