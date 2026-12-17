import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "../../lib/cn";

/**
 * 标签页：Radix Tabs 处理 roving tabindex、方向键与 aria-controls。
 * 视觉沿用原来的「下划线指示器」，只是把无障碍交给库。
 */
export const Tabs = TabsPrimitive.Root;

export const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn("flex items-end gap-0.5 overflow-x-auto border-b border-[var(--color-line)] px-3", className)}
    {...props}
  />
));
TabsList.displayName = "TabsList";

export const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "relative shrink-0 px-2.5 pb-2.5 pt-3 text-[12px] text-[var(--color-ink-3)] transition-colors",
      "hover:text-[var(--color-ink-2)]",
      "data-[state=active]:font-medium data-[state=active]:text-[var(--color-ink)]",
      "after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full",
      "data-[state=active]:after:bg-[var(--color-teal)]",
      "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-teal)]",
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = "TabsTrigger";

export const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content ref={ref} className={cn("min-h-0 flex-1 overflow-y-auto p-4", className)} {...props} />
));
TabsContent.displayName = "TabsContent";
