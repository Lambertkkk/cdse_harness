import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Download, Maximize2, X, ZoomIn, ZoomOut } from "lucide-react";
import { cn } from "../lib/cn";
import { Button } from "./ui/Button";
import { ZOOM_STEPS, toggleZoomStep, zoomInStep, zoomOutStep } from "../lib/zoom";

export type ImageDownload = { label: string; href: string };

/** 图产物统一走后端 /api/plots/file（白名单 data/plots），避免前端拼绝对路径。 */
export function plotAssetUrl(p?: string | null): string {
  return p ? `/api/plots/file?path=${encodeURIComponent(p)}` : "";
}

/**
 * 点击放大的图：缩略图悬停提示可放大，灯箱内可缩放（按钮/双击切换 1×↔2.5×，
 * 放大后在容器内滚动平移）、Esc 关闭。Radix Dialog 负责焦点陷阱与滚动锁。
 */
export function ZoomableImage({
  src, alt, caption, className, downloads, imgClassName,
}: {
  src: string;
  alt: string;
  caption?: string | null;
  className?: string;
  imgClassName?: string;
  downloads?: ImageDownload[];
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0); // ZOOM_STEPS 下标
  const scale = ZOOM_STEPS[step];

  useEffect(() => { if (open) setStep(0); }, [open, src]);

  const zoomIn = () => setStep((s) => zoomInStep(s));
  const zoomOut = () => setStep((s) => zoomOutStep(s));
  const toggleZoom = () => setStep((s) => toggleZoomStep(s)); // 1× ↔ 2.5×

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="点击放大查看"
        className={cn("group relative block w-full cursor-zoom-in overflow-hidden rounded-[8px] border border-[var(--color-line)] bg-white text-left", className)}>
        <img src={src} alt={alt} loading="lazy"
          className={cn("block w-full", imgClassName)} />
        <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-[6px] bg-black/55 px-1.5 py-1 text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100">
          <Maximize2 size={11} /> 放大
        </span>
      </button>

      <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgba(24,24,27,0.38)] backdrop-blur-[1px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <DialogPrimitive.Content
            style={{ width: "min(1120px, 94vw)" }}
            aria-label={alt}
            className="fixed left-1/2 top-1/2 z-50 max-h-[92vh] max-w-[94vw] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-[14px] border border-[var(--color-line-strong)] bg-white shadow-[0_16px_48px_rgba(24,24,27,0.2)] data-[state=open]:animate-in data-[state=open]:zoom-in-95"
            onKeyDown={(e) => {
              if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomIn(); }
              if (e.key === "-") { e.preventDefault(); zoomOut(); }
              if (e.key === "0") setStep(0);
            }}
          >
            <div className="flex items-center gap-2 border-b border-[var(--color-line)] px-4 py-2.5">
              <DialogPrimitive.Title className="m-0 min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--color-ink)]">
                {alt}
              </DialogPrimitive.Title>
              <div className="flex shrink-0 items-center gap-1" aria-label="缩放控制">
                <Button type="button" variant="ghost" size="icon" onClick={zoomOut} disabled={step === 0} title="缩小（-）"><ZoomOut size={14} /></Button>
                <span className="w-11 text-center text-[11px] tabular-nums text-[var(--color-ink-3)]">{Math.round(scale * 100)}%</span>
                <Button type="button" variant="ghost" size="icon" onClick={zoomIn} disabled={step === ZOOM_STEPS.length - 1} title="放大（+）"><ZoomIn size={14} /></Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setStep(0)} disabled={step === 0} title="适配窗口（0）">适配</Button>
              </div>
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon" aria-label="关闭"><X size={14} /></Button>
              </DialogPrimitive.Close>
            </div>

            <div className="max-h-[calc(92vh-118px)] overflow-auto bg-[var(--color-rail)] p-4" onDoubleClick={toggleZoom}>
              <img src={src} alt={alt}
                style={scale > 1 ? { width: `${scale * 100}%`, maxWidth: "none" } : undefined}
                className="mx-auto block h-auto max-w-full cursor-zoom-in rounded-[6px] border border-[var(--color-line)] bg-white" />
              {scale > 1 && <div className="pt-2 text-center text-[11.5px] text-[var(--color-ink-3)]">双击恢复适配 · 也可直接滚动查看</div>}
            </div>

            {(caption || (downloads && downloads.length > 0)) && (
              <div className="flex items-start gap-3 border-t border-[var(--color-line)] px-4 py-2.5">
                {caption && <p className="m-0 min-w-0 flex-1 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">{caption}</p>}
                {downloads && downloads.length > 0 && (
                  <div className="flex shrink-0 gap-1.5">
                    {downloads.map((d) => (
                      <Button key={d.label} asChild variant="secondary" size="sm">
                        <a href={d.href} download>
                          <Download size={11} />{d.label}
                        </a>
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
