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
    <div className="mx-auto max-w-[964px] p-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <h1>Schedules</h1>
      <p className="mb-5 max-w-[600px] leading-[1.55] text-text-2">
        Local regression schedules. They run on this machine while Fharentic is up — there is no
        hosted scheduler.
      </p>
      <form
        className="mb-5 flex max-w-[672px] flex-col gap-3 rounded-card border border-border bg-surface px-[18px] py-4"
        onSubmit={(e) => void submit(e)}
      >
        <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
          <label className="flex flex-col gap-[5px] text-[13px] font-medium">
            Name
            <input
              required
              className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
              value={form.name}
              placeholder="e.g. Nightly checkout regression"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-[5px] text-[13px] font-medium">
            Interval (minutes)
            <input
              required
              type="number"
              min={1}
              className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
              value={form.intervalMinutes}
              onChange={(e) => setForm({ ...form, intervalMinutes: e.target.value })}
            />
          </label>
        </div>
        <label className="flex flex-col gap-[5px] text-[13px] font-medium">
          Test IDs (comma-separated, empty = all saved tests)
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            value={form.testIds}
            placeholder="checkout-flow, auth-login"
            onChange={(e) => setForm({ ...form, testIds: e.target.value })}
          />
        </label>
        <label className="flex cursor-pointer flex-col items-start gap-[5px] text-[13px] font-medium">
          <input
            type="checkbox"
            className="mt-0.5 h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit]"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          Enabled
        </label>
        <button
          className="inline-flex h-9 items-center justify-center gap-[7px] self-start rounded-md bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
          type="submit"
          disabled={busy}
        >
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
        <div className="mb-4 rounded-card border border-border bg-surface px-[18px] py-0.5">
          {schedules.map((s) => (
            <div
              className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-border py-[11px] last:border-b-0"
              key={s.id}
            >
              <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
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
                className="grid size-8 place-items-center rounded-md text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-[0.45] disabled:hover:bg-transparent disabled:hover:text-text-2"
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
