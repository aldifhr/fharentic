import { CalendarClock, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { EmptyState, SkeletonCards } from "../components/shared";
import { useErrors } from "../errors";
import { useRemote } from "../hooks";
import { timeAgo } from "../lib";

/** Local regression schedules: run saved tests every N minutes on this machine. */
export function SchedulesView() {
  const { run } = useErrors();
  const {
    data: schedules,
    failed,
    reload,
  } = useRemote("Could not load schedules", (signal) => api.schedules(signal));
  const [form, setForm] = useState({ name: "", intervalMinutes: "60", testIds: "", enabled: true });
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const intervalMinutes = Number(form.intervalMinutes);
    if (!form.name.trim() || !Number.isFinite(intervalMinutes) || intervalMinutes <= 0) return;
    setBusy(true);
    const result = await run("Could not add the schedule", () =>
      api.addSchedule({
        name: form.name.trim(),
        intervalMinutes,
        testIds: form.testIds
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        enabled: form.enabled,
      }),
    );
    setBusy(false);
    if (!result.ok) return;
    setForm({ name: "", intervalMinutes: "60", testIds: "", enabled: true });
    await reload();
  };

  return (
    <div className="page">
      <h1>Schedules</h1>
      <p className="lede">
        Local regression schedules. They run on this machine while Fharentic is up — there is no
        hosted scheduler.
      </p>
      <form className="card form-card" onSubmit={(e) => void submit(e)}>
        <div className="form-2">
          <label>
            Name
            <input
              required
              value={form.name}
              placeholder="e.g. Nightly checkout regression"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label>
            Interval (minutes)
            <input
              required
              type="number"
              min={1}
              value={form.intervalMinutes}
              onChange={(e) => setForm({ ...form, intervalMinutes: e.target.value })}
            />
          </label>
        </div>
        <label>
          Test IDs (comma-separated, empty = all saved tests)
          <input
            value={form.testIds}
            placeholder="checkout-flow, auth-login"
            onChange={(e) => setForm({ ...form, testIds: e.target.value })}
          />
        </label>
        <label className="approve-row">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          Enabled
        </label>
        <button className="btn-primary" type="submit" disabled={busy}>
          Add schedule
        </button>
      </form>

      {schedules === null && !failed ? (
        <SkeletonCards n={2} />
      ) : schedules === null || schedules.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title={failed ? "Schedules not available yet" : "No schedules yet"}
          desc={
            failed
              ? "GET /api/schedules did not answer, so existing schedules cannot be shown."
              : "Add a schedule above to run saved tests on an interval."
          }
        />
      ) : (
        <div className="card list-card">
          {schedules.map((s) => (
            <div className="list-row" key={s.id}>
              <div className="list-main">
                <strong>{s.name}</strong>
                <span>
                  {s.intervalMinutes !== undefined
                    ? `Every ${s.intervalMinutes} min`
                    : "Interval not recorded"}
                  {s.testIds.length > 0
                    ? ` · ${s.testIds.length} test${s.testIds.length > 1 ? "s" : ""}: ${s.testIds.join(", ")}`
                    : " · all saved tests"}
                  {s.enabled === false ? " · disabled" : ""}
                  {s.nextRunAt ? ` · next ${timeAgo(s.nextRunAt)}` : ""}
                </span>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Delete schedule ${s.name}`}
                onClick={async () => {
                  const result = await run("Could not delete the schedule", () =>
                    api.deleteSchedule(s.id),
                  );
                  if (result.ok) await reload();
                }}
              >
                <Trash2 size={15} strokeWidth={1.5} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
