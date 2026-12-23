import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

/**
 * Global visible error surface (M8). Every async action in the web app runs
 * through `run()` (or reports via `reportError`), so a failed save can never
 * look like a success. A successful action/refresh clears the banner.
 */

export type ActionResult<T> = { ok: true; value: T } | { ok: false };

interface ErrorContextValue {
  error: string;
  reportError: (label: string, err: unknown) => void;
  clearError: () => void;
  run: <T>(label: string, fn: () => Promise<T>) => Promise<ActionResult<T>>;
}

const ErrorContext = createContext<ErrorContextValue | null>(null);

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

/** Turn an api.ts `"<status> <body>"` error into something a human can act on. */
function formatError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const match = /^(\d{3})\s+([\s\S]*)$/.exec(err.message);
  if (!match) return err.message;
  const [, status, body] = match;
  try {
    const parsed = JSON.parse(body) as { error?: unknown; message?: unknown };
    const detail = parsed.error ?? parsed.message;
    if (typeof detail === "string" && detail) return `${detail} (HTTP ${status})`;
  } catch {
    // Body was not JSON; fall through to the raw text below.
  }
  const text = body.trim();
  return text ? `${text} (HTTP ${status})` : `HTTP ${status}`;
}

export function ErrorProvider({ children }: { children: ReactNode }) {
  const [error, setError] = useState("");

  const reportError = useCallback((label: string, err: unknown) => {
    if (isAbortError(err)) return;
    setError(`${label}: ${formatError(err)}`);
  }, []);

  const clearError = useCallback(() => setError(""), []);

  const run = useCallback(
    async <T,>(label: string, fn: () => Promise<T>): Promise<ActionResult<T>> => {
      try {
        const value = await fn();
        setError("");
        return { ok: true, value };
      } catch (err) {
        if (!isAbortError(err)) setError(`${label}: ${formatError(err)}`);
        return { ok: false };
      }
    },
    [],
  );

  const value = useMemo(
    () => ({ error, reportError, clearError, run }),
    [error, reportError, clearError, run],
  );
  return <ErrorContext.Provider value={value}>{children}</ErrorContext.Provider>;
}

export function useErrors(): ErrorContextValue {
  const ctx = useContext(ErrorContext);
  if (!ctx) throw new Error("useErrors must be used inside <ErrorProvider>");
  return ctx;
}

export function ErrorBanner() {
  const { error, clearError } = useErrors();
  if (!error) return null;
  return (
    <div
      className="mx-8 mt-4 px-3.5 py-2.5 rounded-md bg-red-tint text-[#8f1d20] border border-[#f3c2c4] flex items-start justify-between gap-3 max-[760px]:mx-4 max-[760px]:mt-3.5"
      role="alert"
    >
      <span>{error}</span>
      <button
        type="button"
        className="text-inherit text-base leading-none px-0.5"
        aria-label="Dismiss error"
        onClick={clearError}
      >
        ×
      </button>
    </div>
  );
}
