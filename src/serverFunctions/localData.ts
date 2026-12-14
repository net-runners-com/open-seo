import { createServerFn } from "@tanstack/react-start";
import { getLocalDataStatus } from "@/server/lib/dataforseo/local-status";
import { requireAuthenticatedContext } from "@/serverFunctions/middleware";

export const getLocalData = createServerFn({ method: "GET" })
  .middleware(requireAuthenticatedContext)
  .handler(() => getLocalDataStatus());
