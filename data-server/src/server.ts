import { timingSafeEqual } from "node:crypto";
import type * as http from "node:http";
import { z } from "zod";
import { linkChanges } from "./backlinks/changes.ts";
import { BACKLINK_ENDPOINTS, type Sources } from "./backlinks/endpoints.ts";
import { RequestError } from "./backlinks/filters.ts";
import { crawlProgress, startCrawl } from "./crawl/endpoints.ts";
import type { DomainGraph } from "./graph/domain-graph.ts";
import type { KeywordSearch } from "./keywords/bing.ts";
import type { Lighthouse } from "./lighthouse/lighthouse.ts";

const MAX_BODY_BYTES = 1_000_000;
/** Not a DataForSEO code: OpenSEO shows the message to the user as is. */
const CANNOT_ANSWER = 59000;

type Options = Sources & {
  token: string;
  /** An earlier release to compare with. */
  previous: DomainGraph | null;
  lighthouse: Lighthouse;
  searchKeywords: KeywordSearch;
};
type Reply = { status: number; body: unknown };

export function createHandler(options: Options): http.RequestListener {
  const credentials = Buffer.from(`local:${options.token}`).toString("base64");
  const expected = Buffer.from(`Basic ${credentials}`);

  return (request, response) => {
    const send = ({ status, body }: Reply) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const given = Buffer.from(request.headers.authorization ?? "");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      send({ status: 401, body: envelopeError(40100, "Wrong local token") });
      return;
    }
    handle(request, options).then(send, (error: unknown) => {
      console.error(request.method, request.url, error);
      send({ status: 500, body: envelopeError(50000, "Internal error") });
    });
  };
}

async function handle(
  request: http.IncomingMessage,
  sources: Options,
): Promise<Reply> {
  const url = new URL(request.url ?? "/", "http://localhost");
  const path = url.pathname;
  if (request.method === "GET" && path === "/local/status") {
    const { release, domains, links } = sources.graph;
    return { status: 200, body: { backlinks: { release, domains, links } } };
  }
  if (request.method === "GET" && path === "/local/crawl") {
    const target = url.searchParams.get("target");
    return answerLocal(() => crawlProgress(sources, { target }));
  }
  if (request.method === "GET" && path === "/local/changes") {
    const target = url.searchParams.get("target");
    return answerLocal(() => linkChanges(sources, { target }));
  }
  const body = await readBody(request);
  if (body === null) {
    return { status: 413, body: envelopeError(40000, "Request too large") };
  }
  if (path === "/local/crawl") {
    return answerLocal(() => startCrawl(sources, parseTask(body)));
  }
  if (path === "/local/keywords") {
    return answerLocal(() => sources.searchKeywords(parseTask(body)));
  }
  return { status: 200, body: envelope(await runTask(path, body, sources)) };
}

/** Bodies are a list of tasks, as at DataForSEO. OpenSEO sends one at a time. */
function parseTask(body: string): unknown {
  return z.array(z.unknown()).length(1).parse(JSON.parse(body))[0];
}

/** Our own endpoints have no DataForSEO task to fail, so they fail as HTTP. */
async function answerLocal(run: () => unknown): Promise<Reply> {
  try {
    return { status: 200, body: await run() };
  } catch (error) {
    if (
      error instanceof RequestError ||
      error instanceof z.ZodError ||
      error instanceof SyntaxError
    ) {
      return { status: 400, body: envelopeError(CANNOT_ANSWER, error.message) };
    }
    throw error;
  }
}

/**
 * Failures come back as a failed task on HTTP 200, as DataForSEO does, so
 * OpenSEO neither retries them nor reads them as an empty result.
 */
async function runTask(path: string, body: string, sources: Options) {
  const task = (
    status_code: number,
    status_message: string,
    result: unknown[] | null = null,
  ) => ({
    status_code,
    status_message,
    cost: 0,
    path: path.split("/").filter(Boolean),
    result_count: result?.length ?? 0,
    result,
  });

  const backlinks = BACKLINK_ENDPOINTS[path];
  const handler =
    path === "/v3/on_page/lighthouse/live/json"
      ? sources.lighthouse
      : backlinks && ((task: unknown) => backlinks(sources, task));
  if (!handler) {
    return task(
      CANNOT_ANSWER,
      `${path} is not supported by the local data server yet`,
    );
  }
  try {
    return task(20000, "Ok.", [await handler(parseTask(body))]);
  } catch (error) {
    if (error instanceof RequestError)
      return task(CANNOT_ANSWER, error.message);
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return task(40501, `Invalid request: ${error.message}`);
    }
    throw error;
  }
}

const envelope = (task: unknown) => ({
  status_code: 20000,
  status_message: "Ok.",
  tasks: [task],
});
const envelopeError = (status_code: number, status_message: string) => ({
  status_code,
  status_message,
  tasks: [],
});

async function readBody(request: http.IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
