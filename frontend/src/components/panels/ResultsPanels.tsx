import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Layers, BookOpen, ChevronRight } from "lucide-react";
import type { PanelId, ToolRun, Turn } from "../../lib/types";
import { Empty, SourceChip, plotDownloads } from "../shared";
import { Button } from "../ui/Button";
import { ZoomableImage, plotAssetUrl } from "../ImageZoom";
import { HEADGROUP_ZH, LigandCompareCard, PlotToolCard, modelTypeLabel } from "../ResultCards";

const COMPACT_LABEL: Record<string, string> = {
  analyze_ligand: "配体分析", ligand_card: "配体卡片", recommend_ligands: "配体推荐",
  inverse_design: "逆向设计", predict_recipe: "配方预测", material_info: "材料速查",
  spectra_fit: "光谱拟合", brus_size: "Brus 粒径", evaluate_recipe_model: "配方模型评测",
  literature_extract: "文献抽取", ligand_discovery: "配体发现",
  model_train: "模型训练", model_auto: "自动建模", model_predict: "模型预测", model_suggest: "下一批实验建议",
};

/** 右栏紧凑摘要：完整卡只在对话中出现一次（截图重复渲染修复），右栏给关键数 + 定位回对话。 */
function CompactResult({ t, turn, onLocate }: { t: ToolRun; turn: Turn; onLocate?: (t: Turn) => void }) {
  const r: any = t.result || {};
  let line = t.summary || "";
  const met = r.metrics?.cv || r.metrics?.holdout || {};
  if (/^model_train$/.test(t.name) && met.rmse != null) line = `CV R² ${met.r2 ?? "—"} · RMSE ${met.rmse} · MAE ${met.mae ?? "—"}`;
  if (t.name === "model_auto" && r.best_model_type) line = `最佳 ${modelTypeLabel(r.best_model_type)}（${r.best_model_id || ""}）`;
  if (t.name === "brus_size" && r.diameter_nm != null) line = `直径 ${r.diameter_nm} nm`;
  if (t.name === "spectra_fit") line = `峰位 ${r.fit?.peak_nm ?? r.peak_nm ?? "—"} nm`;
  return (
    <div className="rounded-[12px] border border-[var(--color-line)] bg-white px-3.5 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-[var(--color-ink)]">{COMPACT_LABEL[t.name] || t.name}</span>
        {onLocate && <Button variant="ghost" size="xs" onClick={() => onLocate(turn)}>在对话中定位</Button>}
      </div>
      {line && <p className="m-0 mt-1 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">{line}</p>}
      <p className="m-0 mt-1 text-[11.5px] text-[var(--color-ink-3)]">完整卡片在对话中；图与宽表在此放大。</p>
    </div>
  );
}

function QuickLinks({ onOpenPanel }: { onOpenPanel?: (p: PanelId) => void }) {
  if (!onOpenPanel) return null;
  const items: [PanelId, string][] = [["plots", "看图表"], ["catalog", "看样品库四个数字"], ["kb", "查知识库/本地论文"], ["elements", "元素周期表"]];
  return (
    <nav className="mx-auto w-full max-w-[260px] overflow-hidden rounded-[8px] border border-[var(--color-line)] bg-white" aria-label="快捷入口">
      {items.map(([id, label], i) => (
        <button key={id} type="button" onClick={() => onOpenPanel(id)}
          className={`flex w-full items-center justify-between px-3 py-2 text-left text-[12.5px] text-[var(--color-ink-2)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)] ${i > 0 ? "border-t border-[var(--color-line)]" : ""}`}>
          <span>{label}</span>
          <ChevronRight size={12} className="shrink-0 text-[var(--color-ink-3)]" />
        </button>
      ))}
    </nav>
  );
}

export function ResultsPanel({ turn, onOpenPanel, onLocate }: {
  turn: Turn | null; onOpenPanel?: (p: PanelId) => void; onLocate?: (t: Turn) => void;
}) {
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
        <Empty icon={Layers} text={turn.task ? "本轮为任务流程，结果实验单已在对话中显示；点击对话中任意一轮可钉到这里" : "本轮为纯文本回答，没有结构化工具结果。在对话中追问具体体系（如配体/配方/光谱文件）即可得到结构化卡片。"} />
        <QuickLinks onOpenPanel={onOpenPanel} />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <h3 className="m-0 text-[13px] font-semibold">最近一次结果</h3>
      {turn.tools.map((t) => {
        const r = t.result || {};
        // 图在右栏放大（宽内容正当）；其余完整卡只在对话里出现一次，右栏给紧凑摘要+定位
        if ((t.name === "plot_data" || t.name === "digitize_trace" || t.name === "mechanism_diagram") && (r.files?.png || r.files?.svg || r.files?.overlay))
          return <PlotToolCard key={t.id} t={t} />;
        if (/analyze_ligand|ligand_card|recommend_ligands|inverse_design|predict_recipe|material_info|spectra_fit|brus_size|evaluate_recipe_model|literature_extract|ligand_discovery|^model_/.test(t.name))
          return <CompactResult key={t.id} t={t} turn={turn} onLocate={onLocate} />;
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
