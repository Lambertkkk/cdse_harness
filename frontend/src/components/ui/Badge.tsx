import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/cn";

/** 徽章：来源标记/分类标签统一走这里（无渐变、无发光，只有边框+浅底）。 */
const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-px text-[10px] font-medium leading-4",
  {
    variants: {
      variant: {
        neutral: "border-slate-200 bg-slate-100 text-slate-600",
        accent: "border-[var(--color-teal-line)] bg-[var(--color-teal-soft)] text-[var(--color-teal)]",
        teal: "border-teal-200 bg-teal-50 text-teal-700",
        sky: "border-sky-200 bg-sky-50 text-sky-700",
        violet: "border-violet-200 bg-violet-50 text-violet-700",
        emerald: "border-emerald-200 bg-emerald-50 text-emerald-700",
        amber: "border-amber-200 bg-amber-50 text-amber-700",
        rose: "border-rose-200 bg-rose-50 text-rose-700",
        cyan: "border-cyan-200 bg-cyan-50 text-cyan-700",
        orange: "border-orange-200 bg-orange-50 text-orange-700",
        stone: "border-stone-200 bg-stone-100 text-stone-600",
        danger: "border-transparent bg-[var(--color-danger-soft)] text-[var(--color-danger)]",
        outline: "border-[var(--color-line-strong)] bg-white text-[var(--color-ink-2)]",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { badgeVariants };
