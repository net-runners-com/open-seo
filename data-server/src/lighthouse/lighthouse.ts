import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { z } from "zod";
import { RequestError } from "../backlinks/filters.ts";

const TIMEOUT_MS = 90_000;
const MAX_REPORT_BYTES = 50_000_000;
const CLI = fileURLToPath(
  new URL("../../node_modules/lighthouse/cli/index.js", import.meta.url),
);

const taskSchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
  for_mobile: z.boolean().default(false),
});
const reportSchema = z.looseObject({
  categories: z.record(z.string(), z.unknown()),
  audits: z.record(z.string(), z.unknown()),
  runtimeError: z
    .object({ code: z.string(), message: z.string().optional() })
    .optional(),
});

type Run = (url: string, strategy: "mobile" | "desktop") => Promise<unknown>;
export type Lighthouse = (task: unknown) => Promise<Record<string, unknown>>;

/** One check at a time: two on one machine slow each other's scores down. */
export function createLighthouse(run: Run = runCli): Lighthouse {
  let previous: Promise<unknown> = Promise.resolve();
  return async (task) => {
    const { url, for_mobile } = taskSchema.parse(task);
    const current = previous.then(() =>
      run(url, for_mobile ? "mobile" : "desktop"),
    );
    previous = current.catch(() => {});
    const report = reportSchema.parse(await current);
    if (report.runtimeError) {
      const { code, message } = report.runtimeError;
      // OpenSEO recognises this wording as a fault of the page, not of ours.
      throw new RequestError(
        `Lighthouse encountered an error with the following code: ${code}. ${message ?? ""}`.trim(),
      );
    }
    return report;
  };
}

const runCli: Run = async (url, strategy) => {
  const args = [
    CLI,
    url,
    "--output=json",
    "--quiet",
    "--chrome-flags=--headless=new",
    "--only-categories=performance,accessibility,best-practices,seo",
    "--disable-full-page-screenshot",
    "--no-enable-error-reporting",
    ...(strategy === "desktop" ? ["--preset=desktop"] : []),
  ];
  try {
    const { stdout } = await promisify(execFile)(process.execPath, args, {
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_REPORT_BYTES,
    });
    return JSON.parse(stdout);
  } catch (error) {
    // A page that fails to load still prints its report, then exits with 1.
    const stdout = (error as { stdout?: string }).stdout;
    if (stdout) return JSON.parse(stdout);
    const { killed, stderr } = error as { killed?: boolean; stderr?: string };
    throw new RequestError(
      killed
        ? `Lighthouse did not finish within ${TIMEOUT_MS / 1000} seconds`
        : `Lighthouse could not run. It needs Google Chrome. ${stderr?.trim().split("\n").at(-1) ?? ""}`.trim(),
    );
  }
};
