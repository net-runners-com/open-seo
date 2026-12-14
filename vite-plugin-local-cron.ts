import type { AddressInfo } from "node:net";
import type { Plugin, PreviewServer, ViteDevServer } from "vite";

/** The rank check trigger in wrangler.jsonc. */
const CRON = "*/5 * * * *";
const INTERVAL_MS = 5 * 60 * 1000;

/**
 * Cloudflare fires cron triggers only for deployed Workers. Off Cloudflare,
 * scheduled rank checks never run unless something calls the handler.
 */
export function localCron(): Plugin {
  const start = ({ httpServer }: ViteDevServer | PreviewServer) => {
    httpServer?.once("listening", () => {
      const { port } = httpServer.address() as AddressInfo;
      const query = new URLSearchParams({ cron: CRON });
      const url = `http://localhost:${port}/cdn-cgi/handler/scheduled?${query}`;
      const timer = setInterval(() => {
        fetch(url).then(
          (response) => {
            if (!response.ok) console.error("[local-cron]", response.status);
          },
          (error: unknown) => console.error("[local-cron]", error),
        );
      }, INTERVAL_MS);
      httpServer.once("close", () => clearInterval(timer));
    });
  };
  return {
    name: "openseo:local-cron",
    configureServer: start,
    configurePreviewServer: start,
  };
}
