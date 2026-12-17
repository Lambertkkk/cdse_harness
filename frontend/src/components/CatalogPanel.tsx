import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { BookOpen, Database, FileUp, RefreshCw, Search, Upload } from "lucide-react";

type Overview = {
  n_papers: number; n_batches: number; n_film_pairs: number;
  n_films_with_optics_and_dimension: number; n_films: number; n_observations: number;
  missing?: Record<string, string | null>;
};
type Film = {
  sample_id: string; group_name?: string; block?: string; parent_id?: string;
  q0?: number | null; q1?: number | null; nm?: number | null; width?: number | null;
  md?: number | null; td?: number | null; kind?: string; locator?: string;
};
type Paper = {
  paper_key: string; doi?: string; title?: string; year?: number; venue?: string;
  state?: string; path?: string;
};

function fmt(v: number | null | undefined, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return Number(v).toFixed(digits);
}

function retention(f: Film) {
  if (f.q0 == null || f.q1 == null || f.q0 <= 0) return null;
  return (100 * f.q1) / f.q0;
}

/* 样品谱系 + 文献库：四个数字、薄膜表、题录清点 */
export function CatalogPanel({ showToast }: { showToast: (m: string) => void }) {
  const [ov, setOv] = useState<Overview | null>(null);
  const [films, setFilms] = useState<Film[]>([]);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [cov, setCov] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<"films" | "papers">("films");
  const [q, setQ] = useState("");
  const [importDir, setImportDir] = useState("");

  const load = () => {
    const fail = (what: string) => (e: any) => showToast(`${what}失败：${String(e?.message || e)}`);
    api.catalogOverview().then((r) => setOv(r as Overview)).catch(fail("样品概览读取"));
    api.catalogFilms().then((r) => setFilms(r.films || [])).catch(fail("薄膜记录读取"));
    api.litlibPapers().then((r) => setPapers(r.papers || [])).catch(fail("文献题录读取"));
    api.litlibCoverage().then(setCov).catch(fail("文献覆盖率读取"));
  };
  useEffect(() => { load(); }, []);

  const run = async (key: string, fn: () => Promise<any>, okMsg: string) => {
    setBusy(key);
    try { await fn(); showToast(okMsg); load(); }
    catch (e: any) { showToast(String(e?.message || e)); }
    finally { setBusy(null); }
  };

  const shownPapers = q.trim()
    ? papers.filter((p) => (p.title || "").toLowerCase().includes(q.toLowerCase())
        || (p.doi || "").toLowerCase().includes(q.toLowerCase()))
    : papers;
  const shownFilms = q.trim()
    ? films.filter((f) => (f.sample_id || "").toLowerCase().includes(q.toLowerCase())
        || (f.group_name || "").toLowerCase().includes(q.toLowerCase()))
    : films;

  const number = (label: string, value: number | undefined, missing: boolean) => (
    <div className="rounded-[10px] border border-[var(--color-line)] px-3 py-2.5">
      <div className="text-[10.5px] text-[var(--color-ink-3)]">{label}</div>
      <div className="mt-0.5 text-[19px] font-semibold tabular-nums text-[var(--color-ink)]">{value ?? "—"}</div>
      {missing && <div className="mt-0.5 text-[10px] text-[var(--color-amber)]">待补</div>}
    </div>
  );

  return (
    <div className="space-y-3">
      <section className="rounded-[var(--radius-card)] border border-[var(--color-line)]">
        <div className="flex items-center justify-between border-b border-[var(--color-line)] px-3.5 py-2.5">
          <h3 className="m-0 text-[12px] font-semibold text-[var(--color-ink-2)]">清点</h3>
          <div className="flex items-center gap-1">
            <input value={importDir} onChange={(e) => setImportDir(e.target.value)}
              placeholder="真实数据目录（含 samples.csv/design24.csv）"
              aria-label="真实实验数据目录"
              className="w-[210px] rounded-[7px] border border-[var(--color-line-strong)] bg-white px-2 py-1 text-[11px] outline-none placeholder:text-[var(--color-ink-3)] focus:border-[var(--color-teal)]" />
            <button onClick={() => {
              if (!importDir.trim()) { showToast("请先填写真实实验数据目录路径（不再默认导入教学示例）"); return; }
              void run("import", () => api.catalogImport(importDir.trim()), "真实数据已导入");
            }}
              disabled={!!busy}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--color-line-strong)] px-2 py-1 text-[11px] text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] disabled:opacity-40">
              {busy === "import" ? <RefreshCw size={11} className="animate-spin" /> : <Upload size={11} />}
              导入数据目录
            </button>
            <button onClick={load} className="rounded-[7px] px-1.5 py-1 text-[11px] text-[var(--color-ink-3)] hover:text-[var(--color-ink)]" aria-label="刷新">
              <RefreshCw size={12} />
            </button>
          </div>
        </div>
        <div className="space-y-3 p-3.5">
          <div className="grid grid-cols-2 gap-2">
            {number("独立论文", ov?.n_papers, !!ov?.missing?.papers)}
            {number("独立批次", ov?.n_batches, !!ov?.missing?.batches)}
            {number("同批成膜配对", ov?.n_film_pairs, !!ov?.missing?.film_pairs)}
            {number("光学+尺寸薄膜", ov?.n_films_with_optics_and_dimension, !!ov?.missing?.both)}
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <button onClick={() => run("scan", () => api.litlibScan(), "本地 PDF 已清点")} disabled={!!busy}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--color-line-strong)] px-2 py-1 text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] disabled:opacity-40">
              {busy === "scan" ? <RefreshCw size={11} className="animate-spin" /> : <Search size={11} />}
              清点 PDF
            </button>
            <button onClick={() => run("pdf", () => api.litlibImport(false), "PDF 题录已入库")} disabled={!!busy}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--color-line-strong)] px-2 py-1 text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] disabled:opacity-40">
              {busy === "pdf" ? <RefreshCw size={11} className="animate-spin" /> : <FileUp size={11} />}
              题录入库
            </button>
            <button onClick={() => run("kb", () => api.litlibImport(true), "PDF 已入知识库")} disabled={!!busy}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--color-line-strong)] px-2 py-1 text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] disabled:opacity-40">
              {busy === "kb" ? <RefreshCw size={11} className="animate-spin" /> : <BookOpen size={11} />}
              入知识库
            </button>
            <button onClick={() => run("oa", () => api.litlibImportOa(), "OA 文献库已导入")} disabled={!!busy}
              className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--color-line-strong)] px-2 py-1 text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] disabled:opacity-40">
              {busy === "oa" ? <RefreshCw size={11} className="animate-spin" /> : <FileUp size={11} />}
              OA 库
            </button>
          </div>
          {cov && (
            <div className="text-[11px] text-[var(--color-ink-3)]">
              题录 {cov.n} 条 · 有 DOI {cov.n_with_doi} · 缺 DOI {cov.n_without_doi}
            </div>
          )}
        </div>
      </section>

      <section className="rounded-[var(--radius-card)] border border-[var(--color-line)]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--color-line)] px-3.5 py-2.5">
          <div className="flex items-center gap-1">
            <button onClick={() => setTab("films")}
              className={`rounded-[7px] px-2 py-1 text-[12px] transition-colors ${tab === "films" ? "bg-[var(--color-teal-soft)] font-medium text-[var(--color-teal)]" : "text-[var(--color-ink-3)] hover:text-[var(--color-ink)]"}`}>
              薄膜 {films.length || ""}
            </button>
            <button onClick={() => setTab("papers")}
              className={`rounded-[7px] px-2 py-1 text-[12px] transition-colors ${tab === "papers" ? "bg-[var(--color-teal-soft)] font-medium text-[var(--color-teal)]" : "text-[var(--color-ink-3)] hover:text-[var(--color-ink)]"}`}>
              论文 {papers.length || ""}
            </button>
          </div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="过滤"
            className="w-28 rounded-[7px] border border-[var(--color-line-strong)] px-2 py-1 text-[11px] outline-none placeholder:text-[var(--color-ink-3)] focus:border-[var(--color-teal)]" />
        </div>
        {tab === "films" ? (
          shownFilms.length === 0 ? (
            <div className="py-8 text-center text-[11.5px] text-[var(--color-ink-3)]">还没有薄膜记录</div>
          ) : (
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full border-collapse text-[11px]">
                <thead className="sticky top-0 bg-[var(--color-rail)] text-[var(--color-ink-3)]">
                  <tr>
                    {["样品", "保持率", "D", "峰位", "FWHM", "薄膜QY"].map((h) => (
                      <th key={h} className="whitespace-nowrap border-b border-[var(--color-line)] px-2 py-1.5 text-left font-normal">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shownFilms.map((f) => {
                    const r = retention(f);
                    const d = maxAbs(f.md, f.td);
                    return (
                      <tr key={f.sample_id} className="border-b border-[var(--color-line)] last:border-0">
                        <td className="whitespace-nowrap px-2 py-1.5 font-medium text-[var(--color-ink)]">{f.sample_id}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-[var(--color-ink-2)]">{r == null ? "—" : `${r.toFixed(2)}%`}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-[var(--color-ink-2)]">{fmt(d, 3)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-[var(--color-ink-2)]">{fmt(f.nm, 0)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-[var(--color-ink-2)]">{fmt(f.width, 0)}</td>
                        <td className="whitespace-nowrap px-2 py-1.5 tabular-nums text-[var(--color-ink-2)]">{fmt(f.q1, 1)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : shownPapers.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 py-8 text-[var(--color-ink-3)]">
            <Database size={18} />
            <span className="text-[11.5px]">还没有题录，先点上方「题录入库」</span>
          </div>
        ) : (
          <ul className="m-0 max-h-[420px] list-none overflow-y-auto p-2">
            {shownPapers.map((p) => (
              <li key={p.paper_key} className="rounded-[8px] px-2.5 py-2 hover:bg-[var(--color-rail)]">
                <div className="text-[12px] leading-snug text-[var(--color-ink)]">{p.title || "（缺题名）"}</div>
                <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-[var(--color-ink-3)]">
                  <span>{p.year ?? "—"}</span>
                  {p.doi && <span className="mono truncate">{p.doi}</span>}
                  {p.state && p.state !== "candidate" && <span className="text-[var(--color-amber)]">{p.state}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function maxAbs(a?: number | null, b?: number | null) {
  const x = Math.abs(a ?? 0), y = Math.abs(b ?? 0);
  return Math.max(x, y);
}
