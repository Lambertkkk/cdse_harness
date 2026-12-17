import { Toaster as Sonner } from "sonner";

/** 全局 toast：sonner 负责堆叠、自动消失、aria-live 与键盘可达。 */
export function Toaster() {
  return (
    <Sonner
      position="bottom-center"
      offset={20}
      gap={8}
      visibleToasts={3}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "flex w-full items-center gap-2 rounded-[10px] bg-[var(--color-ink)] " +
            "px-3.5 py-2.5 text-[12px] text-white shadow-[0_8px_28px_rgba(24,24,27,0.20)]",
          description: "text-[11px] text-white/60",
          error: "bg-[var(--color-danger)]",
          success: "bg-[var(--color-ink)]",
          actionButton: "ml-auto rounded-[6px] bg-white/15 px-2 py-1 text-[11px]",
        },
      }}
    />
  );
}
