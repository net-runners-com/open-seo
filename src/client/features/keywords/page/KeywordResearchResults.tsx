import { KeywordResearchDesktopResults } from "./KeywordResearchDesktopResults";
import { KeywordResearchMobileResults } from "./KeywordResearchMobileResults";
import type { KeywordResearchControllerState } from "./types";

type Props = {
  controller: KeywordResearchControllerState;
};

export function KeywordResearchResults({ controller }: Props) {
  return (
    <div className="flex-1 flex flex-col overflow-hidden w-full">
      {controller.lastResultSource === "bing" ? (
        <p className="pb-3 text-sm text-base-content/70">
          Volume is how often Bing showed results for each keyword in 30 days.
          Google&apos;s numbers are much larger, so use these to compare
          keywords, not to estimate traffic. Saving a keyword leaves them out.
          Keywords that contain yours come first; the rest are whatever else the
          same people searched for.
        </p>
      ) : null}
      <KeywordResearchDesktopResults controller={controller} />
      <KeywordResearchMobileResults controller={controller} />
    </div>
  );
}
