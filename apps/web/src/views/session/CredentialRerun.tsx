import { KeyRound } from "lucide-react";
import { useState } from "react";
import { api } from "../../api";
import { useErrors } from "../../errors";

/**
 * Inline re-run with test credentials. The password lives in component state
 * only for the duration of the request and is cleared as soon as it is sent.
 */
export function CredentialRerun({
  id,
  onDone,
}: {
  id: string;
  onDone: () => Promise<void> | void;
}) {
  const { run } = useErrors();
  const [credsOpen, setCredsOpen] = useState(false);
  const [credUser, setCredUser] = useState("");
  const [credPassword, setCredPassword] = useState("");
  const [credBusy, setCredBusy] = useState(false);

  const rerunWithCredentials = async () => {
    if (!credPassword.trim()) return;
    setCredBusy(true);
    const result = await run("Could not re-run with credentials", () =>
      api.rerunWithCredentials(id, {
        ...(credUser.trim() ? { username: credUser.trim() } : {}),
        password: credPassword,
      }),
    );
    setCredBusy(false);
    if (!result.ok) return;
    // Never keep the password around in the UI after the request.
    setCredPassword("");
    setCredsOpen(false);
    await onDone();
  };

  return (
    <div className="mb-2 rounded-card border border-border bg-surface px-3 py-2">
      {credsOpen ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void rerunWithCredentials();
          }}
        >
          <input
            className="h-8 min-w-0 flex-1 rounded-sm border border-border bg-panel px-2 text-[13px]"
            placeholder="Username / email (optional)"
            aria-label="Test username"
            value={credUser}
            onChange={(e) => setCredUser(e.target.value)}
          />
          <input
            type="password"
            className="h-8 min-w-0 flex-1 rounded-sm border border-border bg-panel px-2 text-[13px]"
            placeholder="Password"
            aria-label="Test password"
            value={credPassword}
            onChange={(e) => setCredPassword(e.target.value)}
          />
          <button
            type="submit"
            className="btn-primary btn-sm"
            disabled={!credPassword.trim() || credBusy}
          >
            Re-run with credentials
          </button>
          <button
            type="button"
            className="btn-outline-sm"
            onClick={() => {
              setCredsOpen(false);
              setCredPassword("");
            }}
          >
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-text-2 hover:text-text"
          onClick={() => setCredsOpen(true)}
        >
          <KeyRound size={13} strokeWidth={1.5} /> Use test credentials for a re-run
        </button>
      )}
      <p className="mt-1 text-[11.5px] text-text-3">
        Kept in memory for this run only — never saved to the database.
      </p>
    </div>
  );
}
