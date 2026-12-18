import { lazy, Suspense, useEffect, useState } from "react";
import { AlertTriangle, Box, Download, Maximize2 } from "lucide-react";
import { Dialog, DialogContent } from "./ui/Dialog";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { NativeSelect } from "./ui/NativeSelect";
import { Progress } from "./ui/Progress";
import { Slider } from "./ui/Slider";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/Table";
import { compareRows, compareSummary, type LigandItem } from "../lib/ligandCompare";
import type { PanelId, ToolRun, Turn } from "../lib/types";
import { Card, Row, SourceChip, plotDownloads } from "./shared";
import { ZoomableImage, plotAssetUrl } from "./ImageZoom";

const MoleculeViewer = lazy(() =>
  import("./MoleculeViewer").then((m) => ({ default: m.MoleculeViewer })));

/** 配体 3D：按需拉取坐标，展示球棍模型 + 表面摆放。 */
export function Ligand3D({ smiles, headgroup, autoLoad = true }: { smiles?: string; headgroup?: string; autoLoad?: boolean }) {
  // 对话内默认不自动加载（历史轮次会一起发请求）；右栏卡片 autoLoad 默认开
  const [started, setStarted] = useState(autoLoad);
  const [fsOpen, setFsOpen] = useState(false);
  const [mode, setMode] = useState<"ligand" | "surface">("ligand");
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [nLig, setNLig] = useState(8);
  const [tilt, setTilt] = useState(35);
  const [radius, setRadius] = useState(25);
  const [shell, setShell] = useState(0);
  const [shellMat, setShellMat] = useState("ZnS");

  useEffect(() => {
    if (!smiles || !started) return;
    setBusy(true); setErr(null); setData(null);
    const url = mode === "ligand"
      ? `/api/struct/ligand3d?smiles=${encodeURIComponent(smiles)}`
      : `/api/struct/surface?smiles=${encodeURIComponent(smiles)}&headgroup=${encodeURIComponent(headgroup || "carboxylate")}&n=${nLig}&tilt=${tilt}&radius=${radius}&shell=${shell}&shell_material=${encodeURIComponent(shellMat)}`;
    fetch(url).then((r) => r.json())
      .then((d) => { if (d.ok) setData(d); else setErr(d.error || "3D 生成失败"); })
      .catch((e) => setErr(String(e?.message || e)))
      .finally(() => setBusy(false));
  }, [smiles, headgroup, mode, nLig, tilt, radius, shell, shellMat, started]);

  if (!smiles) return null;
  return (
    <div className="mt-3 border-t border-[var(--color-line)] pt-2.5">
      <div className="mb-2 flex items-center gap-1">
        {([["ligand", "配体 3D"], ["surface", "表面包覆"]] as const).map(([id, label]) => (
          <Button key={id} size="sm" variant={mode === id ? "accent" : "ghost"} onClick={() => setMode(id)}>
            {label}
          </Button>
        ))}
        {data?.method && <span className="ml-auto text-[9.5px] text-[var(--color-ink-3)]">{data.method}</span>}
        {data && !busy && (
          <Button size="sm" variant="secondary" onClick={() => setFsOpen(true)} title="放大查看 3D" className="ml-1">
            <Maximize2 size={11} /> 放大
          </Button>
        )}
      </div>
      {!started ? (
        <Button variant="secondary" onClick={() => setStarted(true)}
          className="grid h-auto w-full place-items-center gap-1.5 border-dashed bg-[var(--color-rail)]/60 py-7 text-[11.5px] hover:border-[var(--color-teal)] hover:text-[var(--color-teal)]">
          <Box size={16} /> 加载 3D 模型（RDKit 构象/表面摆放）
        </Button>
      ) : null}
      {started && mode === "surface" && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--color-ink-3)]">
          <label className="flex items-center gap-1.5">
            配体数
            <Slider aria-label="配体数" min={2} max={16} step={1} value={nLig} onValueChange={setNLig} className="w-16" />
            <span className="w-4 tabular-nums text-[var(--color-ink-2)]">{nLig}</span>
          </label>
          <label className="flex items-center gap-1.5">
            倾角
            <Slider aria-label="倾角" min={0} max={90} step={5} value={tilt} onValueChange={setTilt} className="w-16" />
            <span className="w-7 tabular-nums text-[var(--color-ink-2)]">{tilt}°</span>
          </label>
          <label className="flex items-center gap-1.5">
            核半径
            <Slider aria-label="核半径" min={10} max={50} step={1} value={radius} onValueChange={setRadius} className="w-16" />
            <span className="w-8 tabular-nums text-[var(--color-ink-2)]">{radius} Å</span>
          </label>
          <label className="flex items-center gap-1.5">
            壳厚
            <Slider aria-label="壳厚" min={0} max={12} step={1} value={shell} onValueChange={setShell} className="w-16" />
            <span className="w-7 tabular-nums text-[var(--color-ink-2)]">{shell} Å</span>
          </label>
          <NativeSelect aria-label="壳层材料" value={shellMat} onChange={(e) => setShellMat(e.target.value)}
            className="w-auto py-0.5 text-[11.5px]">
            {["ZnS", "CdS", "ZnSe"].map((m) => <option key={m} value={m}>{m}</option>)}
          </NativeSelect>
        </div>
      )}
      {busy && <div className="grid place-items-center rounded-[10px] border border-[var(--color-line)] bg-[var(--color-rail)] py-16 text-[11px] text-[var(--color-ink-3)]">生成 3D 构象…</div>}
      {err && <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[11px] text-[var(--color-danger)]">{err}</div>}
      {data && !busy && (
        <>
          <Suspense fallback={<div className="grid place-items-center rounded-[10px] border border-[var(--color-line)] bg-[var(--color-rail)] text-[11px] text-[var(--color-ink-3)]" style={{ height: mode === "ligand" ? 300 : 340 }}>加载 3D 引擎…</div>}>
            <MoleculeViewer atoms={data.atoms} bonds={data.bonds} core={data.core}
              shell={data.shell} height={mode === "ligand" ? 300 : 340} />
          </Suspense>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[var(--color-ink-3)]">
            {data.formula && <span>{data.formula}</span>}
            {data.n_atoms != null && <span>{data.n_atoms} 原子</span>}
            {data.forcefield_energy_kcal != null && <span>E = {data.forcefield_energy_kcal} kcal/mol</span>}
            {data.min_interligand_gap_A != null && (
              <span className={data.crowded ? "text-[var(--color-danger)]" : ""}>
                配体间最近 {data.min_interligand_gap_A} Å{data.crowded ? "（重叠）" : ""}
              </span>
            )}
            {data.contact_distance_A != null && <span>Cd–配位原子 ≈ {data.contact_distance_A} Å</span>}
            {data.shell?.outer_A ? <span>壳 {data.shell.material || ""} {data.shell_thickness_A} Å（外径 {data.shell.outer_A} Å）</span> : null}
            {data.coverage_fraction != null && <span>几何覆盖率 {Math.round(data.coverage_fraction * 100)}%</span>}
          </div>
          {data.warning && (
            <p className="m-0 mt-1.5 text-[10px] leading-relaxed text-[var(--color-amber)]">{data.warning}</p>
          )}
        </>
      )}
      <Dialog open={fsOpen} onOpenChange={setFsOpen}>
        {fsOpen && data && (
          <DialogContent title={mode === "surface" ? "表面包覆（放大）" : "配体 3D（放大）"} description={data.method || undefined} width="min(980px, 94vw)">
            <Suspense fallback={<div className="grid place-items-center rounded-[10px] border border-[var(--color-line)] bg-[var(--color-rail)] text-[11px] text-[var(--color-ink-3)]" style={{ height: 520 }}>加载 3D 引擎…</div>}>
              <MoleculeViewer atoms={data.atoms} bonds={data.bonds} core={data.core} shell={data.shell} height={520} />
            </Suspense>
            {data.warning && <p className="m-0 mt-2 text-[11.5px] leading-relaxed text-[var(--color-amber)]">{data.warning}</p>}
            <p className="m-0 mt-1 text-[11.5px] text-[var(--color-ink-3)]">拖拽旋转 · 滚轮缩放 · 本图为 RDKit 构象/几何摆放，非 DFT 结合能结论。</p>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

export function LigandResult({ r, inline }: { r: any; inline?: boolean }) {
  const d = r.descriptor || {}; const c = r.compatibility || {};
  return (
    <Card title={d.chinese_name || d.canonical || "配体分析"} right={<SourceChip s="heuristic_screening" />}>
      <div className="mb-3 flex items-end gap-3">
        <div className="text-[30px] font-semibold leading-none text-[var(--color-teal)]">{c.score ?? "—"}<span className="ml-0.5 text-[12px] font-normal text-[var(--color-ink-3)]">/100</span></div>
        <div className="flex-1">
          <Progress value={c.score ?? 0} label="COC 相容性初筛分" />
          <div className="mt-1 text-[11.5px] text-[var(--color-ink-3)]">{c.matrix} 初筛 · {c.grade} 级 · 非实测性能</div>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]">
        <Row k="头基" v={d.headgroup ?? "—"} /><Row k="结合类型" v={d.binding_class ?? "—"} />
        <Row k="链长" v={d.chain_carbons != null ? `C${d.chain_carbons}` : "—"} /><Row k="描述符来源" v={d.descriptor_source ?? "—"} />
        {d.rdkit_mol_logp != null && <Row k="MolLogP" v={String(d.rdkit_mol_logp)} />}
        {d.rdkit_tpsa != null && <Row k="TPSA" v={String(d.rdkit_tpsa)} />}
        {d.rdkit_mw != null && <Row k="MW" v={String(d.rdkit_mw)} />}
      </dl>
      {(c.rationale || []).length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-[var(--color-line)] pt-2 text-[11.5px] text-[var(--color-ink-2)]">
          {(c.rationale || []).map((x: string, i: number) => <li key={i} className="flex gap-1.5"><span className="text-[var(--color-ink-3)]">·</span>{x}</li>)}
        </ul>
      )}
      {(r.evidence?.results || []).slice(0, 3).map((e: any, i: number) => (
        <div key={i} className="mt-1.5 flex items-start gap-2 text-[11px]">
          <SourceChip s="literature_evidence" />
          <span className="min-w-0 truncate text-[var(--color-ink-2)]" title={e.title}>{e.title}</span>
        </div>
      ))}
      {(r.evidence?.results || []).slice(0, 3).map((e: any, i: number) => e.doi && (
        <a key={`d${i}`} href={`https://doi.org/${e.doi}`} target="_blank" rel="noreferrer"
          className="mono block truncate text-[11.5px] text-[var(--color-teal)] hover:underline">{e.doi}</a>
      ))}
      <Ligand3D smiles={d.smiles} headgroup={d.headgroup} autoLoad={!inline} />
    </Card>
  );
}

export function RankingResult({ r }: { r: any }) {
  const rows = r.ranking || [];
  return (
    <>
    <Card title={`${r.matrix || "COC"} 相容性初筛排序`} right={<SourceChip s="heuristic_screening" />}>
      <div className="space-y-1.5">
        {rows.map((x: any, i: number) => (
          <div key={i} className="flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-[12px]">
            <span className="w-4 text-center text-[10px] font-semibold text-[var(--color-ink-3)]">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate font-medium">{x.candidate}</span>
            <Progress value={x.score ?? 0} className="w-16 shrink-0" label="相容性初筛分" />
            <span className="w-8 text-right text-[11px] font-semibold text-[var(--color-teal)]">{x.score ?? "—"}</span>
            <span className="w-4 text-center text-[10px] text-[var(--color-ink-3)]">{x.grade}</span>
          </div>
        ))}
      </div>
      {r.disclaimer && <p className="m-0 mt-2 text-[11.5px] leading-relaxed text-[var(--color-ink-3)]">{r.disclaimer}</p>}
    </Card>
    {rows.length >= 2 && (
      <LigandCompareCard title="两两对比（初筛口径）"
        items={rows.map((x: any) => ({ name: String(x.candidate), score: x.score ?? null, grade: x.grade ?? null }))} />
    )}
    </>
  );
}

export function InverseResult({ r }: { r: any }) {
  return (
    <Card title={`逆向设计 · 目标 ${r.target_nm} nm`} right={<SourceChip s="model_prediction" />}>
      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead><tr className="text-left text-[10px] uppercase tracking-wide text-[var(--color-ink-3)]">
            <th className="py-1 pr-2">Cd/Se mM</th><th className="py-1 pr-2">OA/Cd</th><th className="py-1 pr-2">温度</th><th className="py-1 pr-2">时间</th><th className="py-1 text-right">预测峰位</th><th className="py-1 text-right">偏差</th>
          </tr></thead>
          <tbody>
            {(r.candidates || []).map((c: any, i: number) => (
              <tr key={i} className="border-t border-[var(--color-line)]">
                <td className="py-1.5 pr-2 mono">{c.cd_mm}/{c.se_mm}</td><td className="py-1.5 pr-2 mono">{c.oa_cd_ratio}</td>
                <td className="py-1.5 pr-2 mono">{c.t_reactor_c}°C</td><td className="py-1.5 pr-2 mono">{c.t_s}s</td>
                <td className="py-1.5 text-right mono font-medium text-[var(--color-teal)]">{c.predicted_peak_nm} nm</td>
                <td className="py-1.5 text-right mono">{c.deviation_nm > 0 ? "+" : ""}{c.deviation_nm}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {r.note && <p className="m-0 mt-2 text-[11.5px] leading-relaxed text-[var(--color-ink-3)]">{r.note}</p>}
    </Card>
  );
}

export function PredictResult({ r }: { r: any }) {
  const p = r.predictions || {};
  return (
    <Card title="配方预测（CdSe 热注入 / CdSe_ML 工况）" right={<SourceChip s="model_prediction" />}>
      <div className="grid grid-cols-2 gap-2">
        {(["Peak_nm", "FWHM_nm"] as const).map((k) => (
          <div key={k} className="rounded-lg bg-white p-2.5">
            <div className="text-[10px] uppercase tracking-wide text-[var(--color-ink-3)]">{k === "Peak_nm" ? "峰位" : "半高宽"}</div>
            <div className="mt-0.5 text-[20px] font-semibold text-[var(--color-teal)]">{p[k]?.mean ?? "—"}<span className="text-[11px] font-normal text-[var(--color-ink-3)]"> ± {p[k]?.std} nm</span></div>
            <div className="mono mt-0.5 text-[10px] text-[var(--color-ink-3)]">95% 近似 {JSON.stringify(p[k]?.interval_approx_95)}</div>
          </div>
        ))}
      </div>
      {(r.warnings || []).map((w: string, i: number) => (
        <div key={i} className="mt-2 flex gap-1.5 text-[11.5px] leading-relaxed text-[var(--color-amber)]"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{w}</div>
      ))}
    </Card>
  );
}

export function MaterialResult({ r }: { r: any }) {
  return (
    <Card title={r.name || "材料速查"} right={<SourceChip s="domain_reference" />}>
      <div className="mb-2 text-[12px] font-medium">{r.formula}</div>
      <dl className="space-y-1.5 text-[11.5px]">
        <Row k="发光范围" v={r.emission_range_nm || "—"} />
        <div><dt className="mb-0.5 text-[var(--color-ink-3)]">常用配体</dt><dd className="flex flex-wrap gap-1">{(r.ligands || []).map((l: string, i: number) => <span key={i} className="rounded border border-[var(--color-line)] bg-white px-1.5 py-0.5 text-[11px]">{l}</span>)}</dd></div>
        <div><dt className="mb-0.5 text-[var(--color-ink-3)]">注意点</dt><dd><ul className="m-0 list-none space-y-1 p-0 text-[11.5px] text-[var(--color-ink-2)]">{(r.notes || []).map((n: string, i: number) => <li key={i} className="flex gap-1.5"><span className="text-[var(--color-ink-3)]">·</span>{n}</li>)}</ul></dd></div>
      </dl>
    </Card>
  );
}

export function SpectraResult({ r }: { r: any }) {
  const f = r.fit || {};
  return (
    <Card title={`光谱拟合 · ${r.file_name || ""}`} right={<SourceChip s="computed_from_spectrum" />}>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="峰位" value={`${f.peak_nm ?? "—"} nm`} />
        <Stat label="FWHM" value={`${f.fwhm_nm ?? "—"} nm`} />
        <Stat label="RMSE" value={String(f.rmse ?? "—")} />
        <Stat label="点数" value={String(r.points ?? "—")} />
      </div>
      <div className="mono mt-2 truncate text-[10px] text-[var(--color-ink-3)]" title={f.method}>{f.method}</div>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white p-2">
      <div className="text-[11px] uppercase tracking-wide text-[var(--color-ink-3)]">{label}</div>
      <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-[var(--color-ink)]">{value}</div>
    </div>
  );
}

const MODEL_TYPE_LABEL: Record<string, string> = { rf: "RF 随机森林", gp: "GP 高斯过程" };
export function modelTypeLabel(t?: string): string {
  return t ? (MODEL_TYPE_LABEL[t] || t) : "—";
}

function WarningLines({ warnings }: { warnings?: string[] }) {
  if (!warnings?.length) return null;
  return (
    <div className="mt-2 space-y-1">
      {warnings.slice(0, 3).map((w: string, i: number) => (
        <div key={i} className="flex items-start gap-1.5 rounded-[8px] border border-[var(--color-line)] bg-white px-2 py-1.5 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">
          <AlertTriangle size={12} className="mt-[1px] shrink-0 text-[var(--color-amber)]" />
          <span>{w}</span>
        </div>
      ))}
    </div>
  );
}

export function ModelResult({ r }: { r: any }) {
  const isAuto = !!r.best_model_id;
  const met = r.metrics?.cv || r.metrics?.holdout || {};
  return (
    <Card title={isAuto ? `自动建模 · ${r.target}` : `模型训练 · ${r.target}`} right={<SourceChip s="model_prediction" />}>
      <div className="mono text-[11.5px] text-[var(--color-ink-3)]">{isAuto ? r.best_model_id : r.model_id} · {modelTypeLabel(isAuto ? r.best_model_type : r.model_type)}</div>
      {isAuto ? (
        <div className="mt-2 space-y-1">
          {(r.results || []).map((x: any) => {
            const m = x.metrics?.cv || x.metrics?.holdout || {};
            const best = x.model_type === r.best_model_type;
            return (
              <div key={x.model_type} className="flex items-center justify-between gap-2 rounded-md bg-white px-2 py-1.5 text-[11.5px]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--color-ink)]">
                  {modelTypeLabel(x.model_type)}
                  {best && <Badge variant="accent">最佳</Badge>}
                </span>
                <span className="tabular-nums text-[var(--color-ink-3)]">
                  {x.error ? `失败：${x.error}` : `R² ${m.r2 ?? "—"} · RMSE ${m.rmse ?? "—"} · n=${x.n_rows_used}`}
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          <Stat label="CV R²" value={String(met.r2 ?? "—")} />
          <Stat label="RMSE" value={String(met.rmse ?? "—")} />
          <Stat label="MAE" value={String(met.mae ?? "—")} />
        </div>
      )}
      {(r.feature_importance || []).length > 0 && (
        <div className="mt-2.5">
          <div className="mb-1.5 text-[11.5px] font-medium text-[var(--color-ink-2)]">特征重要性</div>
          <dl className="m-0 space-y-1">
            {r.feature_importance.slice(0, 4).map((x: any) => {
              const pct = Math.round((x.importance || 0) * 100);
              return (
                <div key={x.feature} className="flex items-center gap-2 text-[11.5px]">
                  <dt className="w-24 shrink-0 truncate text-[var(--color-ink-3)]" title={x.feature}>{x.feature}</dt>
                  <dd className="m-0 min-w-0 flex-1">
                    <span className="block h-[3px] overflow-hidden rounded-full bg-[var(--color-line)]">
                      <span className="block h-full rounded-full bg-[var(--color-ink-2)]" style={{ width: `${Math.min(100, pct)}%` }} />
                    </span>
                  </dd>
                  <span className="w-10 shrink-0 text-right font-medium tabular-nums text-[var(--color-ink-2)]">{pct}%</span>
                </div>
              );
            })}
          </dl>
        </div>
      )}
      <WarningLines warnings={r.warnings} />
    </Card>
  );
}

export function ModelPredictResult({ r }: { r: any }) {
  if (r.candidates) {
    return (
      <Card title="下一批实验建议" right={<SourceChip s="model_prediction" />}>
        <div className="space-y-1">
          {(r.candidates || []).map((c: any, i: number) => (
            <div key={i} className="rounded-md bg-white px-2 py-1.5 text-[11.5px]">
              <div className="flex justify-between">
                <span className="font-medium">{i + 1}. {c.predicted_mean} ± {c.predicted_std}</span>
                <span className="text-[var(--color-ink-3)]">acq {c.acquisition}</span>
              </div>
              <div className="mono mt-0.5 truncate text-[10px] text-[var(--color-ink-3)]">
                {Object.entries(c.inputs).map(([k, v]) => `${k}=${v}`).join(" · ")}
              </div>
            </div>
          ))}
        </div>
      </Card>
    );
  }
  const p = r.prediction || {};
  return (
    <Card title={`模型预测 · ${r.target}`} right={<SourceChip s="model_prediction" />}>
      <div className="text-[24px] font-semibold tabular-nums text-[var(--color-ink)]">
        {p.mean ?? "—"}<span className="ml-1 text-[12px] font-normal text-[var(--color-ink-3)]">± {p.std}</span>
      </div>
      <div className="mt-1 text-[11.5px] text-[var(--color-ink-3)]">95% 近似区间 {p.interval_approx_95?.join(" ~ ")} · n={r.n_train}</div>
      <WarningLines warnings={r.warnings} />
    </Card>
  );
}

export function BrusResult({ r }: { r: any }) {
  const p = r.parameters || {};
  return (
    <Card title="Brus 方程粒径估计" right={<SourceChip s="computed_from_spectrum" />}>
      <div className="text-[24px] font-semibold tabular-nums text-[var(--color-ink)]">{r.diameter_nm ?? "—"}<span className="ml-1 text-[12px] font-normal text-[var(--color-ink-3)]">nm</span></div>
      <dl className="mt-2 space-y-1 text-[11px]">
        <Row k="输入 1S 峰" v={`${r.input_peak_nm} nm`} />
        <Row k="me / mh / ε" v={`${p.me} / ${p.mh} / ${p.eps}`} />
        <Row k="体相带隙" v={`${p.bulk_gap_ev} eV`} />
      </dl>
      {r.note && <p className="m-0 mt-2 text-[11.5px] leading-relaxed text-[var(--color-ink-3)]">{r.note}</p>}
    </Card>
  );
}

export function EvalResult({ r }: { r: any }) {
  const t = r.targets || {};
  return (
    <Card title="配方模型评测" right={<SourceChip s="evaluation_metric" />}>
      <div className="mb-2 text-[11.5px] text-[var(--color-ink-3)]">{r.dataset}</div>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Peak MAE" value={`${t.Peak_nm?.mae ?? "—"} nm`} />
        <Stat label="FWHM MAE" value={`${t.FWHM_nm?.mae ?? "—"} nm`} />
      </div>
    </Card>
  );
}

export function ExtractResult({ r }: { r: any }) {
  const e = r.extracted || {};
  return (
    <Card title={`文献抽取 · ${r.file || ""}`} right={<SourceChip s="literature_extraction" />}>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]">
        {Object.entries(e).filter(([k]) => k !== "evidence").map(([k, v]) => (
          <Row key={k} k={k} v={Array.isArray(v) ? (v.length ? v.join(",") : "—") : v == null ? "—" : String(v)} />
        ))}
      </dl>
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11.5px] text-[var(--color-ink-3)]">置信度 {r.confidence} · {r.status}</span>
        <span className="rounded-[6px] border border-[var(--color-line-strong)] bg-white px-1.5 py-0.5 text-[11px] text-[var(--color-ink-2)]">待人工确认</span>
      </div>
      {(r.evidence || []).slice(0, 3).map((x: any, i: number) => (
        <div key={i} className="mt-1.5 rounded bg-white px-2 py-1.5 text-[11.5px] text-[var(--color-ink-2)]">
          <span className="mono text-[var(--color-ink-3)]">p.{x.page} · {x.field}</span> — {String(x.text || "").slice(0, 140)}
        </div>
      ))}
    </Card>
  );
}

/** 工具产物卡：图（plot_data/digitize/mechanism）与建模结果直接显示在对话里，不必去右栏翻。 */
export function PlotToolCard({ t, onOpenPanel }: { t: ToolRun; onOpenPanel?: (p: PanelId) => void }) {
  const r = t.result || {};
  const files = r.files || {};
  const src = plotAssetUrl(files.png || files.overlay || files.svg);
  if (!src) return null;
  const isAnalysis = t.name === "digitize_trace" || t.name === "mechanism_diagram";
  const title = t.name === "plot_data"
    ? ({ spectra_overlay: "光谱叠加", film_compare: "膜对比", screen24: "24 样筛选", brus_curve: "Brus 曲线" } as Record<string, string>)[r.kind] || "生成的图"
    : t.name === "digitize_trace" ? "读图叠图校样" : t.name === "mechanism_diagram" ? "机理证据图" : "生成的图";
  const downloads = plotDownloads(files);
  return (
    <div className="overflow-hidden rounded-[12px] border border-[var(--color-line)] bg-white">
      <div className="flex items-center gap-2 border-b border-[var(--color-line)] px-3.5 py-2">
        <span className="text-[11.5px] font-semibold text-[var(--color-ink-2)]">{title}</span>
        <SourceChip s={r.source_type || "plot_artifact"} />
        <span className="ml-auto flex items-center gap-1.5">
          {downloads.map((d) => (
            <Button key={d.label} asChild variant="secondary" size="xs" title={`下载 ${d.label}`}>
              <a href={d.href} download>
                <Download size={10} />{d.label}
              </a>
            </Button>
          ))}
          {onOpenPanel && (
            <Button variant="ghost" size="xs" onClick={() => onOpenPanel(isAnalysis ? "analysis" : "plots")}
              className="text-[var(--color-teal)] hover:bg-[var(--color-teal-soft)]">
              在右侧面板打开
            </Button>
          )}
        </span>
      </div>
      <div className="p-3.5">
        <ZoomableImage src={src} alt={r.caption || title} caption={r.caption} downloads={downloads} />
        {(r.warnings || []).slice(0, 2).map((w: string, i: number) => (
          <p key={i} className="m-0 mt-2 text-[11.5px] leading-relaxed text-[var(--color-amber)]">{w}</p>
        ))}
      </div>
    </div>
  );
}

export const HEADGROUP_ZH: Record<string, string> = {
  carboxylate: "羧酸根", carboxyl: "羧酸头基", amine: "胺", thiol: "硫醇",
  phosphine_oxide: "磷氧", phosphonic: "膦酸", phosphine: "膦", unknown: "未知头基",
};

/** 两两/多路配体对比卡：逐维度对照表 + 差值摘要。红线：初筛分≠实测、几何覆盖≠钝化度，不给钝化总分。 */
export function LigandCompareCard({ items, title = "配体两两对比" }: { items: LigandItem[]; title?: string }) {
  if (items.length < 2) return null;
  const rows = compareRows(items);
  const summary = compareSummary(items);
  return (
    <Card title={title} right={<SourceChip s="heuristic_screening" />}>
      <Table className="text-[11.5px]">
        <TableHeader>
          <TableRow className="border-b border-[var(--color-line)]">
            <TableHead className="text-[var(--color-ink-3)]">维度</TableHead>
            {items.map((it, i) => (
              <TableHead key={i} className="text-[var(--color-ink)]" title={it.name}>{it.name}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.label} className="border-b border-[var(--color-line)]/60 last:border-0">
              <TableCell className="text-[var(--color-ink-3)]">{r.label}</TableCell>
              {r.values.map((v, i) => (
                <TableCell key={i} className={`text-[var(--color-ink-2)] ${r.best === i ? "bg-[var(--color-teal-soft)] font-semibold text-[var(--color-teal)]" : ""}`}>
                  {v ?? "—"}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {summary.length > 0 && (
        <div className="mt-2 space-y-0.5">
          {summary.map((s, i) => <p key={i} className="m-0 text-[11px] leading-relaxed text-[var(--color-ink-2)]">· {s}</p>)}
        </div>
      )}
      <p className="m-0 mt-2 text-[11.5px] leading-relaxed text-[var(--color-amber)]">
        初筛分为启发式代理（非实测）；截面/间距/覆盖率仅几何量，不代表钝化效果或结合能——最终以实验或 DFT 为准。
      </p>
    </Card>
  );
}

const ANCHOR_ZH: Record<string, string> = {
  carboxyl: "羧酸头基", phosphonic: "膦酸头基", phosphine_oxide: "磷氧头基",
  thiol: "硫醇头基", amine: "胺头基", zwitterion: "两性离子头基", phosphine: "膦头基", other: "其他头基",
};
const VERDICT_ZH: Record<string, { label: string; variant: "emerald" | "danger" | "amber" | "neutral" }> = {
  supported: { label: "有支持证据", variant: "emerald" },
  contradicted: { label: "被反证", variant: "danger" },
  inconclusive: { label: "证据不足", variant: "amber" },
  insufficient_data: { label: "样本不足", variant: "neutral" },
};

/** 配体发现结果卡：候选名/分数条/中文原则结论——不再把裸 SMILES 与统计代号摊给用户看。 */
export function DiscoveryResult({ r }: { r: any }) {
  const cands = (r.candidates || []).slice(0, 5);
  const tie = cands.length >= 2 && cands[0]?.score === cands[1]?.score;
  const labelOf = (c: any) => c.name
    ? `${c.name}（${ANCHOR_ZH[c.anchor] || c.anchor || "—"}）`
    : `候选配体（${ANCHOR_ZH[c.anchor] || c.anchor || "—"}${c.heavy_atoms ? `，${c.heavy_atoms} 重原子` : ""}）`;
  return (
    <Card title={`配体发现 · ${r.matrix || "COC"}${r.campaign_id ? ` · ${r.campaign_id}` : ""}`} right={<SourceChip s="heuristic_screening" />}>
      <div className="mb-2.5 text-[11px] leading-relaxed text-[var(--color-ink-3)]">
        评估 {r.n_evaluated ?? cands.length} 个分子 · 拒收 {r.n_rejected ?? 0} · 耗时 {r.elapsed_s ?? "—"}s
        {r.objective?.label ? ` · 目标：${r.objective.label}` : ""}
      </div>
      <div className="space-y-1.5">
        {cands.map((c: any, i: number) => (
          <div key={i} className="flex items-center gap-2.5 rounded-[8px] bg-white px-2.5 py-1.5 text-[12px] ring-1 ring-[var(--color-line)]">
            <span className="w-4 shrink-0 text-center font-semibold text-[var(--color-ink-3)]">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate font-medium text-[var(--color-ink)]" title={c.smiles}>{labelOf(c)}</span>
            <Progress value={c.score ?? 0} className="hidden w-20 shrink-0 min-[420px]:block" label="启发式相容性分数" />
            <span className="w-12 shrink-0 text-right font-semibold tabular-nums text-[var(--color-teal)]">{c.score ?? "—"} 分</span>
          </div>
        ))}
        {tie && (
          <p className="m-0 text-[11px] leading-relaxed text-[var(--color-amber)]">
            前列候选同分（启发式上限附近打满，区分度不足）——不要按名次当优劣，请结合头基与链长再筛，并以实验复验。
          </p>
        )}
      </div>
      {(r.principles || []).length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-[var(--color-line)] pt-2.5">
          <div className="text-[11.5px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">设计原则（统计检验）</div>
          {(r.principles || []).map((p: any, i: number) => {
            const v = VERDICT_ZH[p.verdict] || { label: p.verdict, variant: "neutral" as const };
            return (
              <div key={i} className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                <Badge variant={v.variant}>{v.label}</Badge>
                <span className="font-medium">{p.id}</span>
                <span className="mono min-w-0 flex-1 truncate text-[11.5px] text-[var(--color-ink-2)]" title={p.smarts}>{p.smarts}</span>
                <span className="shrink-0 tabular-nums text-[var(--color-ink-3)]">
                  {p.p_value != null ? `p=${p.p_value}，Δ=${p.delta ?? "—"}` : "样本不足"}（含 {p.n_with ?? 0} / 不含 {p.n_without ?? 0}）
                </span>
              </div>
            );
          })}
        </div>
      )}
      {r.warning && <p className="m-0 mt-2.5 text-[11.5px] leading-relaxed text-[var(--color-amber)]">{r.warning}</p>}
      {r.log && (
        <p className="mono m-0 mt-1 truncate text-[10px] text-[var(--color-ink-3)]" title={r.log}>
          日志：data/discovery_runs/{String(r.log).split(/[\\/]/).pop()}
        </p>
      )}
    </Card>
  );
}

export function InlineArtifacts({ turn, onOpenPanel }: { turn: Turn; onOpenPanel?: (p: PanelId) => void }) {
  const plots = turn.tools.filter((t) => t.ok !== false && (t.result?.files?.png || t.result?.files?.svg || t.result?.files?.overlay));
  const models = turn.tools.filter((t) => t.ok !== false && !t.result?.error
    && (/^model_(train|auto)$/.test(t.name) || /^model_(predict|suggest)$/.test(t.name)));
  const ligands = turn.tools.filter((t) => t.ok !== false && /analyze_ligand|ligand_card/.test(t.name) && t.result?.descriptor?.smiles);
  const discoveries = turn.tools.filter((t) => t.ok !== false && t.name === "ligand_discovery" && t.result?.candidates);
  const rankings = turn.tools.filter((t) => t.ok !== false && t.name === "recommend_ligands" && (t.result?.ranking || []).length >= 2);
  const packings = turn.tools.filter((t) => t.ok !== false && t.name === "ligand_packing_compare" && (t.result?.rows || []).length >= 2);

  // 同一轮里分析了 ≥2 个配体（或叠加几何对比行）→ 自动合成两两对比卡（按 SMILES 合并描述符与几何指标）
  const packRowBySmiles = new Map<string, any>();
  packings.forEach((t) => (t.result.rows || []).forEach((row: any) => { if (row.smiles) packRowBySmiles.set(row.smiles, row); }));
  const ligandItems: LigandItem[] = [];
  const seenSmiles = new Set<string>();
  ligands.forEach((t) => {
    const d = t.result.descriptor || {};
    const c = t.result.compatibility || {};
    const smi = d.smiles;
    if (!smi || seenSmiles.has(smi)) return;
    seenSmiles.add(smi);
    const pk = packRowBySmiles.get(smi);
    ligandItems.push({
      name: d.chinese_name || d.canonical || t.result?.descriptor?.canonical || "配体",
      headgroup: HEADGROUP_ZH[d.headgroup] || d.headgroup || pk?.headgroup || null,
      binding: d.binding_class || pk?.binding_class || null,
      chain: d.chain_carbons ?? null,
      score: c.score ?? pk?.matrix_score ?? null,
      grade: c.grade ?? pk?.matrix_grade ?? null,
      area: pk?.area_A2 ?? null, gap: pk?.min_interligand_gap_A ?? null,
      coverage: pk?.coverage_fraction ?? null, crowded: pk?.crowded ?? null,
      logp: d.rdkit_mol_logp ?? null, tpsa: d.rdkit_tpsa ?? null,
    });
  });
  // 只有几何对比、没有逐个配体分析时，直接用对比行做卡
  const packingItems: LigandItem[] = packings.flatMap((t) => (t.result.rows || []).map((row: any) => ({
    name: row.name || `${HEADGROUP_ZH[row.headgroup] || row.headgroup || "配体"}配体`,
    headgroup: HEADGROUP_ZH[row.headgroup] || row.headgroup || null,
    binding: row.binding_class || null,
    score: row.matrix_score ?? null, grade: row.matrix_grade ?? null,
    area: row.area_A2 ?? null, gap: row.min_interligand_gap_A ?? null,
    coverage: row.coverage_fraction ?? null, crowded: row.crowded ?? null,
  })));

  if (!plots.length && !models.length && !ligands.length && !discoveries.length && !rankings.length && !packings.length) return null;
  return (
    <div className="space-y-2.5">
      {plots.map((t) => <PlotToolCard key={`p-${t.id}`} t={t} onOpenPanel={onOpenPanel} />)}
      {discoveries.map((t) => <DiscoveryResult key={`d-${t.id}`} r={t.result || {}} />)}
      {rankings.map((t) => <RankingResult key={`r-${t.id}`} r={t.result || {}} />)}
      {ligands.map((t) => <LigandResult key={`l-${t.id}`} r={t.result || {}} inline />)}
      {ligandItems.length >= 2 && <LigandCompareCard items={ligandItems} />}
      {ligandItems.length < 2 && packingItems.length >= 2 && (
        <LigandCompareCard title="几何两两对比" items={packingItems} />
      )}
      {models.map((t) => (
        <div key={`m-${t.id}`}>
          {/^model_(train|auto)$/.test(t.name)
            ? <ModelResult r={t.result || {}} />
            : <ModelPredictResult r={t.result || {}} />}
        </div>
      ))}
    </div>
  );
}
