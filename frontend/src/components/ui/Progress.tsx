import { cn } from "../../lib/cn";

/** 进度/分数条：极细简约风——3px、发丝线轨道、墨灰填充，非彩色（项目未引 Radix Progress，自封装）。 */
export function Progress({ value, className, indicatorClassName, label }: {
  /** 0-100 */
  value: number;
  className?: string;
  indicatorClassName?: string;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, value || 0));
  return (
    <div role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}
      className={cn("h-[3px] w-full overflow-hidden rounded-full bg-[var(--color-line)]", className)}>
      <div className={cn("h-full rounded-full bg-[var(--color-ink-2)] transition-all", indicatorClassName)}
        style={{ width: `${pct}%` }} />
    </div>
  );
}
