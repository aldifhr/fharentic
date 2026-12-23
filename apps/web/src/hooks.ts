import type { Session } from "@fharentic/shared/types";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "./api";
import { isAbortError, useErrors } from "./errors";

/**
 * Latest-request gate: starting a new request aborts the previous one and
 * invalidates its sequence number, so a slow stale response can never
 * overwrite a newer one. Unmount aborts and invalidates too (no setState
 * after unmount).
 */
function useRequestGate() {
  const seq = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const begin = useCallback(() => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    const mine = ++seq.current;
    return { signal: ctrl.signal, isCurrent: () => seq.current === mine };
  }, []);

  useEffect(
    () => () => {
      seq.current++;
      controller.current?.abort();
    },
    [],
  );

  return begin;
}

/**
 * Session list. Polls every 2.5s only while at least one session is running;
 * when nothing runs there is no polling at all (actions refresh explicitly).
 */
export function useSessions() {
  const { reportError, clearError } = useErrors();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const begin = useRequestGate();

  const refresh = useCallback(async () => {
    const { signal, isCurrent } = begin();
    try {
      const data = await api.sessions(signal);
      if (!isCurrent()) return;
      setSessions(data);
      clearError();
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      reportError("Could not load sessions — is the server running on port 8787?", err);
    }
  }, [begin, clearError, reportError]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const hasRunning = (sessions ?? []).some((s) => s.status === "running");
  useEffect(() => {
    if (!hasRunning) return;
    const t = setInterval(() => void refresh(), 2500);
    return () => clearInterval(t);
  }, [hasRunning, refresh]);

  return { sessions, refresh };
}

/**
 * One session's detail. Loads once, then polls every 1.2s only while the run
 * is running. `load()` is the explicit reload after a mutation — sending a
 * follow-up to a finished session flips it back to running, which restarts
 * polling through the effect below.
 */
export function useSession(id: string) {
  const { reportError, clearError } = useErrors();
  const [session, setSession] = useState<Session | null>(null);
  const [loadedId, setLoadedId] = useState(id);
  const begin = useRequestGate();

  // Never show the previous session's data under a new id.
  if (loadedId !== id) {
    setLoadedId(id);
    setSession(null);
  }

  const load = useCallback(async () => {
    const { signal, isCurrent } = begin();
    try {
      const data = await api.session(id, signal);
      if (!isCurrent()) return;
      setSession(data);
      clearError();
    } catch (err) {
      if (!isCurrent() || isAbortError(err)) return;
      reportError("Could not load this session", err);
    }
  }, [begin, clearError, id, reportError]);

  useEffect(() => {
    void load();
  }, [load]);

  const running = session?.status === "running";
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 1200);
    return () => clearInterval(t);
  }, [running, load]);

  return { session, load };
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
 * One-shot remote load for feature views: aborts on unmount/reload, reports
 * failures to the global banner (e.g. an endpoint that is not ready yet
 * answers 404), and exposes `failed` so the view can show an honest empty
 * state instead of a spinner forever.
 */
export function useRemote<T>(
  label: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
): { data: T | null; failed: boolean; reload: () => Promise<void> } {
  const { reportError } = useErrors();
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const ctrlRef = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    ctrlRef.current?.abort();
    const ctrl = new AbortController();
    ctrlRef.current = ctrl;
    try {
      const result = await fetcherRef.current(ctrl.signal);
      if (ctrl.signal.aborted) return;
      setData(result);
      setFailed(false);
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err)) return;
      setFailed(true);
      reportError(label, err);
    }
  }, [label, reportError]);

  useEffect(() => {
    void reload();
    return () => ctrlRef.current?.abort();
  }, [reload]);

  return { data, failed, reload };
}
