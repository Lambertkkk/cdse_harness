import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Card, Row, SourceChip } from "../shared";

export function NotebookPanel({ showToast }: { showToast: (m: string) => void }) {
  const [batches, setBatches] = useState<any[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<any>(null);
  const [form, setForm] = useState({ material: "CdSe", solvent: "ODE", temperature_c: 240, growth_time_s: 60, oa: 0.4, oam: 0.1 });
  const reload = () => { api.notebookList().then((r) => setBatches(r.batches || [])).catch((e) => showToast(`批次列表读取失败：${String(e?.message || e)}`)); };
  useEffect(() => { reload(); }, []);
  const add = async () => {
    try {
      await api.notebookAdd({ material: form.material, solvent: form.solvent, temperature_c: form.temperature_c,
        growth_time_s: form.growth_time_s,
        ligands: [{ name: "OA", mmol: form.oa }, { name: "OAm", mmol: form.oam }] });
      showToast("已新建批次"); setForm(form); reload();
    } catch (e: any) { showToast(String(e?.message || e)); }
  };
  const q = async () => {
    if (!query.trim()) return;
    try { setHits(await api.notebookQuery(query.trim())); } catch (e: any) { showToast(String(e?.message || e)); }
  };
  return (
    <div className="space-y-3">
      <Card title="实验批次（SQLite）" right={<SourceChip s="notebook_record" />}>
        <div className="grid grid-cols-2 gap-2 text-[11.5px]">
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">材料</span>
            <input value={form.material} onChange={(e) => setForm({ ...form, material: e.target.value })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">溶剂</span>
            <input value={form.solvent} onChange={(e) => setForm({ ...form, solvent: e.target.value })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">温度 °C</span>
            <input type="number" value={form.temperature_c} onChange={(e) => setForm({ ...form, temperature_c: Number(e.target.value) })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">时间 s</span>
            <input type="number" value={form.growth_time_s} onChange={(e) => setForm({ ...form, growth_time_s: Number(e.target.value) })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">OA mmol</span>
            <input type="number" step="0.05" value={form.oa} onChange={(e) => setForm({ ...form, oa: Number(e.target.value) })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">OAm mmol</span>
            <input type="number" step="0.05" value={form.oam} onChange={(e) => setForm({ ...form, oam: Number(e.target.value) })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
        </div>
        <button onClick={add} className="mt-2 w-full rounded-md bg-[var(--color-teal)] py-1.5 text-[12px] font-medium text-white">记录批次</button>
      </Card>
      <Card title="自然语言查询">
        <div className="flex gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="找出 OA/OAm > 3 且峰位 < 600 nm 的批次"
            className="min-w-0 flex-1 rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1.5 text-[12px] outline-none focus:border-[var(--color-teal)]" />
          <button onClick={q} className="rounded-md border border-[var(--color-teal-line)] bg-[var(--color-teal-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--color-teal)]">查询</button>
        </div>
      </Card>
      {hits && (
        <Card title={`命中 ${hits.n} 条`}>
          {hits.batches.map((b: any) => (
            <div key={b.batch_id} className="mb-1.5 rounded-md bg-white px-2 py-1.5 text-[11px]">
              <div className="mono font-medium">{b.batch_id}</div>
              <div className="text-[var(--color-ink-3)]">{b.material} · {(b.ligands || []).map((l: any) => `${l.name} ${l.mmol}`).join(" / ")}</div>
            </div>
          ))}
          {hits.note && <p className="m-0 text-[10.5px] text-[var(--color-ink-3)]">{hits.note}</p>}
        </Card>
      )}
      <Card title={`全部批次（${batches.length}）`}>
        {batches.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">暂无记录。</div>}
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {batches.map((b) => (
            <div key={b.batch_id} className="rounded-md bg-white px-2 py-1.5 text-[11px]">
              <div className="mono font-medium">{b.batch_id}</div>
              <div className="text-[var(--color-ink-3)]">{b.material} · {(b.ligands || []).map((l: any) => l.name).join("/")} · {b.temperature_c}°C</div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
