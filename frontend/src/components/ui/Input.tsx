import * as React from "react";
import { cn } from "../../lib/cn";

/** 文本输入：统一边框/聚焦环（替代各处手写 .ctl-input 与长串 Tailwind）。 */
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "w-full rounded-[8px] border border-[var(--color-line-strong)] bg-white px-2.5 py-1.5 text-[12px] outline-none",
        "placeholder:text-[var(--color-ink-3)] focus:border-[var(--color-teal)]",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";

/** 多行文本：与 Input 同一视觉语言，默认不手动改大小（自适应高度的场景单独加类）。 */
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        "w-full resize-none rounded-[8px] border border-[var(--color-line-strong)] bg-white px-2.5 py-1.5 text-[12px] outline-none",
        "placeholder:text-[var(--color-ink-3)] focus:border-[var(--color-teal)]",
        className,
      )}
      {...props}
    />
  ),
);
Textarea.displayName = "Textarea";
