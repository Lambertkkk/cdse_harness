import { useMemo, useState } from "react";
import { AlertTriangle, BookOpen, Box, FlaskConical, Search } from "lucide-react";
import { api } from "../lib/api";
import {
  ALL_ELEMENTS, CATEGORY_CLS, CATEGORY_LABEL, CURATED, categoryOf, findElement, isCurated,
  type ElCategory,
} from "../lib/elements";
import { cn } from "../lib/cn";

const POS = new Map(ALL_ELEMENTS.map((e) => [`${e.row}:${e.col}`, e.sym]));
const ZH_NAME: Record<string, string> = Object.fromEntries(
  Object.values(CURATED).map((i) => [i.sym, i.zh]));

/**
 * 元素周期表（量子点专家视角）：
 * 点元素 → 看它在 QD 体系的角色/参数/安全注意事项，并可直接查本地论文、开材料卡、跳结构页看配体 3D。
 */
export function ElementsPanel({ showToast, onOpenLigand }: {
  showToast: (m: string) => void;
  onOpenLigand: (ligand: string) => void;
}) {
  const [sel, setSel] = useState("Cd");
  const [filter, setFilter] = useState<ElCategory | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<any[] | null>(null);
  const [hitsBusy, setHitsBusy] = useState(false);
  const [mat, setMat] = useState<any>(null);
  const [matBusy, setMatBusy] = useState(false);

  const info = CURATED[sel];
  const curatedCount = useMemo(() => Object.keys(CURATED).length, []);

  const select = (sym: string) => {
    setSel(sym);
    setHits(null);
    setMat(null);
  };

  const jump = () => {
    const sym = findElement(query);
    if (sym) select(sym);
    else showToast(`没找到元素：${query}（试试符号 Cd、中文名或“硒”这类关键词）`);
  };

  const searchPapers = async () => {
    if (!info) return;
    setHitsBusy(true);
    try {
      const r = await api.kbSearch(info.search || `${info.sym} quantum dot`, 8);
      setHits(r.results || []);
      if (!(r.results || []).length) showToast("本地库没有命中，换个关键词或到知识库页全文检索");
    } catch (e: any) { showToast(String(e?.message || e)); } finally { setHitsBusy(false); }
  };

  const loadMaterial = async () => {
    if (!info?.material) return;
    setMatBusy(true);
    try { setMat(await api.tool("material_info", { name: info.material })); }
    catch (e: any) { showToast(String(e?.message || e)); } finally { setMatBusy(false); }
  };

  const cell = (sym: string | undefined, row: number, col: number) => {
    if (!sym) return <div key={`${row}-${col}`} />;
    const curated = isCurated(sym);
    const cat = categoryOf(sym);
    const dim = filter !== null && cat !== filter;
    return (
      <button key={sym} onClick={() => select(sym)}
        title={`${sym} ${ZH_NAME[sym] || ""}${curated ? " · QD 相关" : " · 非主线元素"}`}
        aria-label={`${sym} ${ZH_NAME[sym] || ""}`}
        className={cn(
          "relative aspect-square rounded-[6px] transition-all",
          curated ? CATEGORY_CLS[cat] : "bg-[#fafafa] text-slate-500 ring-1 ring-slate-100 hover:bg-slate-100",
          curated && "font-semibold hover:scale-105",
          dim && "opacity-25",
          sel === sym && "z-10 scale-105 ring-2 ring-[var(--color-teal)]",
        )}>
        <span className="absolute left-[3px] top-[1px] leading-none opacity-60" style={{ fontSize: "clamp(6px, 1.7cqw, 9px)" }}>
          {ALL_ELEMENTS.find((e) => e.sym === sym)?.z}
        </span>
        <span className="leading-none" style={{ fontSize: "clamp(9px, 3.4cqw, 15px)" }}>{sym}</span>
      </button>
    );
  };

  const mainRows = [1, 2, 3, 4, 5, 6, 7].map((row) => (
    <div key={row} className="grid gap-1" style={{ gridTemplateColumns: "repeat(18, minmax(0, 1fr))" }}>
      {Array.from({ length: 18 }, (_, i) => cell(POS.get(`${row}:${i + 1}`), row, i + 1))}
    </div>
  ));
  const fRows = [8, 9].map((row) => (
    <div key={row} className="grid gap-1" style={{ gridTemplateColumns: "repeat(18, minmax(0, 1fr))" }}>
      <div className="col-span-2" />
      {Array.from({ length: 15 }, (_, i) => cell(POS.get(`${row}:${i + 3}`), row, i + 3))}
      <div />
    </div>
  ));

  return (
    <div className="space-y-3 [container-type:inline-size]">
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="m-0 text-[13px] font-semibold">元素周期表</h3>
          <span className="shrink-0 text-[10.5px] text-[var(--color-ink-3)]">彩色 {curatedCount} 个 QD 相关元素</span>
        </div>
        <div className="relative">
          <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-3)]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) jump(); }}
            placeholder="搜元素，如 Cd、硒、Zn" aria-label="搜索元素"
            className="ctl-input w-full py-1.5 pl-8 text-[12px]" />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(CATEGORY_LABEL) as ElCategory[]).map((cat) => (
          <button key={cat} onClick={() => setFilter((f) => (f === cat ? null : cat))}
            aria-pressed={filter === cat}
            className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-all",
              CATEGORY_CLS[cat], filter === cat && "ring-2 ring-[var(--color-teal)]",
              filter !== null && filter !== cat && "opacity-40")}>
            {CATEGORY_LABEL[cat]}
          </button>
        ))}
        {filter && (
          <button onClick={() => setFilter(null)} className="rounded-full px-2 py-0.5 text-[10.5px] text-[var(--color-ink-3)] hover:text-[var(--color-ink)]">
            显示全部
          </button>
        )}
      </div>

      <div className="space-y-1 rounded-[10px] border border-[var(--color-line)] bg-white p-2.5">
        {mainRows}
        <div className="h-1.5" />
        {fRows}
      </div>

      {info ? (
        <section className="space-y-3 rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-canvas)] p-4">
          <div className="flex items-center gap-2.5">
            <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-[10px] text-[16px] font-bold", CATEGORY_CLS[categoryOf(sel)])}>
              {info.sym}
            </span>
            <div className="min-w-0">
              <div className="text-[14px] font-semibold leading-tight">
                {info.zh} <span className="text-[var(--color-ink-3)]">· Z={info.z}{info.mass ? ` · ${info.mass} u` : ""}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap gap-1">
                <span className={cn("rounded px-1.5 py-px text-[9.5px] font-medium", CATEGORY_CLS[categoryOf(sel)])}>
                  {CATEGORY_LABEL[categoryOf(sel)]}
                </span>
                {info.safety && (
                  <span className="inline-flex items-center gap-1 rounded bg-[var(--color-danger-soft)] px-1.5 py-px text-[9.5px] font-medium text-[var(--color-danger)]">
                    <AlertTriangle size={9} /> 安全注意
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 divide-x divide-[var(--color-line)] rounded-[10px] border border-[var(--color-line)] bg-white py-2">
            {([
              ["电负性", info.eneg ?? "—"],
              ["氧化态", info.ox || "—"],
              ["离子半径 (VI)", info.radiusPm != null ? `${info.radiusPm} pm` : "—"],
            ] as const).map(([label, value]) => (
              <div key={label} className="px-3 text-center">
                <div className="text-[15px] font-semibold leading-tight tabular-nums text-[var(--color-ink)]">{value}</div>
                <div className="mt-0.5 text-[10px] text-[var(--color-ink-3)]">{label}</div>
              </div>
            ))}
          </div>
          {info.compounds && (
            <p className="m-0 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
              <span className="text-[var(--color-ink-3)]">典型化合物/前驱体：</span>{info.compounds}
            </p>
          )}

          {info.role && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">QD 中的角色</div>
              <p className="m-0 text-[13px] leading-relaxed text-[var(--color-ink-2)]">{info.role}</p>
            </div>
          )}
          {info.note && <p className="m-0 text-[12.5px] leading-relaxed text-[var(--color-ink-2)]">{info.note}</p>}
          {info.bulk && (
            <p className="m-0 rounded-[8px] bg-[var(--color-rail)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">
              体相 {info.bulk.compound}：带隙 {info.bulk.gapEv} eV · 晶格常数 {info.bulk.latticeA} Å（{info.bulk.structure}）— QD 中另有尺寸限域与应变修正。
            </p>
          )}
          {info.safety && (
            <p className="m-0 flex gap-1.5 text-[11px] leading-relaxed text-[var(--color-danger)]">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />{info.safety}
            </p>
          )}

          <div className="flex flex-wrap gap-1.5 pt-0.5">
            <button onClick={searchPapers} disabled={hitsBusy}
              className="inline-flex items-center gap-1 rounded-[8px] bg-[var(--color-ink)] px-2.5 py-1.5 text-[11px] font-medium text-white transition-opacity hover:opacity-85 disabled:opacity-40">
              <BookOpen size={11} /> {hitsBusy ? "检索中…" : "查本地论文"}
            </button>
            {info.material && (
              <button onClick={loadMaterial} disabled={matBusy}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--color-line-strong)] bg-white px-2.5 py-1.5 text-[11px] text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] hover:text-[var(--color-teal)] disabled:opacity-40">
                <FlaskConical size={11} /> {matBusy ? "读取中…" : `${info.material} 材料卡`}
              </button>
            )}
            {info.ligand && (
              <button onClick={() => onOpenLigand(info.ligand!)}
                className="inline-flex items-center gap-1 rounded-[8px] border border-[var(--color-line-strong)] bg-white px-2.5 py-1.5 text-[11px] text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] hover:text-[var(--color-teal)]">
                <Box size={11} /> 在结构页看 {info.ligand} 的 3D
              </button>
            )}
          </div>

          {mat && (
            <div className="rounded-[10px] border border-[var(--color-line)] bg-white p-2.5 text-[11.5px]">
              <div className="mb-1 font-semibold">{mat.name || info.material}<span className="ml-1.5 text-[9.5px] font-normal text-[var(--color-ink-3)]">领域参考，非实测</span></div>
              <dl className="space-y-1">
                <div className="flex justify-between gap-2"><dt className="text-[var(--color-ink-3)]">发光范围</dt><dd className="m-0 font-medium">{mat.emission_range_nm || "—"}</dd></div>
                <div className="flex justify-between gap-2"><dt className="shrink-0 text-[var(--color-ink-3)]">常用配体</dt><dd className="m-0 min-w-0 truncate text-right font-medium" title={(mat.ligands || []).join("、")}>{(mat.ligands || []).join("、") || "—"}</dd></div>
              </dl>
              {(mat.notes || []).slice(0, 2).map((n: string, i: number) => (
                <p key={i} className="m-0 mt-1 text-[11px] leading-relaxed text-[var(--color-ink-2)]">· {n}</p>
              ))}
            </div>
          )}

          {hits && (
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-medium text-[var(--color-ink-3)]">本地论文命中 {hits.length} 条（BM25＋全文合并，带页码优先）</div>
              {hits.map((h, i) => (
                <div key={h.id || i} className="rounded-[8px] border border-[var(--color-line)] bg-white px-2.5 py-2">
                  <div className="truncate text-[11.5px] font-medium" title={h.title}>{h.title}</div>
                  <div className="mt-0.5 text-[10px] text-[var(--color-ink-3)]">
                    {h.source_type}{h.doi ? ` · DOI ${h.doi}` : ""}{h.year ? ` · ${h.year}` : ""}
                  </div>
                  {h.snippet && <p className="m-0 mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--color-ink-2)]">{h.snippet}</p>}
                </div>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-canvas)] p-3.5 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
          <b>{sel}</b>（Z={ALL_ELEMENTS.find((e) => e.sym === sel)?.z}）不在量子点主线元素内。
          它在周期表中的位置可作定位参考；若你的体系确实用到它（合成助剂/掺杂探索），可以在知识库页用符号全文检索本地论文。
        </section>
      )}

      <p className="m-0 text-[10px] leading-relaxed text-[var(--color-ink-3)]">
        电负性为 Pauling 值；离子半径为 Shannon 六配位；体相参数为闪锌矿近似。
      </p>
    </div>
  );
}
