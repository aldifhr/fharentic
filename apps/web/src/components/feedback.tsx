import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function EmptyState({
  icon: Icon,
  title,
  desc,
  action,
}: {
  icon: LucideIcon;
  title: string;
  desc: string;
  action?: ReactNode;
}) {
  return (
    <div className="px-5 py-12 text-center">
      <div className="mx-auto mb-3 grid size-10 place-items-center rounded-card border border-border bg-surface text-text-2">
        <Icon size={18} strokeWidth={1.5} />
      </div>
      <h3>{title}</h3>
      <p className="mb-4 text-[13px] text-text-2">{desc}</p>
      {action}
    </div>
  );
}

export function SkeletonCards({ n = 3 }: { n?: number }) {
  const placeholders = Array.from({ length: n }, (_, i) => `skeleton-${i}`);
  return (
    <div role="status" aria-label="Loading">
      {placeholders.map((key) => (
        <div
          className="pointer-events-none flex min-h-11 w-full items-center gap-3 border-b border-border px-2.5 py-2"
          key={key}
        >
          <div className="h-5 w-5 flex-none rounded-full bg-hover" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="h-[13px] rounded-[5px] bg-hover" style={{ width: "45%" }} />
          </div>
          <div className="h-[13px] rounded-[5px] bg-hover" style={{ width: 72 }} />
        </div>
      ))}
    </div>
  );
}
