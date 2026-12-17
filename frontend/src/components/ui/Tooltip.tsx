import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { cn } from "../../lib/cn";

/** Radix Tooltip：自带键盘可达、延迟与边界碰撞处理，替代原生 title 属性。 */
export const TooltipProvider = TooltipPrimitive.Provider;

export function Tip({
  label,
  children,
  side = "bottom",
  delay = 400,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  delay?: number;
}) {
  if (!label) return <>{children}</>;
  return (
    <TooltipPrimitive.Root delayDuration={delay}>
      {/* 用 span 承接 Trigger 而不是把 asChild 直接套在子元素上：
          Radix 会把自身的 data-state 注入子节点，覆盖 Switch/Select 的
          data-state，导致 data-[state=checked] 等样式全部失效。 */}
      <TooltipPrimitive.Trigger asChild>
        <span className="inline-flex">{children}</span>
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className={cn(
            "z-50 max-w-[260px] rounded-[8px] bg-[var(--color-ink)] px-2.5 py-1.5",
            "text-[11.5px] leading-snug text-white shadow-[0_4px_16px_rgba(24,24,27,0.16)]",
            "data-[state=delayed-open]:animate-in data-[state=closed]:animate-out",
          )}
        >
          {label}
          <TooltipPrimitive.Arrow className="fill-[var(--color-ink)]" width={9} height={4} />
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
