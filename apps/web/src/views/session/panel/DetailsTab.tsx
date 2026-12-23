import type { Session } from "@fharentic/shared/types";
import { useState } from "react";
import { api } from "../../../api";
import { useErrors } from "../../../errors";
import { timeAgo } from "../../../lib";
import { FIELD_CONTROL, META } from "../styles";

type MetaField = "charter" | "notes" | "script";

export function DetailsTab({
  id,
  session,
  load,
}: {
  id: string;
  session: Session;
  load: () => Promise<void>;
}) {
  const { run } = useErrors();
  // Local edits only; null = show the server value (so polling/refresh updates
  // are reflected until the user actually types, and again after a save).
  const [edits, setEdits] = useState<Record<MetaField, string | null>>({
    charter: null,
    notes: null,
    script: null,
  });

  // Save only the field that was edited, and only if it actually changed —
  // never overwrite the other fields with possibly stale local copies.
  const saveMetaField = async (field: MetaField) => {
    const value = edits[field];
    if (value === null || value === session[field]) {
      if (value !== null) setEdits((prev) => ({ ...prev, [field]: null }));
      return;
    }
    const result = await run("Could not save", () => api.saveMeta(id, { [field]: value }));
    if (!result.ok) return; // keep the edit visible so nothing typed is lost
    setEdits((prev) => (prev[field] === value ? { ...prev, [field]: null } : prev));
    await load();
  };

  const metaField = (field: MetaField) => ({
    value: edits[field] ?? session[field],
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
      setEdits((prev) => ({ ...prev, [field]: e.target.value })),
    onBlur: () => void saveMetaField(field),
  });

  return (
    <>
      <label className="mb-4 flex flex-col gap-1.5 font-medium">
        Charter
        <textarea
          className={FIELD_CONTROL}
          rows={3}
          aria-label="Charter"
          {...metaField("charter")}
        />
      </label>
      <label className="mb-4 flex flex-col gap-1.5 font-medium">
        Session notes
        <textarea
          className={FIELD_CONTROL}
          rows={5}
          placeholder="Manual observations, charter notes…"
          {...metaField("notes")}
        />
      </label>
      <label className="mb-4 flex flex-col gap-1.5 font-medium">
        Playwright script (automation-ready)
        <textarea
          className={FIELD_CONTROL}
          rows={7}
          placeholder={
            "// Paste or draft a Playwright test.\n// v1 does not execute it yet — the runner comes next."
          }
          {...metaField("script")}
        />
      </label>
      <p className={META}>
        Provider: {session.providerName} · Model:{" "}
        {session.model && session.model !== "—" ? session.model : "provider default"}
        <br />
        Created {timeAgo(session.createdAt)} · {session.platform} ·{" "}
        {session.runMode === "real" ? "real browser run" : "simulated run"}
      </p>
    </>
  );
}
