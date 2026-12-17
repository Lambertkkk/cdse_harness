import { plotAssetUrl } from "./ImageZoom";
import { Badge, type BadgeProps } from "./ui/Badge";

export { Card } from "./ui/Card";

/**
 * 来源 → {标签, Badge 变体}：颜色收敛为五类语义（不要再按来源逐个配色）：
 * 实测/记录=emerald、文献=sky、计算/模型=accent、启发式=amber、估算/读图/产物=neutral（读图加虚线边框）。
 */
const SOURCE_META: Record<string, { label: string; variant: NonNullable<BadgeProps["variant"]> }> = {
  computed_descriptor: { label: "计算", variant: "accent" },
  heuristic_screening: { label: "启发式", variant: "amber" },
  literature_evidence: { label: "文献", variant: "sky" },
  patent_sample_evidence: { label: "专利样本", variant: "sky" },
  model_prediction: { label: "模型", variant: "accent" },
  computed_from_spectrum: { label: "光谱计算", variant: "emerald" },
  evaluation_metric: { label: "评测", variant: "neutral" },
  notebook_record: { label: "实验记录", variant: "emerald" },
  literature_extraction: { label: "文献抽取", variant: "sky" },
  domain_reference: { label: "领域参考", variant: "neutral" },
  comsol_simulation: { label: "COMSOL 仿真", variant: "accent" },
  geometry_construction: { label: "几何构造", variant: "accent" },
  geometry_comparison: { label: "几何对比", variant: "accent" },
  vdw_cross_section: { label: "vdW 截面", variant: "accent" },
  geometry_export: { label: "结构导出", variant: "accent" },
  plot_artifact: { label: "图表产物", variant: "neutral" },
  digitized: { label: "读图数字化", variant: "neutral" },
  mechanism_evidence: { label: "机理证据图", variant: "sky" },
  computed_from_data: { label: "数据计算", variant: "accent" },
  local_paper: { label: "本地论文", variant: "sky" },
};

export function SourceChip({ s }: { s?: string }) {
  const m = s ? SOURCE_META[s] : undefined;
  if (!m) return null;
  return <Badge variant={m.variant} className={s === "digitized" ? "border-dashed" : undefined}>{m.label}</Badge>;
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
