import * as React from "react";
import { cn } from "../../lib/cn";

/**
 * 原生下拉（自封装统一样式）：Radix Select 不支持 optgroup 分组时用它，
 * 键盘/无障碍由原生 select 保证；外观与 .ctl 一致（透明底 + hover 灰 + chevron 背景图在 index.css）。
 */
export const NativeSelect = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        "ctl w-full rounded-[8px] px-2.5 py-1.5 text-[12px]",
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);
NativeSelect.displayName = "NativeSelect";
