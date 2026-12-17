import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Card, Row, SourceChip } from "../shared";
import { HEADGROUP_ZH, Ligand3D, LigandCompareCard } from "../ResultCards";

/** 结构分析：输入 SMILES 或配体名 → 描述符 + 3D + 表面几何 + 配位估算。preset 供元素面板跳转预设。 */
export function StructurePanel({ showToast, preset }: { showToast: (m: string) => void; preset?: string }) {
  const [input, setInput] = useState(preset || "OA");
  useEffect(() => { if (preset) setInput(preset); }, [preset]);
  const [card, setCard] = useState<any>(null);
  const [coord, setCoord] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [nLig, setNLig] = useState(4);
  const [tilt, setTilt] = useState(35);

  const isSmiles = /^[A-Za-z0-9@+\-\[\]\(\)=#$:\\/%.]+$/.test(input.trim()) && !/^\s*$/.test(input);

  const run = async () => {
    if (!input.trim()) return;
    setBusy(true); setErr(null); setCard(null); setCoord(null);
    try {
      const r = await api.tool("ligand_card", isSmiles && input.length > 8 ? { smiles: input.trim() } : { name: input.trim() });
      setCard(r);
      const smiles = r?.descriptor?.smiles;
      if (smiles) {
        const c = await fetch(`/api/struct/coordination?smiles=${encodeURIComponent(smiles)}&headgroup=${encodeURIComponent(r.descriptor.headgroup || "carboxylate")}`).then((x) => x.json());
        if (c.ok) setCoord(c);
      }
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(false); }
  };

  const d = card?.descriptor || {};
  const c = card?.compatibility || {};
  return (
    <div className="space-y-3">
      <Card title="配体结构分析" right={<SourceChip s="computed_descriptor" />}>
        <div className="flex gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") run(); }}
            placeholder="配体名（OA / TOPO）或 SMILES"
            className="ctl-input min-w-0 flex-1 py-1.5 text-[12px]" />
          <button onClick={run} disabled={busy || !input.trim()}
            className="rounded-md bg-[var(--color-ink)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-40">
            {busy ? "分析中" : "分析"}
          </button>
        </div>
        <div className="mt-2 flex gap-2">
          {["OA", "OAm", "TOPO", "DDT", "ODPA"].map((n) => (
            <button key={n} onClick={() => { setInput(n); }}
              className="rounded-[6px] border border-[var(--color-line)] px-2 py-0.5 text-[10.5px] text-[var(--color-ink-3)] transition-colors hover:border-[var(--color-line-strong)] hover:text-[var(--color-ink-2)]">
              {n}
            </button>
          ))}
        </div>
      </Card>

      {err && <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--color-danger)]">{err}</div>}

      {card && (
        <Card title={d.chinese_name || d.canonical || input} right={<SourceChip s="computed_descriptor" />}>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]">
            <Row k="头基" v={d.headgroup ?? "—"} />
            <Row k="结合类型" v={d.binding_class ?? "—"} />
            <Row k="链长" v={d.chain_carbons != null ? `C${d.chain_carbons}` : "—"} />
            <Row k="描述符来源" v={d.descriptor_source ?? "—"} />
            {d.rdkit_mw != null && <Row k="MW" v={`${d.rdkit_mw} g/mol`} />}
            {d.rdkit_mol_logp != null && <Row k="MolLogP" v={String(d.rdkit_mol_logp)} />}
            {d.rdkit_tpsa != null && <Row k="TPSA" v={`${d.rdkit_tpsa} Å²`} />}
            {d.rdkit_rotatable_bonds != null && <Row k="可旋转键" v={String(d.rdkit_rotatable_bonds)} />}
            <Row k={`${c.matrix || "COC"} 初筛`} v={c.score != null ? `${c.score} / 100 (${c.grade})` : "—"} />
          </dl>
          {d.smiles && (
            <div className="mono mt-2 truncate rounded bg-[var(--color-rail)] px-2 py-1 text-[10px] text-[var(--color-ink-2)]" title={d.smiles}>
              {d.smiles}
            </div>
          )}
          {(d.warnings || []).slice(0, 3).map((w: string, i: number) => (
            <p key={i} className="m-0 mt-1.5 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
          ))}
          <Ligand3D smiles={d.smiles} headgroup={d.headgroup} />
        </Card>
      )}

      {coord && (
        <Card title="配位几何估算" right={<SourceChip s="computed_descriptor" />}>
          <dl className="space-y-1 text-[11.5px]">
            <Row k="Cd–配位原子距离" v={`${coord.contact_distance_A} Å`} />
            <Row k="配体伸展长度" v={`${coord.ligand_reach_A} Å`} />
            <Row k="vdW 截面面积" v={`${coord.estimated_footprint_A2} Å²`} />
            <Row k="5 nm 量子点最大几何容纳" v={`≈ ${coord.max_ligands_on_5nm_dot} 个`} />
          </dl>
          <p className="m-0 mt-2 text-[10px] leading-relaxed text-[var(--color-amber)]">{coord.warning}</p>
        </Card>
      )}

      <PackingCompare />
    </div>
  );
}

/** 从已选配体里按 SMILES 找回显示名（OA/TOPO…），找不到就截断 SMILES。 */
function shortLigand(row: any, rows: any[]): string {
  const hit = rows.find((r) => r.smiles === row.smiles);
  if (hit?.name) return hit.name;
  const s = String(row.smiles || "");
  return s.length > 12 ? s.slice(0, 11) + "…" : s;
}

