import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "./api";
import { useErrors } from "./errors";

/**
 * Server state lives in TanStack Query: caching, deduplication, polling via
 * `refetchInterval`, and cancellation through the `signal` handed to each
 * query function. Mutations still go through `run()` in errors.tsx and then
 * invalidate the affected query.
 */

/** Report a query failure to the global banner exactly when it changes. */
function useReportQueryError(error: Error | null, label: string) {
  const { reportError } = useErrors();
  useEffect(() => {
    if (error) reportError(label, error);
  }, [error, label, reportError]);
}

/**
 * Session list. Polls every 2.5s only while at least one session is running;
 * when nothing runs there is no polling at all (actions refresh explicitly).
 */
export function useSessions() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["sessions"],
    queryFn: ({ signal }) => api.sessions(signal),
    refetchInterval: (q) =>
      (q.state.data ?? []).some((s) => s.status === "running") ? 2500 : false,
  });
  useReportQueryError(
    query.error,
    "Could not load sessions — is the server running on port 8787?",
  );

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["sessions"] }).then(() => undefined),
    [queryClient],
  );
  return { sessions: query.data ?? null, refresh };
}

/**
 * One session's detail. Polls every 1.2s only while the run is running.
 * `load()` is the explicit reload after a mutation — sending a follow-up to a
 * finished session flips it back to running, which restarts polling.
 */
export function useSession(id: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["session", id],
    queryFn: ({ signal }) => api.session(id, signal),
    refetchInterval: (q) => (q.state.data?.status === "running" ? 1200 : false),
  });
  useReportQueryError(query.error, "Could not load this session");

  const load = useCallback(async () => {
    // Cancel any in-flight fetch first: its response is stale by definition,
    // and TanStack Query discards it once cancelled.
    await queryClient.cancelQueries({ queryKey: ["session", id] });
    await queryClient.invalidateQueries({ queryKey: ["session", id] });
  }, [queryClient, id]);
  return { session: query.data ?? null, load };
}

/**
 * Form state synced with a server value without clobbering active typing:
 * - server value changes and the form is untouched (not dirty) → adopt it;
 * - server value changes while the user has unsaved edits → keep the edits
 *   (the baseline moves, so dirty is then measured against the new server
 *   value; reverting to it makes the form clean again).
 * `reset()` forcibly re-syncs (e.g. reopening an editor after Cancel).
 */
export function useSyncedForm<T>(serverValue: T): {
  form: T;
  setForm: Dispatch<SetStateAction<T>>;
  dirty: boolean;
  reset: () => void;
} {
  const [form, setForm] = useState(serverValue);
  const [baseline, setBaseline] = useState(serverValue);
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);

  if (JSON.stringify(serverValue) !== JSON.stringify(baseline)) {
    setBaseline(serverValue);
    if (!dirty) setForm(serverValue);
  }

  const reset = useCallback(() => {
    setBaseline(serverValue);
    setForm(serverValue);
  }, [serverValue]);

  return { form, setForm, dirty, reset };
}

/**
 * One-shot remote load for feature views, backed by TanStack Query: failures
 * go to the global banner (e.g. an endpoint that is not ready yet answers
 * 404) and `failed` lets the view show an honest empty state instead of a
 * spinner forever.
 */
export function useRemote<T>(
  label: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
): { data: T | null; failed: boolean; reload: () => Promise<void> } {
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["remote", label],
    queryFn: ({ signal }) => fetcherRef.current(signal),
    retry: false,
  });
  useReportQueryError(query.error, label);

  const reload = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["remote", label] }).then(() => undefined),
    [queryClient, label],
  );
  return { data: query.data ?? null, failed: query.isError, reload };
}
