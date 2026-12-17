import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Card, Row, SourceChip } from "../shared";
import { InverseResult } from "../ResultCards";
import type { Turn } from "../../lib/types";

export function ModelsPanel({ status, target, setTarget, onDone }: { status: any; target: number; setTarget: (n: number) => void; onDone: (t: Turn) => void }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [disc, setDisc] = useState<any>(null);
  const [discBusy, setDiscBusy] = useState(false);
  const run = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.inverse(target, 5);
      setRes(r);
      onDone({ id: crypto.randomUUID(), question: `逆向设计 ${target} nm`, mode: "offline",
        answer: "", tools: [{ id: "inv", name: "inverse_design", args: JSON.stringify({ target_nm: target }), ok: true, result: r }],
        at: Date.now() });
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(false); }
  };
  const runDisc = async () => {
    setDiscBusy(true); setErr(null);
    try {
      const r = await api.discoveryRun("COC", 4, 16, "offline");
      setDisc(r);
      onDone({ id: crypto.randomUUID(), question: "配体发现活动", mode: "local",
        answer: "", tools: [{ id: "disc", name: "ligand_discovery", args: JSON.stringify({ matrix: "COC" }), ok: true, result: r }],
        at: Date.now() });
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setDiscBusy(false); }
  };
  return (
    <div className="space-y-3">
      <Card title="逆向设计（CdSe_ML 数据空间）" right={<SourceChip s="model_prediction" />}>
        <div className="flex items-end gap-2">
          <label className="flex-1">
            <span className="mb-1 block text-[10.5px] text-[var(--color-ink-3)]">目标峰位 (nm)</span>
            <input type="number" value={target} onChange={(e) => setTarget(Number(e.target.value))}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1.5 text-[13px] outline-none focus:border-[var(--color-teal)]" />
          </label>
          <button onClick={run} disabled={busy}
            className="rounded-md bg-[var(--color-teal)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50">{busy ? "搜索中" : "搜索候选"}</button>
        </div>
        <p className="m-0 mt-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">在公开训练数据的真实参数组合中按预测峰位排序；不含 PLQY/换配体变量。</p>
      </Card>
      {err && <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--color-danger)]">{err}</div>}
      {res && <InverseResult r={res} />}
      <Card title="配体发现活动（PerovAgent 式循环）" right={<SourceChip s="heuristic_screening" />}>
        <p className="m-0 mb-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">
          探索/利用提议 → RDKit 录用闸 → 启发式目标打分 → SMARTS 原则统计（含混杂审计）→ JSONL 日志。
          目标是 COC 相容性代理分数，<b>不是结合能/实测</b>。
        </p>
        <button onClick={runDisc} disabled={discBusy}
          className="w-full rounded-md bg-[var(--color-teal)] py-1.5 text-[12px] font-medium text-white disabled:opacity-50">{discBusy ? "运行中…" : "启动一次发现活动（本地，≤16 分子）"}</button>
        {disc && (
          <div className="mt-2 space-y-2 text-[11.5px]">
            <div className="flex justify-between text-[var(--color-ink-3)]">
              <span>评估 {disc.n_evaluated} · 拒收 {disc.n_rejected}</span><span>{disc.elapsed_s}s</span>
            </div>
            {(disc.candidates || []).slice(0, 5).map((c: any, i: number) => (
              <div key={i} className="flex items-center gap-2 rounded bg-white px-2 py-1">
                <span className="w-4 text-[10px] text-[var(--color-ink-3)]">{i + 1}</span>
                <span className="mono min-w-0 flex-1 truncate" title={c.smiles}>{c.smiles}</span>
                <span className="text-[10px] text-[var(--color-ink-3)]">{c.anchor}</span>
                <span className={`w-9 text-right font-semibold ${c.score >= 75 ? "text-[var(--color-teal)]" : c.score >= 55 ? "text-[var(--color-amber)]" : "text-[var(--color-danger)]"}`}>{c.score}</span>
              </div>
            ))}
            {(disc.principles || []).length > 0 && (
              <div className="rounded bg-white p-2">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--color-ink-3)]">原则台账</div>
                {disc.principles.map((p: any) => (
                  <div key={p.id} className="mb-1 text-[10.5px]">
                    <span className={`mr-1 rounded px-1 py-px text-[9.5px] ${p.verdict === "supported" ? "bg-emerald-50 text-emerald-700" : p.verdict === "contradicted" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"}`}>{p.verdict}</span>
                    <span className="mono">{p.smarts}</span>
                    <span className="text-[var(--color-ink-3)]"> p={p.p_value ?? "—"} Δ={p.delta ?? "—"}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="truncate text-[10px] text-[var(--color-ink-3)]" title={disc.log}>日志：{disc.log}</div>
          </div>
        )}
      </Card>
      <Card title="当前模型口径">
        <dl className="space-y-1.5 text-[11.5px]">
          <Row k="LLM" v={status?.llm?.configured ? `${status.llm.provider} · ${status.llm.model}` : "未配置"} />
          <Row k="配方模型" v={status?.recipe_model?.loaded ? "随机森林（CdSe_ML）" : "按需训练"} />
          <Row k="Peak MAE" v="约 8.4 nm（分布外测试）" />
          <Row k="FWHM MAE" v="约 2.4 nm（分布外测试）" />
        </dl>
      </Card>
    </div>
  );
}
