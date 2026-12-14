import type { RankTrackingConfig } from "@/types/schemas/rank-tracking";

// Data-source picker for a rank tracking config: DataForSEO (paid credits)
// the self-hosted runner (free) with its local pack toggle, or the project's
// Search Console connection (free).
export function RunnerProviderFields(props: {
  provider: RankTrackingConfig["provider"];
  onProviderChange: (provider: RankTrackingConfig["provider"]) => void;
  trackLocalPack: boolean;
  onTrackLocalPackChange: (value: boolean) => void;
}) {
  const { provider, trackLocalPack } = props;
  return (
    <>
      <div className="form-control">
        <label className="label">
          <span className="label-text font-medium">Data Source</span>
        </label>
        <select
          className="select select-bordered w-full"
          value={provider}
          onChange={(e) => {
            const value = e.target.value;
            if (
              value === "dataforseo" ||
              value === "runner" ||
              value === "gsc"
            ) {
              props.onProviderChange(value);
            }
          }}
        >
          <option value="dataforseo">DataForSEO API (credits)</option>
          <option value="gsc">Google Search Console (free)</option>
          <option value="runner">Self-hosted runner (free)</option>
        </select>
        {provider === "gsc" && (
          <div className="mt-1.5 text-xs text-base-content/50">
            Your own site only: the average position over the latest 7 days
            Google has, which end about 3 days ago, or 28 days when nobody saw
            your site for a keyword that week. Needs national targeting and
            Search Console connected to this project. Search depth does not
            apply.
          </div>
        )}
        {provider === "runner" && (
          <>
            <label className="label cursor-pointer justify-start gap-2 mt-1">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={trackLocalPack}
                onChange={(e) => props.onTrackLocalPackChange(e.target.checked)}
              />
              <span className="label-text text-sm">
                Also track the Google local pack (MEO)
              </span>
            </label>
            <div className="mt-1 text-xs text-base-content/50">
              Requires the bundled runner CLI polling this workspace — see
              runbooks/runner.md
            </div>
          </>
        )}
      </div>
    </>
  );
}
