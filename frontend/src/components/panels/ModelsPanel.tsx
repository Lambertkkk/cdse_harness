import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Card, Row, SourceChip } from "../shared";
import { DiscoveryResult, InverseResult } from "../ResultCards";
import type { Turn } from "../../lib/types";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { NativeSelect } from "../ui/NativeSelect";

export function ModelsPanel({ status, target, setTarget, onDone }: { status: any; target: number; setTarget: (n: number) => void; onDone: (t: Turn) => void }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [disc, setDisc] = useState<any>(null);
  const [discBusy, setDiscBusy] = useState(false);
  const [discMatrix, setDiscMatrix] = useState("COC");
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
      const r = await api.discoveryRun(discMatrix, 4, 16, "offline");
      setDisc(r);
      onDone({ id: crypto.randomUUID(), question: "配体发现活动", mode: "local",
        answer: "", tools: [{ id: "disc", name: "ligand_discovery", args: JSON.stringify({ matrix: discMatrix }), ok: true, result: r }],
        at: Date.now() });
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setDiscBusy(false); }
  };
  return (
    <div className="space-y-3">
      <Card title="逆向设计（CdSe_ML 数据空间）" right={<SourceChip s="model_prediction" />}>
        <div className="flex items-end gap-2">
          <label className="flex-1">
            <span className="mb-1 block text-[11.5px] text-[var(--color-ink-3)]">目标峰位 (nm)</span>
            <Input type="number" value={target} onChange={(e) => setTarget(Number(e.target.value))} className="text-[13px]" aria-label="目标峰位（nm）" />
          </label>
          <Button variant="primary" size="md" onClick={run} disabled={busy}>{busy ? "搜索中" : "搜索候选"}</Button>
        </div>
        <p className="m-0 mt-2 text-[11.5px] leading-relaxed text-[var(--color-ink-3)]">在公开训练数据的真实参数组合中按预测峰位排序；不含 PLQY/换配体变量。</p>
      </Card>
      {err && <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--color-danger)]">{err}</div>}
      {res && <InverseResult r={res} />}
      <Card title="配体发现活动（PerovAgent 式循环）" right={<SourceChip s="heuristic_screening" />}>
        <p className="m-0 mb-2 text-[11.5px] leading-relaxed text-[var(--color-ink-3)]">
          探索/利用提议 → RDKit 录用闸 → 启发式目标打分 → SMARTS 原则统计（含混杂审计）→ JSONL 日志。
          目标是所选基质的相容性代理分数，<b>不是结合能/实测</b>。
        </p>
        <label className="mb-2 block">
          <span className="mb-1 block text-[11.5px] text-[var(--color-ink-3)]">目标基质</span>
          <NativeSelect value={discMatrix} onChange={(e) => setDiscMatrix(e.target.value)} aria-label="配体发现目标基质">
            {["COC", "COP", "PMMA", "PDMS_silicone", "aqueous", "toluene"].map((m) => <option key={m} value={m}>{m}</option>)}
          </NativeSelect>
        </label>
        <Button variant="primary" size="md" className="w-full" onClick={runDisc} disabled={discBusy}>{discBusy ? "运行中…" : "启动一次发现活动（本地，≤16 分子）"}</Button>
        {disc && (
          <div className="mt-2">
            <DiscoveryResult r={disc} />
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
