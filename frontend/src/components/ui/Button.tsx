import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/cn";

/**
 * 按钮：Quiet Lab 风格——无渐变、无发光，靠边框和字重区分层级。
 * 变体覆盖项目里实际用到的几类：主操作、次操作、静默、危险。
 */
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[8px] font-medium " +
    "transition-[background-color,border-color,color,opacity] duration-150 " +
    "disabled:cursor-not-allowed disabled:opacity-40 " +
    "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-teal)]",
  {
    variants: {
      variant: {
        primary: "bg-[var(--color-ink)] text-white hover:opacity-90",
        secondary:
          "border border-[var(--color-line-strong)] bg-white text-[var(--color-ink-2)] " +
          "hover:border-[var(--color-ink-3)] hover:text-[var(--color-ink)]",
        accent:
          "border border-[var(--color-teal-line)] bg-[var(--color-teal-soft)] text-[var(--color-teal)] " +
          "hover:border-[var(--color-teal)]",
        ghost: "text-[var(--color-ink-2)] hover:bg-[#f4f4f5] hover:text-[var(--color-ink)]",
        danger: "text-[var(--color-ink-3)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)]",
      },
      size: {
        xs: "h-6 px-2 text-[11.5px]",
        sm: "h-7 px-2.5 text-[11.5px]",
        md: "h-8 px-3 text-[12.5px]",
        lg: "h-9 px-4 text-[13px]",
        icon: "h-7 w-7 p-0",
        "icon-sm": "h-6 w-6 p-0",
      },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** 作为子元素渲染（链接样式用按钮外观时挂 <a>），走 Radix Slot。 */
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", asChild = false, ...props }, ref) => {
    const cls = cn(buttonVariants({ variant, size }), className);
    if (asChild) return <Slot ref={ref} className={cls} {...(props as any)} />;
    return <button ref={ref} type={type} className={cls} {...props} />;
  },
);
Button.displayName = "Button";

export { buttonVariants };
