import { X } from "lucide-react";

export function DetailTabChip({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <span className="ml-1.5 inline-flex h-7 items-center gap-1 self-center whitespace-nowrap rounded-[6px] bg-hover px-[11px] text-[13.5px] font-medium text-text hover:bg-hover">
      {label}
      <button
        type="button"
        className="grid size-[18px] place-items-center rounded-[4px] text-text-2 hover:bg-paper hover:text-text"
        aria-label={`Close ${label} tab`}
        onClick={onClose}
      >
        <X size={13} strokeWidth={1.5} />
      </button>
    </span>
  );
}
