import { Map as MapIcon } from "lucide-react";
import { api } from "../api";
import { SkeletonCards } from "../components/shared";
import { STATIC_FEATURES } from "../features";
import { useRemote } from "../hooks";

const STATUS_LABEL: Record<string, string> = {
  working: "Working",
  partial: "Partial",
  building: "Building",
  "not-available": "Not available",
};

const STATUS_TONE: Record<string, string> = {
  working: "bg-lime-tint text-green",
  partial: "bg-amber-tint text-amber",
  building: "bg-amber-tint text-amber",
  "not-available": "border border-border bg-paper text-text-2",
};

/**
 * Feature map / status. Live data from GET /api/features when it answers;
 * otherwise the honest static map from FEATURE-MAP.md, labelled as such.
 * Nothing here is faked as working.
 */
export function FeaturesView() {
  const { data, failed } = useRemote("Could not load live feature status", (signal) =>
    api.features(signal),
  );
  const live = data !== null && data.length > 0;
  const features = live ? data : STATIC_FEATURES;

  return (
    <div className="mx-auto max-w-[964px] p-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <h1>Feature map</h1>
      <p className="mb-5 max-w-[600px] leading-[1.55] text-text-2">
        What Fharentic does locally today, what is partial, and what is not available — with the
        reason, never faked.
      </p>
      {data === null && !failed ? (
        <SkeletonCards n={3} />
      ) : (
        <>
          {!live && (
            <p
              className="mb-3 flex items-center gap-[6px] text-[12.5px] leading-[1.45] text-text-2"
              role="note"
            >
              <MapIcon size={14} strokeWidth={1.5} /> Showing the static feature map
              (FEATURE-MAP.md) — live status from <code>/api/features</code> is not available yet.
            </p>
          )}
          <div className="mb-4 rounded-card border border-border bg-surface px-[18px] py-[2px]">
            {features.map((f) => (
              <div
                className="flex min-h-[56px] flex-wrap items-center gap-[14px] border-b border-border py-[11px] last:border-b-0"
                key={f.id}
              >
                <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
                  <strong>{f.area}</strong>
                  {f.detail && <span>{f.detail}</span>}
                  {f.reason && <span className="text-text-2">{f.reason}</span>}
                </div>
                <span
                  className={`inline-flex items-center whitespace-nowrap rounded-md px-[7px] py-px text-[11.5px] font-semibold leading-[1.5] [vertical-align:1px] ${
                    STATUS_TONE[f.status] ?? ""
                  }`}
                >
                  {STATUS_LABEL[f.status] ?? f.status}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