/** 多配体钝化几何对比：只比几何与启发式基质分，不给"钝化总分"。 */
function PackingCompare() {
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<any>(null);
  const [shell, setShell] = useState(0);
  const [mat, setMat] = useState("ZnS");
  const [nLig, setNLig] = useState(8);
  const [tilt, setTilt] = useState(35);

  const add = async (name: string) => {
    try {
      const r = await api.tool("ligand_card", { name });
      const smi = r?.descriptor?.smiles;
      if (!smi) { setErr(`未找到 ${name} 的 SMILES`); return; }
      setRows((p) => p.some((x) => x.smiles === smi)
        ? p
        : [...p, { name, smiles: smi, headgroup: r.descriptor.headgroup }]);
    } catch (e: any) { setErr(String(e?.message || e)); }
  };

  const run = async () => {
    if (rows.length < 2) { setErr("至少选 2 个配体"); return; }
    setBusy(true); setErr(null); setRes(null);
    try {
      const r = await fetch(`/api/struct/compare?smiles=${encodeURIComponent(JSON.stringify(rows.map((x) => x.smiles)))}`
        + `&radius=25&shell=${shell}&shell_material=${encodeURIComponent(mat)}&n=${nLig}&tilt=${tilt}`).then((x) => x.json());
      if (!r.ok) throw new Error(r.error || "对比失败");
      setRes(r);
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(false); }
  };

  return (
    <Card title="配体钝化几何对比" right={<SourceChip s="geometry_comparison" />}>
      <div className="flex flex-wrap gap-1.5">
        {["OA", "OAm", "TOPO", "DDT", "ODPA"].map((n) => (
          <button key={n} onClick={() => add(n)}
            className="rounded-[6px] border border-[var(--color-line)] px-2 py-0.5 text-[10.5px] text-[var(--color-ink-3)] transition-colors hover:border-[var(--color-line-strong)] hover:text-[var(--color-ink-2)]">
            + {n}
          </button>
        ))}
      </div>
      {rows.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {rows.map((r) => (
            <span key={r.smiles} className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--color-rail)] px-1.5 py-0.5 text-[10.5px] text-[var(--color-ink-2)]">
              {r.name || r.smiles.slice(0, 10)}
              <button onClick={() => setRows((p) => p.filter((x) => x.smiles !== r.smiles))}
                className="text-[var(--color-ink-3)] hover:text-[var(--color-danger)]">×</button>
            </span>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[var(--color-ink-3)]">
        <label className="flex items-center gap-1.5">
          壳厚
          <input type="range" min={0} max={12} step={1} value={shell}
            onChange={(e) => setShell(Number(e.target.value))} className="w-14 accent-[var(--color-teal)]" />
          <span className="w-6 tabular-nums text-[var(--color-ink-2)]">{shell} Å</span>
        </label>
        <select value={mat} onChange={(e) => setMat(e.target.value)}
          className="rounded-[6px] border border-[var(--color-line-strong)] bg-white px-1.5 py-0.5 text-[10.5px] text-[var(--color-ink-2)]">
          {["ZnS", "CdS", "ZnSe"].map((m) => <option key={m}>{m}</option>)}
        </select>
        <label className="flex items-center gap-1.5">
          配体数
          <input type="range" min={4} max={16} step={2} value={nLig}
            onChange={(e) => setNLig(Number(e.target.value))} className="w-14 accent-[var(--color-teal)]" />
          <span className="w-4 tabular-nums text-[var(--color-ink-2)]">{nLig}</span>
        </label>
        <button onClick={run} disabled={busy || rows.length < 2}
          className="rounded-md bg-[var(--color-ink)] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40">
          {busy ? "对比中" : "对比"}
        </button>
      </div>
      {err && <p className="m-0 mt-2 text-[10.5px] text-[var(--color-danger)]">{err}</p>}
      {res && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-[var(--color-rail)] text-left text-[10px] text-[var(--color-ink-3)]">
                <th className="px-1.5 py-1">配体</th>
                <th className="px-1.5 py-1">头基</th>
                <th className="px-1.5 py-1 text-right">截面 Å²</th>
                <th className="px-1.5 py-1 text-right">间距 Å</th>
                <th className="px-1.5 py-1 text-right">覆盖</th>
                <th className="px-1.5 py-1 text-right">COC</th>
              </tr>
            </thead>
            <tbody>
              {(res.rows || []).map((x: any, i: number) => (
                <tr key={i} className="border-t border-[var(--color-line)]">
                  <td className="px-1.5 py-1 text-[11px] font-medium text-[var(--color-ink-2)]" title={x.smiles}>{shortLigand(x, rows)}</td>
                  <td className="px-1.5 py-1 text-[10.5px] text-[var(--color-ink-3)]">{x.headgroup || "—"}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{x.area_A2 ?? "—"}</td>
                  <td className={`px-1.5 py-1 text-right tabular-nums ${x.crowded ? "text-[var(--color-danger)]" : ""}`}>{x.min_interligand_gap_A ?? "—"}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{x.coverage_fraction != null ? `${Math.round(x.coverage_fraction * 100)}%` : "—"}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{x.matrix_score ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 mt-1.5 text-[10px] leading-relaxed text-[var(--color-amber)]">{res.warning}</p>
        </div>
      )}
      {res && (res.rows || []).length >= 2 && (
        <div className="mt-3">
          <LigandCompareCard title="两两对比（几何+初筛）"
            items={(res.rows || []).map((x: any) => ({
              name: x.name || shortLigand(x, rows),
              headgroup: HEADGROUP_ZH[x.headgroup] || x.headgroup || null,
              binding: x.binding_class || null,
              score: x.matrix_score ?? null, grade: x.matrix_grade ?? null,
              area: x.area_A2 ?? null, gap: x.min_interligand_gap_A ?? null,
              coverage: x.coverage_fraction ?? null, crowded: x.crowded ?? null,
            }))} />
        </div>
      )}
    </Card>
  );
}
