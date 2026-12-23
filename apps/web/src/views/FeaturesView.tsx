import { Map as MapIcon } from "lucide-react";
import { api } from "../api";
import { SkeletonCards } from "../components/shared";
import { STATIC_FEATURES } from "../features";
import { useRemote } from "../hooks";

const STATUS_LABEL: Record<string, string> = {
  working: "Working",
  partial: "Partial",
  building: "Building",
  "not-available": "Belum tersedia",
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
    <div className="page">
      <h1>Feature map</h1>
      <p className="lede">
        What Fharentic does locally today, what is partial, and what is belum tersedia — with the
        reason, never faked.
      </p>
      {data === null && !failed ? (
        <SkeletonCards n={3} />
      ) : (
        <>
          {!live && (
            <p className="meta feature-source" role="note">
              <MapIcon size={14} strokeWidth={1.5} /> Showing the static feature map
              (FEATURE-MAP.md) — live status from <code>/api/features</code> is not available yet.
            </p>
          )}
          <div className="card list-card">
            {features.map((f) => (
              <div className="list-row feature-row" key={f.id}>
                <div className="list-main">
                  <strong>{f.area}</strong>
                  {f.detail && <span>{f.detail}</span>}
                  {f.reason && <span className="feature-reason">{f.reason}</span>}
                </div>
                <span className={`pill pill-feature-${f.status}`}>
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
