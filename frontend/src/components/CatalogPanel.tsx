import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/Table";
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
      <div className="text-[11.5px] text-[var(--color-ink-3)]">{label}</div>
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
            <Input value={importDir} onChange={(e) => setImportDir(e.target.value)}
              placeholder="真实数据目录（含 samples.csv/design24.csv）"
              aria-label="真实实验数据目录" className="w-[210px] py-1 text-[11px]" />
            <Button variant="secondary" size="sm" onClick={async () => {
              if (!importDir.trim()) { showToast("请先填写真实实验数据目录路径（不再默认导入教学示例）"); return; }
              setBusy("import");
              try {
                const r = await api.catalogImport(importDir.trim());
                const imp = r.imported || {};
                const total = (imp.samples || 0) + (imp.films || 0) + (imp.observations || 0);
                showToast(total === 0
                  ? "未导入任何行：请确认目录下有 samples.csv / design24.csv 且列名与模板一致（examples/qd_lab 仅作列名参照）"
                  : `已导入：样品 ${imp.samples || 0} · 薄膜 ${imp.films || 0} · 观测 ${imp.observations || 0}`);
                load();
              } catch (e: any) { showToast(String(e?.message || e)); } finally { setBusy(null); }
            }} disabled={!!busy}>
              {busy === "import" ? <RefreshCw size={11} className="animate-spin" /> : <Upload size={11} />}
              导入数据目录
            </Button>
            <Button variant="ghost" size="icon-sm" onClick={load} aria-label="刷新">
              <RefreshCw size={12} />
            </Button>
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
            <Button variant="secondary" size="sm" onClick={() => run("scan", () => api.litlibScan(), "本地 PDF 已清点")} disabled={!!busy}>
              {busy === "scan" ? <RefreshCw size={11} className="animate-spin" /> : <Search size={11} />}
              清点 PDF
            </Button>
            <Button variant="secondary" size="sm" onClick={() => run("pdf", () => api.litlibImport(false), "PDF 题录已入库")} disabled={!!busy}>
              {busy === "pdf" ? <RefreshCw size={11} className="animate-spin" /> : <FileUp size={11} />}
              题录入库
            </Button>
            <Button variant="secondary" size="sm" onClick={() => run("kb", () => api.litlibImport(true), "PDF 已入知识库")} disabled={!!busy}>
              {busy === "kb" ? <RefreshCw size={11} className="animate-spin" /> : <BookOpen size={11} />}
              入知识库
            </Button>
            <Button variant="secondary" size="sm" onClick={() => run("oa", () => api.litlibImportOa(), "OA 文献库已导入")} disabled={!!busy}>
              {busy === "oa" ? <RefreshCw size={11} className="animate-spin" /> : <FileUp size={11} />}
              OA 库
            </Button>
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
            <Button size="sm" variant={tab === "films" ? "accent" : "ghost"} onClick={() => setTab("films")}>
              薄膜 {films.length || ""}
            </Button>
            <Button size="sm" variant={tab === "papers" ? "accent" : "ghost"} onClick={() => setTab("papers")}>
              论文 {papers.length || ""}
            </Button>
          </div>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="过滤" className="w-28 py-1 text-[11px]" />
        </div>
        {tab === "films" ? (
          shownFilms.length === 0 ? (
            <div className="py-8 text-center text-[11.5px] text-[var(--color-ink-3)]">还没有薄膜记录</div>
          ) : (
            <div className="max-h-[420px] overflow-auto">
              <Table className="text-[11px]">
                <TableHeader className="sticky top-0">
                  <TableRow>
                    {["样品", "保持率", "D", "峰位", "FWHM", "薄膜QY"].map((h) => (
                      <TableHead key={h} className="border-b border-[var(--color-line)] py-1.5 font-normal">{h}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shownFilms.map((f) => {
                    const r = retention(f);
                    const d = maxAbs(f.md, f.td);
                    return (
                      <TableRow key={f.sample_id} className="border-b border-[var(--color-line)] last:border-0">
                        <TableCell className="py-1.5 font-medium">{f.sample_id}</TableCell>
                        <TableCell className="py-1.5 text-[var(--color-ink-2)]">{r == null ? "—" : `${r.toFixed(2)}%`}</TableCell>
                        <TableCell className="py-1.5 text-[var(--color-ink-2)]">{fmt(d, 3)}</TableCell>
                        <TableCell className="py-1.5 text-[var(--color-ink-2)]">{fmt(f.nm, 0)}</TableCell>
                        <TableCell className="py-1.5 text-[var(--color-ink-2)]">{fmt(f.width, 0)}</TableCell>
                        <TableCell className="py-1.5 text-[var(--color-ink-2)]">{fmt(f.q1, 1)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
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
                <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-[var(--color-ink-3)]">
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
