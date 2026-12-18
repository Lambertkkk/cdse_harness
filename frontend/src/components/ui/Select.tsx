import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../../lib/cn";

/**
 * 下拉选择：Radix Select，自带键盘导航、typeahead、collision 处理。
 * 触发器样式对齐 Quiet Lab（透明底 + hover 灰），不使用原生 select 的系统弹层。
 */
export const Select = SelectPrimitive.Root;
export const SelectGroup = SelectPrimitive.Group;
export const SelectValue = SelectPrimitive.Value;

export const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> & { chevron?: boolean }
>(({ className, children, chevron = true, ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex h-7 max-w-full items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px]",
      "text-[var(--color-ink-2)] transition-colors hover:bg-[#f4f4f5] hover:text-[var(--color-ink)]",
      "data-[state=open]:bg-[#f4f4f5] data-[placeholder]:text-[var(--color-ink-3)]",
      "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-teal)]",
      "[&>span]:min-w-0 [&>span]:truncate",
      className,
    )}
    {...props}
  >
    {children}
    {chevron && (
      <SelectPrimitive.Icon asChild>
        <ChevronDown size={11} className="shrink-0 text-[var(--color-ink-3)]" />
      </SelectPrimitive.Icon>
    )}
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = "SelectTrigger";

export const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      position={position}
      sideOffset={4}
      className={cn(
        "z-50 max-h-[min(320px,var(--radix-select-content-available-height))] overflow-hidden",
        "rounded-[10px] border border-[var(--color-line-strong)] bg-white p-1",
        "shadow-[0_8px_28px_rgba(24,24,27,0.10)]",
        position === "popper" && "w-full min-w-[var(--radix-select-trigger-width)]",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.Viewport className="p-0">{children}</SelectPrimitive.Viewport>
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = "SelectContent";

export const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      "relative flex cursor-pointer select-none items-center rounded-[6px] py-1.5 pl-2.5 pr-7",
      "text-[12.5px] text-[var(--color-ink-2)] outline-none",
      "data-[highlighted]:bg-[#f4f4f5] data-[highlighted]:text-[var(--color-ink)]",
      "data-[state=checked]:font-medium data-[state=checked]:text-[var(--color-ink)]",
      "data-[disabled]:pointer-events-none data-[disabled]:opacity-40",
      className,
    )}
    {...props}
  >
    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    <span className="absolute right-2 inline-flex">
      <SelectPrimitive.ItemIndicator>
        <Check size={12} strokeWidth={2.4} className="text-[var(--color-teal)]" />
      </SelectPrimitive.ItemIndicator>
    </span>
  </SelectPrimitive.Item>
));
SelectItem.displayName = "SelectItem";

export const SelectLabel = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label
    ref={ref}
    className={cn("px-2.5 py-1 text-[11.5px] font-medium text-[var(--color-ink-3)]", className)}
    {...props}
  />
));
SelectLabel.displayName = "SelectLabel";

export const SelectSeparator = () => (
  <SelectPrimitive.Separator className="my-1 h-px bg-[var(--color-line)]" />
);
