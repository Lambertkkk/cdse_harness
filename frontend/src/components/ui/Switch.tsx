import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "../../lib/cn";

/** 开关：Radix Switch，键盘空格切换、aria-checked 自动维护。 */
export const Switch = React.forwardRef<
  React.ElementRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "group peer relative inline-flex h-[18px] w-[32px] shrink-0 cursor-pointer items-center rounded-full",
      "transition-colors",
      "data-[state=checked]:bg-[var(--color-teal)] data-[state=unchecked]:bg-[#d4d4d8]",
      "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-teal)]",
      "disabled:cursor-not-allowed disabled:opacity-40",
      className,
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none absolute block h-[14px] w-[14px] rounded-full bg-white shadow-sm",
        "transition-[left] duration-150",
        // Radix 只在 Root 上挂 data-state，Thumb 需经 group 读取
        "left-[2px] group-data-[state=checked]:left-[16px]",
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = "Switch";
