import type { ReactNode } from "react";
import { plotAssetUrl } from "./ImageZoom";

export const SOURCE_META: Record<string, { label: string; cls: string }> = {
  computed_descriptor: { label: "计算", cls: "bg-teal-50 text-teal-700 border-teal-200" },
  heuristic_screening: { label: "启发式", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  literature_evidence: { label: "文献", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  patent_sample_evidence: { label: "专利样本", cls: "bg-violet-50 text-violet-700 border-violet-200" },
  model_prediction: { label: "模型", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  computed_from_spectrum: { label: "光谱计算", cls: "bg-teal-50 text-teal-700 border-teal-200" },
  evaluation_metric: { label: "评测", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  notebook_record: { label: "实验记录", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  literature_extraction: { label: "文献抽取", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  domain_reference: { label: "领域参考", cls: "bg-stone-100 text-stone-600 border-stone-200" },
  comsol_mock: { label: "COMSOL mock", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  comsol_simulation: { label: "COMSOL 仿真", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  geometry_construction: { label: "几何构造", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  geometry_comparison: { label: "几何对比", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  vdw_cross_section: { label: "vdW 截面", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  geometry_export: { label: "结构导出", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  plot_artifact: { label: "图表产物", cls: "bg-cyan-50 text-cyan-700 border-cyan-200" },
  digitized: { label: "读图数字化", cls: "bg-orange-50 text-orange-700 border-orange-200" },
  mechanism_evidence: { label: "机理证据图", cls: "bg-teal-50 text-teal-700 border-teal-200" },
  computed_from_data: { label: "数据计算", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  local_paper: { label: "本地论文", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

export function SourceChip({ s }: { s?: string }) {
  const m = s ? SOURCE_META[s] : undefined;
  if (!m) return null;
  return <span className={`inline-flex items-center rounded border px-1.5 py-px text-[10px] leading-4 ${m.cls}`}>{m.label}</span>;
}

export function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-[var(--color-ink-3)]">{k}</dt>
      <dd className="truncate font-medium text-[var(--color-ink-2)]" title={v}>{v}</dd>
    </div>
  );
}

export function Empty({ icon: Icon, text }: { icon: any; text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--color-rail)] text-[var(--color-ink-3)]">
        <Icon size={19} strokeWidth={1.5} />
      </span>
      <span className="max-w-[240px] text-[11.5px] leading-relaxed text-[var(--color-ink-3)]">{text}</span>
    </div>
  );
}

export function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-white shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--color-line)] px-3.5 py-2.5">
        <h3 className="m-0 text-[12px] font-semibold text-[var(--color-ink-2)]">{title}</h3>
        {right}
      </div>
      <div className="p-3.5">{children}</div>
    </section>
  );
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white p-2">
      <div className="text-[10px] uppercase tracking-wide text-[var(--color-ink-3)]">{label}</div>
      <div className="mt-0.5 text-[15px] font-semibold text-[var(--color-teal)]">{value}</div>
    </div>
  );
}

export function plotDownloads(files?: { png?: string | null; svg?: string | null; csv?: string | null; overlay?: string | null }) {
  const out: { label: string; href: string }[] = [];
  if (files?.png) out.push({ label: "PNG", href: plotAssetUrl(files.png) });
  if (files?.svg) out.push({ label: "SVG", href: plotAssetUrl(files.svg) });
  if (files?.csv) out.push({ label: "CSV", href: plotAssetUrl(files.csv) });
  return out;
}
