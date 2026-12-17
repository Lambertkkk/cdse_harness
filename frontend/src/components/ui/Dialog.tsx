import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "../../lib/cn";

/** 模态框：Radix Dialog 负责焦点陷阱、Esc 关闭、背景滚动锁与 aria 绑定。 */
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export function DialogContent({
  className,
  children,
  title,
  description,
  width = "440px",
}: {
  className?: string;
  children: React.ReactNode;
  title: string;
  description?: string;
  width?: string;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        className={cn(
          "fixed inset-0 z-50 bg-[rgba(24,24,27,0.28)] backdrop-blur-[1px]",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0",
          "data-[state=closed]:animate-out data-[state=closed]:fade-out-0",
        )}
      />
      <DialogPrimitive.Content
        style={{ width }}
        className={cn(
          "fixed left-1/2 top-1/2 z-50 max-h-[85vh] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 overflow-hidden",
          "rounded-[14px] border border-[var(--color-line-strong)] bg-white",
          "shadow-[0_16px_48px_rgba(24,24,27,0.16)]",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          className,
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-line)] px-4 py-3">
          <div className="min-w-0">
            <DialogPrimitive.Title className="m-0 text-[13.5px] font-semibold text-[var(--color-ink)]">
              {title}
            </DialogPrimitive.Title>
            {description && (
              <DialogPrimitive.Description className="m-0 mt-0.5 text-[11px] text-[var(--color-ink-3)]">
                {description}
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close
            className="mt-0.5 shrink-0 rounded-[6px] p-1 text-[var(--color-ink-3)] transition-colors hover:bg-[#f4f4f5] hover:text-[var(--color-ink)]"
            aria-label="关闭"
          >
            <X size={14} />
          </DialogPrimitive.Close>
        </div>
        <div className="max-h-[calc(85vh-56px)] overflow-y-auto px-4 py-3.5">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
