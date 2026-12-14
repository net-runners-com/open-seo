import { z } from "zod";

/** `NAME=` in .env means not set. */
const optionalText = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const configSchema = z.object({
  LOCAL_API_TOKEN: z.string().min(16),
  PORT: z.coerce.number().int().default(8795),
  /** Folder of one downloaded and indexed Common Crawl release. */
  GRAPH_DIR: z.string().min(1),
  /** An older release, to tell which referring domains are new or gone. */
  PREVIOUS_GRAPH_DIR: optionalText,
  /** Free, from Bing Webmaster Tools. Keyword research needs it. */
  BING_WEBMASTER_API_KEY: optionalText,
  /** SQLite file that keeps the links found by crawling. */
  LINKS_DB: z.string().min(1).default("data/links.sqlite"),
});

export const loadConfig = () => configSchema.parse(process.env);
