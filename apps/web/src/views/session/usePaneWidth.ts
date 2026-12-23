import { useEffect, useState } from "react";

export const PANE_MIN_WIDTH = 320;
export const PANE_DEFAULT_WIDTH = 620;
const PANE_WIDTH_KEY = "fharentic.paneWidth";

/** Keep the report pane usable and leave room for the session timeline. */
export const clampPaneWidth = (width: number) => {
  const max = Math.max(PANE_MIN_WIDTH, window.innerWidth - 420);
  return Math.min(max, Math.max(PANE_MIN_WIDTH, Math.round(width)));
};

/**
 * Resizable report-pane width: persisted in localStorage, clamped to the
 * viewport, and adjustable by drag (pointer events tracked on the window so
 * the drag keeps working outside the handle) or by keyboard.
 */
export function usePaneWidth() {
  const [paneWidth, setPaneWidth] = useState(() => {
    const saved = Number(window.localStorage.getItem(PANE_WIDTH_KEY));
    return Number.isFinite(saved) && saved > 0
      ? clampPaneWidth(saved)
      : clampPaneWidth(PANE_DEFAULT_WIDTH);
  });

  useEffect(() => {
    window.localStorage.setItem(PANE_WIDTH_KEY, String(Math.round(paneWidth)));
  }, [paneWidth]);

  useEffect(() => {
    const onResize = () => setPaneWidth((w) => clampPaneWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const startPaneResize = (e: React.PointerEvent<HTMLHRElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = paneWidth;
    const onMove = (ev: PointerEvent) => {
      setPaneWidth(clampPaneWidth(startWidth + (startX - ev.clientX)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("resizing-pane");
    };
    document.body.classList.add("resizing-pane");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const resizePaneByKey = (e: React.KeyboardEvent<HTMLHRElement>) => {
    const step = e.shiftKey ? 64 : 24;
    if (e.key === "ArrowRight") setPaneWidth((w) => clampPaneWidth(w + step));
    else if (e.key === "ArrowLeft") setPaneWidth((w) => clampPaneWidth(w - step));
    else if (e.key === "Home") setPaneWidth(PANE_MIN_WIDTH);
    else if (e.key === "End") setPaneWidth(clampPaneWidth(window.innerWidth));
    else return;
    e.preventDefault();
  };

  return { paneWidth, setPaneWidth, startPaneResize, resizePaneByKey };
}
