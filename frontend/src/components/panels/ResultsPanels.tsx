import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Layers, BookOpen } from "lucide-react";
import type { PanelId, Turn } from "../../lib/types";
import { Empty, SourceChip, plotDownloads } from "../shared";
import { Button } from "../ui/Button";
import { ZoomableImage, plotAssetUrl } from "../ImageZoom";
import { BrusResult, DiscoveryResult, EvalResult, ExtractResult, HEADGROUP_ZH, InverseResult, LigandCompareCard, LigandResult, MaterialResult, ModelPredictResult, ModelResult, PlotToolCard, PredictResult, RankingResult, SpectraResult } from "../ResultCards";

function QuickLinks({ onOpenPanel }: { onOpenPanel?: (p: PanelId) => void }) {
  if (!onOpenPanel) return null;
  const items: [PanelId, string][] = [["plots", "看图表"], ["catalog", "看样品库四个数字"], ["kb", "查知识库/本地论文"], ["elements", "元素周期表"]];
  return (
    <div className="flex flex-wrap justify-center gap-1.5 px-4">
      {items.map(([id, label]) => (
        <Button key={id} variant="secondary" size="sm" className="rounded-full"
          onClick={() => onOpenPanel(id)}>
          {label}
        </Button>
      ))}
    </div>
  );
}

