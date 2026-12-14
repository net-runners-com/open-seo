import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createFetcher } from "../src/crawl/fetcher.ts";

async function serve(t: TestContext, listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const html = { "Content-Type": "text/html" };

test("never connects to private addresses", async (t) => {
  let hits = 0;
  const base = await serve(t, (_request, response) => {
    hits++;
    response.end("secret");
  });
  const fetcher = createFetcher();
  const port = new URL(base).port;
  for (const url of [
    base,
    `http://localhost:${port}/`,
    "http://localhost/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://169.254.169.254/latest/meta-data/",
    "file:///etc/passwd",
  ]) {
    assert.deepEqual(await fetcher.get(url), { error: "refused" }, url);
  }
  assert.equal(hits, 0);
});

test("obeys robots.txt and treats a broken one as closed", async (t) => {
  const seen: string[] = [];
  const listen =
    (robotsStatus: number): RequestListener =>
    (request, response) => {
      seen.push(request.url ?? "");
      if (request.url === "/robots.txt") {
        response.writeHead(robotsStatus);
        response.end("User-agent: *\nDisallow: /no");
        return;
      }
      response.writeHead(200, html);
      response.end("ok");
    };
  const open = await serve(t, listen(200));
  const broken = await serve(t, listen(503));
  const fetcher = createFetcher({ allowPrivate: true, minIntervalMs: 0 });
  assert.deepEqual(await fetcher.get(`${open}/no/x`), { error: "disallowed" });
  assert.equal((await fetcher.get(`${open}/yes`)).status, 200);
  assert.deepEqual(await fetcher.get(`${broken}/`), { error: "disallowed" });
  // One robots.txt request per site, and no page the rules forbid.
  assert.deepEqual(seen, ["/robots.txt", "/yes", "/robots.txt"]);
});

test("checks robots.txt again where a redirect leads", async (t) => {
  const closed = await serve(t, (request, response) => {
    response.writeHead(200, html);
    response.end(
      request.url === "/robots.txt" ? "User-agent: *\nDisallow: /" : "page",
    );
  });
  const base = await serve(t, (request, response) => {
    if (request.url === "/robots.txt") return response.writeHead(404).end();
    if (request.url === "/loop") {
      return response.writeHead(302, { Location: "/loop" }).end();
    }
    return response.writeHead(302, { Location: `${closed}/x` }).end();
  });
  const fetcher = createFetcher({ allowPrivate: true, minIntervalMs: 0 });
  assert.deepEqual(await fetcher.get(`${base}/`), { error: "disallowed" });
  assert.deepEqual(await fetcher.get(`${base}/loop`), { error: "unreachable" });
});

test("decodes Japanese charsets and stops at the size limit", async (t) => {
  // "税理士" in Shift_JIS, declared only in the markup.
  const sjis = Buffer.concat([
    Buffer.from('<meta charset="Shift_JIS">'),
    Buffer.from([0x90, 0xc5, 0x97, 0x9d, 0x8e, 0x6d]),
  ]);
  const base = await serve(t, (request, response) => {
    if (request.url === "/robots.txt") return response.writeHead(404).end();
    response.writeHead(200, html);
    if (request.url === "/sjis") return response.end(sjis);
    const chunk = Buffer.alloc(1 << 20, "a");
    const more = () => {
      while (!response.destroyed && response.write(chunk));
    };
    response.on("drain", more);
    more();
    return response;
  });
  const fetcher = createFetcher({ allowPrivate: true, minIntervalMs: 0 });
  const page = await fetcher.get(`${base}/sjis`);
  assert.match("body" in page ? page.body : "", /税理士$/);
  const endless = await fetcher.get(`${base}/endless`);
  assert.equal("body" in endless ? endless.body.length : 0, 3_000_000);
});

test("spaces out requests to one domain, whoever asks", async (t) => {
  const times: number[] = [];
  const base = await serve(t, (_request, response) => {
    times.push(performance.now());
    response.writeHead(200, html);
    response.end("");
  });
  const fetcher = createFetcher({ allowPrivate: true, minIntervalMs: 80 });
  await Promise.all([fetcher.get(`${base}/a`), fetcher.get(`${base}/b`)]);
  assert.equal(times.length, 3);
  for (let i = 1; i < times.length; i++) {
    assert.ok((times[i] ?? 0) - (times[i - 1] ?? 0) >= 70);
  }
});
