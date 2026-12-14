import { useMutation } from "@tanstack/react-query";
import { chunk, uniqueBy } from "remeda";
import { toast } from "sonner";
import { getStandardErrorMessage } from "@/client/lib/error-messages";
import { saveKeywords } from "@/serverFunctions/keywords";
import { parseKeywordPlannerFile } from "./keywordPlannerFile";

/** The most keywords one save accepts. */
const SAVE_LIMIT = 500;

/** Save the keywords and volumes of a Google Keyword Planner download. */
export function useKeywordImport(projectId: string, onImported: () => void) {
  return useMutation({
    mutationFn: async (file: File) => {
      const parsed = parseKeywordPlannerFile(await file.arrayBuffer());
      if (!parsed?.length) {
        throw new Error(
          "This is not a Keyword Planner file. It needs the columns Keyword and Avg. monthly searches.",
        );
      }
      const rows = uniqueBy(parsed, ({ keyword }) => keyword.toLowerCase());
      for (const batch of chunk(rows, SAVE_LIMIT)) {
        await saveKeywords({
          data: {
            projectId,
            keywords: batch.map(({ keyword }) => keyword),
            // Saving no volume must not wipe one we already have.
            metrics: batch.filter((row) => row.searchVolume !== undefined),
          },
        });
      }
      return {
        total: rows.length,
        withVolume: rows.filter((row) => row.searchVolume !== undefined).length,
      };
    },
    onSuccess: ({ total, withVolume }) => {
      const missing = total - withVolume;
      toast.success(
        `Imported ${total.toLocaleString()} keywords` +
          (missing > 0
            ? `. ${missing.toLocaleString()} had no exact volume in the file`
            : ""),
      );
    },
    onError: (error) => {
      toast.error(getStandardErrorMessage(error, "Could not import the file"));
    },
    // An import that fails halfway has still saved the first batches.
    onSettled: onImported,
  });
}
