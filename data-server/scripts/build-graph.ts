import { resolve } from "node:path";
import { buildIndex } from "../src/graph/build-index.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: npm run build:graph -- <release folder>");
  process.exit(1);
}
const startedAt = Date.now();
const meta = await buildIndex(resolve(dir));
console.log(JSON.stringify(meta, null, 2));
console.log(`Indexed in ${Math.round((Date.now() - startedAt) / 1000)} s`);
