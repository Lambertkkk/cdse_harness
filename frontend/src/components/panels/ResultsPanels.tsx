import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Layers, BookOpen } from "lucide-react";
import type { Turn } from "../../lib/types";
import { Empty, SourceChip } from "../shared";
import { BrusResult, EvalResult, ExtractResult, InverseResult, LigandResult, MaterialResult, ModelPredictResult, ModelResult, PlotToolCard, PredictResult, RankingResult, SpectraResult } from "../ResultCards";

export function ResultsPanel({ turn }: { turn: Turn | null }) {
  if (!turn) return <Empty icon={Layers} text="提问后这里会显示结构化结果卡" />;
  const tr = turn.tools[0]?.result;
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
        return null;
      })}
      {turn.tools.every((t) => !/(analyze_ligand|ligand_card|recommend_ligands|inverse_design|predict_recipe|material_info|spectra_fit|brus_size|evaluate_recipe_model|^model_|plot_data|digitize_trace|mechanism_diagram)/.test(t.name)) && tr ? (
        <pre className="mono max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--color-line)] bg-white p-2.5 text-[10.5px]">{JSON.stringify(tr, null, 2).slice(0, 3000)}</pre>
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
            e.doi ? <a className="mono text-[10.5px] text-[var(--color-teal)] hover:underline" href={`https://doi.org/${e.doi}`} target="_blank" rel="noreferrer">{e.doi}</a>
                 : <span className="mono text-[10.5px] text-[var(--color-ink-3)]">{e.paper_id}</span>
          )}
          {e.snippet && <p className="m-0 mt-1 line-clamp-3 text-[11px] leading-relaxed text-[var(--color-ink-2)]">{e.snippet}</p>}
        </div>
      ))}
    </div>
  );
}
