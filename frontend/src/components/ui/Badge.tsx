import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/cn";

/** 徽章：来源标记统一简约描边风——白底、发丝线、墨灰字，不分色、无渐变（2026-12-18 用户要求）。 */
const MINIMAL = "border-[var(--color-line-strong)] bg-white text-[var(--color-ink-2)]";
const badgeVariants = cva(
  "inline-flex shrink-0 items-center gap-1 rounded-[6px] border px-1.5 py-px text-[11px] font-medium leading-4",
  {
    variants: {
      variant: {
        neutral: MINIMAL, accent: MINIMAL, teal: MINIMAL, sky: MINIMAL, violet: MINIMAL,
        emerald: MINIMAL, amber: MINIMAL, rose: MINIMAL, cyan: MINIMAL, orange: MINIMAL,
        stone: MINIMAL, outline: MINIMAL,
        danger: "border-transparent bg-[var(--color-danger-soft)] text-[var(--color-danger)]",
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