export function ResultsPanel({ turn, onOpenPanel }: { turn: Turn | null; onOpenPanel?: (p: PanelId) => void }) {
  if (!turn) return (
    <div className="space-y-3">
      <Empty icon={Layers} text="提问后这里会显示结构化结果卡；点击对话中任意一轮可把该轮钉到这里" />
      <QuickLinks onOpenPanel={onOpenPanel} />
    </div>
  );
  const tr = turn.tools[0]?.result;
  // 任务流水线轮次没有 tools：有图则在这里放大显示（截图里的空白页修复），无图给明确去向
  const imgSec = turn.task?.deliverable?.sections?.find((s) => s.type === "image" && (s.png || s.svg || s.overlay));
  if (turn.tools.length === 0 && imgSec) {
    const src = plotAssetUrl(imgSec.png || imgSec.overlay || imgSec.svg);
    return (
      <div className="space-y-3">
        <h3 className="m-0 text-[13px] font-semibold">最近一次结果</h3>
        <ZoomableImage src={src} alt={imgSec.caption || imgSec.title} caption={imgSec.caption}
          downloads={plotDownloads({ png: imgSec.png, svg: imgSec.svg, csv: imgSec.csv, overlay: imgSec.overlay })} />
        <p className="m-0 text-[11px] leading-relaxed text-[var(--color-ink-3)]">完整实验单（参数/风险/下一步）在对话中；图在「图表」页可下载全部版本。</p>
      </div>
    );
  }
  if (turn.tools.length === 0) {
    return (
      <div className="space-y-3">
        <Empty icon={Layers} text={turn.task ? "本轮为任务流程，结果实验单已在对话中显示；点击对话中任意一轮可钉到这里" : "本轮为纯文本回答，没有结构化工具结果；提问含配体/配方/光谱等关键词会触发工具卡"} />
        <QuickLinks onOpenPanel={onOpenPanel} />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <h3 className="m-0 text-[13px] font-semibold">最近一次结果</h3>
      {turn.tools.map((t) => {
        const r = t.result || {};
        if (/analyze_ligand|ligand_card/.test(t.name)) return <LigandResult key={t.id} r={r} />;
        if (/recommend_ligands/.test(t.name)) return <RankingResult key={t.id} r={r} />;
        if (/inverse_design/.test(t.name)) return <InverseResult key={t.id} r={r} />;
        if (/predict_recipe/.test(t.name)) return <PredictResult key={t.id} r={r} />;
        if (/material_info/.test(t.name)) return <MaterialResult key={t.id} r={r} />;
        if (/spectra_fit/.test(t.name)) return <SpectraResult key={t.id} r={r} />;
        if (/brus_size/.test(t.name)) return <BrusResult key={t.id} r={r} />;
        if (/evaluate_recipe_model/.test(t.name)) return <EvalResult key={t.id} r={r} />;
        if (/literature_extract/.test(t.name)) return <ExtractResult key={t.id} r={r} />;
        if (/^model_(train|auto)$/.test(t.name)) return <ModelResult key={t.id} r={r} />;
        if (/^model_(predict|suggest)$/.test(t.name)) return <ModelPredictResult key={t.id} r={r} />;
        if ((t.name === "plot_data" || t.name === "digitize_trace" || t.name === "mechanism_diagram") && (r.files?.png || r.files?.svg || r.files?.overlay))
          return <PlotToolCard key={t.id} t={t} />;
        if (t.name === "ligand_discovery" && r.candidates) return <DiscoveryResult key={t.id} r={r} />;
        if (t.name === "ligand_packing_compare" && (r.rows || []).length >= 2) return (
          <LigandCompareCard key={t.id} title="几何两两对比"
            items={(r.rows || []).map((row: any) => ({
              name: row.name || `${HEADGROUP_ZH[row.headgroup] || row.headgroup || "配体"}配体`,
              headgroup: HEADGROUP_ZH[row.headgroup] || row.headgroup || null,
              binding: row.binding_class || null,
              score: row.matrix_score ?? null, grade: row.matrix_grade ?? null,
              area: row.area_A2 ?? null, gap: row.min_interligand_gap_A ?? null,
              coverage: row.coverage_fraction ?? null, crowded: row.crowded ?? null,
            }))} />
        );
        return null;
      })}
      {turn.tools.every((t) => !/(analyze_ligand|ligand_card|recommend_ligands|inverse_design|predict_recipe|material_info|spectra_fit|brus_size|evaluate_recipe_model|^model_|plot_data|digitize_trace|mechanism_diagram|ligand_discovery|ligand_packing_compare)/.test(t.name)) && tr ? (
        <div className="rounded-lg border border-[var(--color-line)] bg-white px-3 py-2.5 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
          <div className="mb-1 font-medium text-[var(--color-ink)]">本轮工具暂无结构化卡片</div>
          <p className="m-0">已调用工具 <span className="mono">{turn.tools.map((t) => t.name).join("、")}</span>；
          完整结果在对话中显示。需要结构化查看时，可用右栏对应面板（图表/样品/知识库等）打开同一产物。</p>
        </div>
      ) : null}
    </div>
  );
}

export function EvidencePanel({ turn }: { turn: Turn | null }) {
  const rows: any[] = [];
  (turn?.tools || []).forEach((t) => {
    const r = t.result || {};
    const list = r.evidence?.results || r.results || r.patent_hits?.results || [];
    list.forEach((x: any) => rows.push({ ...x, _tool: t.name }));
  });
  if (rows.length === 0) return <Empty icon={BookOpen} text="最近一次回答没有文献/专利命中；问「查 CdSe ligand exchange 文献」试试" />;
  return (
    <div className="space-y-2.5">
      <h3 className="m-0 text-[13px] font-semibold">证据（标题+摘要级，须回原文）</h3>
      {rows.map((e, i) => (
        <div key={i} className="rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] p-2.5">
          <div className="mb-1 flex items-center gap-1.5">
            <SourceChip s={e._tool === "search_patents" ? "patent_sample_evidence" : "literature_evidence"} />
            <span className="text-[10px] text-[var(--color-ink-3)]">{e.year || e.priority_date || ""}</span>
          </div>
          <div className="text-[12px] font-medium leading-snug text-[var(--color-ink)]">{e.title || e.publication_number}</div>
          {(e.doi || e.paper_id) && (
            e.doi ? <a className="mono text-[11.5px] text-[var(--color-teal)] hover:underline" href={`https://doi.org/${e.doi}`} target="_blank" rel="noreferrer">{e.doi}</a>
                 : <span className="mono text-[11.5px] text-[var(--color-ink-3)]">{e.paper_id}</span>
          )}
          {e.snippet && <p className="m-0 mt-1 line-clamp-3 text-[11px] leading-relaxed text-[var(--color-ink-2)]">{e.snippet}</p>}
        </div>
      ))}
    </div>
  );
}
