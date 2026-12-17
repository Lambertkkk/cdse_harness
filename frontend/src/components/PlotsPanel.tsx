import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Download, Image as ImageIcon, RotateCcw, BarChart3 } from "lucide-react";
import { ZoomableImage } from "./ImageZoom";

type PlotItem = {
  dir: string; name: string; kind?: string; caption?: string; created?: number;
  png?: string | null; svg?: string | null; csv?: string | null;
};

const KINDS: { id: string; label: string; needPath?: string }[] = [
  { id: "spectra_overlay", label: "光谱叠加" },
  { id: "film_compare", label: "膜对比" },
  { id: "screen24", label: "24 样筛选" },
  { id: "brus_curve", label: "Brus 曲线" },
];

function assetUrl(p?: string | null) {
  return p ? `/api/plots/file?path=${encodeURIComponent(p)}` : "";
}

function fileName(p?: string | null) {
  return p ? p.split(/[\\/]/).pop() || p : "";
}

/* 图表：生成四类科研图 + 图库预览 + 导出 */
export function PlotsPanel({ showToast }: { showToast: (m: string) => void }) {
  const [items, setItems] = useState<PlotItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<PlotItem | null>(null);
  const [dataPath, setDataPath] = useState("");

  const load = () => {
    api.plots().then((r) => setItems(r.items || [])).catch((e) => showToast(`图库读取失败：${String(e?.message || e)}`));
  };
  useEffect(() => { load(); }, []);

  const generate = async (kind: string) => {
    if (kind !== "brus_curve" && !dataPath.trim()) {
      showToast("请先填写真实数据文件路径（或把 CSV 拖进窗口上传后填 data/uploads 下的路径）");
      return;
    }
    setBusy(kind);
    try {
      const args: any = { kind };
      if (dataPath.trim() && kind !== "brus_curve") args.path = dataPath.trim();
      if (kind === "brus_curve") args.peak_nm = 530;
      const r = await api.plotGenerate(args);
      showToast(`${KINDS.find((k) => k.id === kind)?.label || kind} 已生成`);
      load();
      if (r?.dir) {
        const found = (await api.plots()).items?.find((x: PlotItem) => x.dir === r.dir);
        if (found) setOpen(found);
      }
    } catch (e: any) {
      showToast(String(e?.message || e));
    } finally {
      setBusy(null);
    }
  };

  const latest = items[0];
  return (
    <div className="space-y-3">
      <section className="rounded-[var(--radius-card)] border border-[var(--color-line)]">
        <div className="flex items-center justify-between border-b border-[var(--color-line)] px-3.5 py-2.5">
          <h3 className="m-0 text-[12px] font-semibold text-[var(--color-ink-2)]">生成</h3>
        </div>
        <div className="space-y-2.5 p-3.5">
          <div className="flex flex-wrap gap-1.5">
            {KINDS.map((k) => (
              <button key={k.id} onClick={() => generate(k.id)} disabled={!!busy}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--color-line-strong)] bg-white px-2.5 py-1.5 text-[12px] text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] hover:text-[var(--color-ink)] disabled:opacity-40">
                {busy === k.id ? <RotateCcw size={12} className="animate-spin" /> : <BarChart3 size={12} />}
                {k.label}
              </button>
            ))}
          </div>
          <div className="text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">
            数据文件（必填，Brus 曲线除外）：把真实实验 CSV 拖进窗口上传后填路径，如 data/uploads/PL.csv；未填将直接报错，不再用教学数据兜底。
          </div>
          <input value={dataPath} onChange={(e) => setDataPath(e.target.value)}
            placeholder="真实数据文件路径（相对仓库或白名单绝对路径）"
            className="w-full rounded-[8px] border border-[var(--color-line-strong)] bg-white px-2.5 py-1.5 text-[12px] outline-none placeholder:text-[var(--color-ink-3)] focus:border-[var(--color-teal)]" />
        </div>
      </section>

      {open ? (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-line)]">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--color-line)] px-3.5 py-2.5">
            <h3 className="m-0 whitespace-nowrap text-[12px] font-semibold text-[var(--color-ink-2)]">
              {KINDS.find((k) => k.id === open.kind)?.label || open.kind || "图表"}
            </h3>
            <button onClick={() => setOpen(null)} className="text-[11px] text-[var(--color-ink-3)] hover:text-[var(--color-ink)]">关闭</button>
          </div>
          <div className="space-y-2.5 p-3.5">
            <ZoomableImage src={assetUrl(open.png)} alt={open.caption || open.name} caption={open.caption}
              downloads={[
                open.png ? { label: "PNG", href: assetUrl(open.png) } : null,
                open.svg ? { label: "SVG", href: assetUrl(open.svg) } : null,
                open.csv ? { label: "CSV", href: assetUrl(open.csv) } : null,
              ].filter(Boolean) as { label: string; href: string }[]} />
            {open.caption && <p className="m-0 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">{open.caption}</p>}
            <div className="flex flex-wrap gap-1.5">
              <a href={assetUrl(open.png)} download className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--color-line-strong)] px-2 py-1 text-[11px] text-[var(--color-ink-2)] hover:border-[var(--color-teal)]">
                <Download size={11} /> PNG
              </a>
              <a href={assetUrl(open.svg)} download className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--color-line-strong)] px-2 py-1 text-[11px] text-[var(--color-ink-2)] hover:border-[var(--color-teal)]">
                <Download size={11} /> SVG
              </a>
              <a href={assetUrl(open.csv)} download className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--color-line-strong)] px-2 py-1 text-[11px] text-[var(--color-ink-2)] hover:border-[var(--color-teal)]">
                <Download size={11} /> CSV
              </a>
            </div>
          </div>
        </section>
      ) : latest ? (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-line)]">
          <div className="flex items-center justify-between border-b border-[var(--color-line)] px-3.5 py-2.5">
            <h3 className="m-0 text-[12px] font-semibold text-[var(--color-ink-2)]">最近</h3>
          </div>
          <button onClick={() => setOpen(latest)} className="block w-full p-3.5 text-left">
            <img src={assetUrl(latest.png)} alt={latest.caption || latest.name}
              className="w-full rounded-[8px] border border-[var(--color-line)] bg-white" />
            <div className="mt-2 text-[11px] text-[var(--color-ink-3)]">
              {KINDS.find((k) => k.id === latest.kind)?.label || latest.kind} · {fileName(latest.png)}
            </div>
          </button>
        </section>
      ) : null}

      <section className="rounded-[var(--radius-card)] border border-[var(--color-line)]">
        <div className="flex items-center justify-between border-b border-[var(--color-line)] px-3.5 py-2.5">
          <h3 className="m-0 text-[12px] font-semibold text-[var(--color-ink-2)]">图库</h3>
          <button onClick={load} className="text-[11px] text-[var(--color-ink-3)] hover:text-[var(--color-ink)]">刷新</button>
        </div>
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 py-8 text-[var(--color-ink-3)]">
            <ImageIcon size={18} />
            <span className="text-[11.5px]">还没有图</span>
          </div>
        ) : (
          <ul className="m-0 max-h-[360px] list-none space-y-1 overflow-y-auto p-2.5">
            {items.map((it) => (
              <li key={it.dir}>
                <button onClick={() => setOpen(it)}
                  className={`flex w-full items-center gap-2 rounded-[8px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--color-rail)] ${open?.dir === it.dir ? "bg-[var(--color-teal-soft)]" : ""}`}>
                  <img src={assetUrl(it.png)} alt="" className="h-10 w-14 shrink-0 rounded-[4px] border border-[var(--color-line)] object-cover" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] text-[var(--color-ink)]">{KINDS.find((k) => k.id === it.kind)?.label || it.kind || it.name}</span>
                    <span className="block truncate text-[10.5px] text-[var(--color-ink-3)]">{new Date((it.created || 0) * 1000).toLocaleString()} · {fileName(it.png)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
