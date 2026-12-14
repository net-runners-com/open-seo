import { z } from "zod";

const configSchema = z.object({
  LOCAL_API_TOKEN: z.string().min(16),
  PORT: z.coerce.number().int().default(8795),
  /** Folder of one downloaded and indexed Common Crawl release. */
  GRAPH_DIR: z.string().min(1),
});

export const loadConfig = () => configSchema.parse(process.env);
