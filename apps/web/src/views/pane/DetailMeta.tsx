import { ChevronLeft, ChevronRight, Link2 } from "lucide-react";
import { useState } from "react";
import { BTN_OUTLINE_SM, ICON_BTN, META } from "./styles";

export function DetailMeta({
  left,
  index,
  total,
  onPrev,
  onNext,
}: {
  left: React.ReactNode;
  index: number;
  total: number;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-3.5 flex items-center gap-2">
      <span className="inline-flex flex-wrap items-center gap-2">{left}</span>
      <span className="flex-1" />
      <button
        type="button"
        className={BTN_OUTLINE_SM}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(window.location.href);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          } catch {
            setCopied(false);
          }
        }}
      >
        <Link2 size={13} strokeWidth={1.5} /> {copied ? "Copied" : "Copy link"}
      </button>
      <span className={META}>
        {index + 1} of {total}
      </span>
      <button
        type="button"
        className={ICON_BTN}
        aria-label="Previous"
        disabled={!onPrev}
        onClick={onPrev}
      >
        <ChevronLeft size={15} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className={ICON_BTN}
        aria-label="Next"
        disabled={!onNext}
        onClick={onNext}
      >
        <ChevronRight size={15} strokeWidth={1.5} />
      </button>
    </div>
  );
}
