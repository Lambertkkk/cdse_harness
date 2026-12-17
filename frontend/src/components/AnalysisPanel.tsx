import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { ScanLine, Triangle, Network, Atom, ChevronRight } from "lucide-react";
import { ZoomableImage, plotAssetUrl } from "./ImageZoom";

type Section = "digitize" | "gamut" | "mechanism" | "xtb";

const NAV: { id: Section; label: string; icon: typeof ScanLine }[] = [
  { id: "digitize", label: "读图", icon: ScanLine },
  { id: "gamut", label: "色域", icon: Triangle },
  { id: "mechanism", label: "机理图", icon: Network },
  { id: "xtb", label: "xTB", icon: Atom },
];

const inputCls = "w-full rounded-[8px] border border-[var(--color-line-strong)] bg-white px-2.5 py-1.5 text-[12px] outline-none placeholder:text-[var(--color-ink-3)] focus:border-[var(--color-teal)]";
const btnCls = "inline-flex items-center gap-1 rounded-[8px] border border-[var(--color-line-strong)] px-2.5 py-1.5 text-[12px] text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] disabled:opacity-40";

/* 扩展分析：读图数字化 / 色域 / 机理证据图 / xTB */
export function AnalysisPanel({ showToast }: { showToast: (m: string) => void }) {
  const [section, setSection] = useState<Section>("digitize");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<any>(null);

  // 读图
  const [digPath, setDigPath] = useState("");
  const [digCal, setDigCal] = useState("");
  // 色域
  const [selfcheck, setSelfcheck] = useState<any>(null);
  // 机理图（不预填演示值：观察/假设须来自你的真实数据，空值提交会被后端要求补齐）
  const [metric, setMetric] = useState("");
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState("nm");
  const [evidence, setEvidence] = useState("");
  const [hyp, setHyp] = useState("");
  const [counter, setCounter] = useState("");
  // xTB
  const [doctor, setDoctor] = useState<any>(null);
  const [xyz, setXyz] = useState("");
  const [approve, setApprove] = useState(false);

  const run = async (fn: () => Promise<any>, msg: string) => {
    setBusy(true);
    try { setResult(await fn()); showToast(msg); }
    catch (e: any) { showToast(String(e?.message || e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1 border-b border-[var(--color-line)] px-1 pb-2">
        {NAV.map((n) => {
          const Icon = n.icon;
          return (
            <button key={n.id} onClick={() => { setSection(n.id); setResult(null); }}
              className={`inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[12px] transition-colors ${
                section === n.id ? "bg-[var(--color-teal-soft)] font-medium text-[var(--color-teal)]"
                                 : "text-[var(--color-ink-3)] hover:text-[var(--color-ink)]"}`}>
              <Icon size={12} /> {n.label}
            </button>
          );
        })}
      </div>

      {section === "digitize" && (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] p-3.5">
          <div className="space-y-2">
            <input value={digPath} onChange={(e) => setDigPath(e.target.value)}
              placeholder="图片路径（如 examples 或 Downloads 下）" className={inputCls} />
            <input value={digCal} onChange={(e) => setDigCal(e.target.value)}
              placeholder="标定 JSON 路径（可选）" className={inputCls} />
            <button disabled={busy || !digPath.trim()} className={btnCls}
              onClick={() => run(() => api.digitize(digPath.trim(), undefined, digCal.trim() || undefined), "读图完成")}>
              {busy ? "处理中…" : "开始数字化"}
            </button>
          </div>
          {result?.peak_nm != null && (
            <div className="mt-3 space-y-1 border-t border-[var(--color-line)] pt-2.5 text-[12px]">
              <div>峰位 <b>{result.peak_nm} nm</b> · FWHM <b>{result.fwhm_nm} nm</b> · 平台 {result.plateau_nm ?? "—"} nm</div>
              <div className="text-[11px] text-[var(--color-ink-3)]">读图点为估计值（digitized），归一化曲线不给绝对 PLQY</div>
              {result.files?.overlay && (
                <div className="mt-2">
                  <div className="mb-1 text-[10.5px] font-medium text-[var(--color-ink-3)]">叠图校样（点击放大）</div>
                  <ZoomableImage src={plotAssetUrl(result.files.overlay)} alt="读图叠图校样"
                    downloads={result.files.csv ? [{ label: "CSV", href: plotAssetUrl(result.files.csv) }] : []} />
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {section === "gamut" && (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button className={btnCls} disabled={busy}
              onClick={() => run(async () => { const r = await api.gamutSelfcheck(); setSelfcheck(r); return r; }, "自检完成")}>
              运行三道自检
            </button>
            <span className="text-[11px] text-[var(--color-ink-3)]">同三角形 100/100 · 内接半面积 50/50 · 平移 100/&lt;100</span>
          </div>
          {selfcheck && (
            <div className="mt-3 space-y-1 border-t border-[var(--color-line)] pt-2.5">
              {selfcheck.details?.map((d: any) => (
                <div key={d.case} className="flex items-center justify-between text-[12px]">
                  <span>{d.case}</span>
                  <span className={d.pass ? "text-[var(--color-green)]" : "text-[var(--color-danger)]"}>
                    {d.got.join(" / ")} {d.pass ? "✓" : "✗"}
                  </span>
                </div>
              ))}
            </div>
          )}
          {result?.status === "needs_input" && (
            <div className="mt-3 rounded-[8px] bg-[var(--color-rail)] p-2.5 text-[11.5px] text-[var(--color-ink-2)]">
              缺背光与滤色片数据：只评价材料光谱，不做整机色域结论。
            </div>
          )}
          {result?.area_ratio_percent != null && (
            <div className="mt-3 border-t border-[var(--color-line)] pt-2.5 text-[12px]">
              面积比 <b>{result.area_ratio_percent}%</b> · 覆盖率 <b>{result.coverage_percent}%</b>
            </div>
          )}
        </section>
      )}

      {section === "mechanism" && (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] p-3.5">
          <div className="space-y-2">
            <div className="flex gap-2">
              <input value={metric} onChange={(e) => setMetric(e.target.value)} placeholder="指标（如 峰位红移）" className={inputCls} />
              <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="数值（如 +8）" className={inputCls} />
              <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="单位" className={inputCls} />
            </div>
            <input value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="证据号（如 E-001，须对应可核查的观察记录）" className={inputCls} />
            <input value={hyp} onChange={(e) => setHyp(e.target.value)} placeholder="待验证假设（如 再吸收增强）" className={inputCls} />
            <input value={counter} onChange={(e) => setCounter(e.target.value)} placeholder="能推翻它的对照实验" className={inputCls} />
            <button className={btnCls} disabled={busy || !metric.trim() || !value.trim() || !evidence.trim() || !hyp.trim()}
              onClick={() => run(() => api.mechanism(
                { metric, value, unit, evidence_id: evidence, verified: true },
                [{ claim_id: "H1", text: hyp, evidence_ids: [], alternatives: ["团聚/能量迁移", "钝化受损"], counter_experiment: counter, support: "hypothesis" }]), "机理图已生成")}>
              {busy ? "生成中…" : "生成机理图"}
            </button>
          </div>
          {result?.files?.svg && (
            <div className="mt-3 border-t border-[var(--color-line)] pt-2.5">
              <div className="mb-1 text-[10.5px] font-medium text-[var(--color-ink-3)]">机理图（点击放大，SVG 文字可编辑）</div>
              <ZoomableImage src={plotAssetUrl(result.files.svg)} alt="机理证据图"
                downloads={[
                  { label: "SVG", href: plotAssetUrl(result.files.svg) },
                  ...(result.files.csv ? [{ label: "CSV", href: plotAssetUrl(result.files.csv) }] : []),
                ]} />
              <a className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[var(--color-teal)]"
                 href={plotAssetUrl(result.files.svg)} target="_blank" rel="noreferrer">
                在新标签页打开 SVG <ChevronRight size={12} />
              </a>
            </div>
          )}
        </section>
      )}

      {section === "xtb" && (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button className={btnCls} disabled={busy}
              onClick={() => run(async () => { const r = await api.xtbDoctor(); setDoctor(r); return r; }, "检测完成")}>
              检测 xTB
            </button>
            {doctor?.version && <span className="text-[11px] text-[var(--color-ink-2)]">xTB {doctor.version} · {doctor.exe}</span>}
            {doctor && !doctor.found && <span className="text-[11px] text-[var(--color-amber)]">未找到可执行文件</span>}
          </div>
          <textarea value={xyz} onChange={(e) => setXyz(e.target.value)} rows={5}
            placeholder={"粘贴 xyz 坐标：第一行原子数，第二行注释，其后每行 元素 x y z（如从结构页 DFT 导出复制）"}
            className={`mt-3 ${inputCls} mono text-[11px]`} />
          <div className="mt-2 flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-[11.5px] text-[var(--color-ink-2)]">
              <input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} />
              已获人工批准
            </label>
            <button className={btnCls} disabled={busy || !xyz.trim()}
              onClick={() => run(() => api.xtbRun(xyz, "sp", "gfn2", approve), "计算提交")}>
              {busy ? "计算中…" : "单点计算"}
            </button>
          </div>
          {result && (
            <div className="mt-3 border-t border-[var(--color-line)] pt-2.5 text-[12px]">
              {result.status === "needs_approval"
                ? "需先勾选人工批准（外部计算）"
                : result.total_energy_hartree != null
                  ? <>总能量 <b>{result.total_energy_hartree} Eh</b> · {result.engine}</>
                  : String(result.error || result.reason || "计算完成")}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
