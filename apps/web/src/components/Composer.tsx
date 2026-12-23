import { ArrowUp, Loader2, Mic, Paperclip, Plus } from "lucide-react";
import type { ReactNode } from "react";

export function Composer({
  value,
  setValue,
  onSend,
  placeholder,
  busy,
  pill,
  variant = "full",
}: {
  value: string;
  setValue: (v: string) => void;
  onSend: () => void;
  placeholder: string;
  busy?: boolean;
  pill?: ReactNode;
  /** "followup": compact transcript composer — "+" attach, square send. */
  variant?: "full" | "followup";
}) {
  const followup = variant === "followup";
  return (
    <div
      className={
        followup
          ? "rounded-xl border border-border bg-surface px-2.5 pt-2.5 pb-2 shadow-[0_1px_3px_rgba(28,28,26,0.05)]"
          : "rounded-xl border border-border-strong bg-surface px-3 pt-3 pb-2.5 shadow-[0_1px_2px_rgba(28,28,26,0.04),0_8px_24px_rgba(28,28,26,0.05)]"
      }
    >
      <textarea
        value={value}
        placeholder={placeholder}
        rows={followup ? 2 : 3}
        aria-label="Prompt"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSend();
        }}
        className={`w-full resize-y border-0 bg-transparent p-0.5 leading-[1.45] text-text [font:inherit] placeholder:text-text-3 focus:outline-none ${followup ? "mb-0.5 min-h-[30px]" : "mb-1.5 min-h-11"}`}
      />
      <div className="flex items-center gap-2 max-[760px]:gap-1.5">
        <button
          type="button"
          className="grid h-8 w-8 place-items-center rounded-[6px] text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-text-2"
          disabled
          aria-label="Attach file — not available"
          title="Not available"
        >
          {followup ? (
            <Plus size={16} strokeWidth={1.5} />
          ) : (
            <Paperclip size={16} strokeWidth={1.5} />
          )}
        </button>
        {!followup && (
          <span className="rounded-full border border-border bg-panel px-2.5 py-[3px] text-[12.5px] font-medium max-[760px]:hidden">
            Explore
          </span>
        )}
        {!followup &&
          (pill ?? (
            <span className="rounded-full border border-border bg-panel px-2.5 py-[3px] text-[12.5px] font-medium text-text-2 max-[760px]:hidden">
              Simulated
            </span>
          ))}
        <span className="flex-1" />
        {!followup && (
          <button
            type="button"
            className="grid h-8 w-8 place-items-center rounded-[6px] text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-text-2"
            disabled
            aria-label="Voice input — not available"
            title="Not available"
          >
            <Mic size={16} strokeWidth={1.5} />
          </button>
        )}
        <button
          type="button"
          className={
            followup
              ? "grid size-8 flex-none place-items-center rounded-card bg-hover text-text disabled:cursor-default disabled:text-text-3 disabled:opacity-55"
              : "grid size-8 flex-none place-items-center rounded-full bg-text text-white disabled:cursor-default disabled:opacity-35"
          }
          aria-label="Send"
          disabled={busy || !value.trim()}
          onClick={onSend}
        >
          {busy ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ArrowUp size={16} strokeWidth={2} />
          )}
        </button>
      </div>
    </div>
  );
}
