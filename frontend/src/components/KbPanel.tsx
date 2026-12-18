import { useEffect, useState } from "react";
import { BookOpen, Search, Plus, Pencil, Trash2, Check, X, RotateCcw, FileText } from "lucide-react";
import { api } from "../lib/api";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Input, Textarea } from "./ui/Input";
import { Progress } from "./ui/Progress";

type Doc = { id: string; title: string; text: string; source_type: string; source?: string; doi?: string;
  year?: string; venue?: string; tags?: string[]; edited?: boolean; editable?: boolean; deletable?: boolean;
  chunks?: number; pages?: number };

const TYPES = [
  ["", "全部"],
  ["curated_knowledge", "精选知识"],
  ["user_note", "我的笔记"],
  ["local_paper", "本地论文"],
  ["literature_evidence", "文献/PDF"],
] as const;

const LABEL: Record<string, string> = {
  curated_knowledge: "精选", user_note: "笔记", literature_evidence: "文献", local_paper: "本地论文",
};

/* 知识库管理：浏览 / 检索 / 新增 / 编辑 / 删除 / 重建索引 */
export function KbPanel({ kbStats, onRefresh, showToast }: { kbStats: any; onRefresh: () => void; showToast: (m: string) => void }) {
  const [tab, setTab] = useState<string>("");
  const [q, setQ] = useState("");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<any[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ title: string; text: string; tags: string; doi: string }>({ title: "", text: "", tags: "", doi: "" });
  const [adding, setAdding] = useState(false);
  const [newDoc, setNewDoc] = useState({ title: "", text: "", tags: "", doi: "" });
  const [pdfFile, setPdfFile] = useState("");

  const [job, setJob] = useState<any>(null);
  const [polling, setPolling] = useState(false);

  const load = async (sourceType = tab, query = q) => {
    setBusy(true);
    try {
      if (sourceType === "local_paper") {
        const r = await api.kbPapersList({ q: query || undefined, limit: 300 });
        setDocs((r.papers || []).map((p: any) => ({
          id: p.id, title: p.title || p.filename, source_type: "local_paper",
          text: `${p.doi || "无 DOI"}${p.year ? ` · ${p.year}` : ""} · ${p.pages ?? "—"} 页 · ${p.n_chunks ?? 0} 切片 · ${p.filename}`,
          doi: p.doi, year: p.year != null ? String(p.year) : "", venue: p.venue,
          editable: false, deletable: true, chunks: p.n_chunks, pages: p.pages,
        })));
        setTotal(r.total || 0);
        return;
      }
      const r = await api.kbList({ source_type: sourceType || undefined, q: query || undefined, limit: 300 });
      setDocs(r.docs || []); setTotal(r.total || 0);
    } catch (e: any) { showToast(String(e?.message || e)); } finally { setBusy(false); }
  };

  // 本地论文导入进度轮询（后台线程跑，页面关掉重开也能续看状态；已入库的自动跳过）
  useEffect(() => {
    api.kbImportStatus().then((s) => { setJob(s); if (s.running) setPolling(true); }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!polling) return;
    const t = window.setInterval(async () => {
      try {
        const s = await api.kbImportStatus();
        setJob(s);
        if (!s.running) {
          setPolling(false);
          onRefresh();
          showToast(s.error ? `论文导入出错：${s.error}` : `本地论文导入完成：新增 ${s.imported} 篇、跳过 ${s.skipped} 篇、共 ${s.chunks} 切片`);
        }
      } catch { /* 下个周期重试 */ }
    }, 2000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polling]);

  const startImport = async () => {
    try {
      const s = await api.kbImportLibrary();
      setJob(s); setPolling(true);
      showToast("已开始后台导入（已入库的论文会自动跳过，可关掉面板继续）");
    } catch (e: any) { showToast(String(e?.message || e)); }
  };

  useEffect(() => { load(tab, q); /* eslint-disable-next-line */ }, [tab]);

  const search = async () => {
    if (!q.trim()) return;
    setSearching(true);
    try { const r = await api.kbSearch(q.trim(), 10, tab || undefined); setHits(r.results || []); }
    catch (e: any) { showToast(String(e?.message || e)); } finally { setSearching(false); }
  };

  const startEdit = (d: Doc) => {
    setEditing(d.id);
    const raw = d.text.startsWith(d.title + "。") ? d.text.slice(d.title.length + 1) : d.text;
    setDraft({ title: d.title, text: raw, tags: (d.tags || []).join("，"), doi: d.doi || "" });
  };

  const saveEdit = async (id: string) => {
    try {
      await api.kbUpdate({ id, title: draft.title, text: draft.text, tags: draft.tags.split(/[,，]/).map((x) => x.trim()).filter(Boolean), doi: draft.doi });
      setEditing(null);
      await load();
      showToast("已保存并重建索引");
      onRefresh();
    } catch (e: any) { showToast(String(e?.message || e)); }
  };

  const remove = async (d: Doc) => {
    try {
      if (d.source_type === "local_paper") await api.kbPaperDelete(d.id);
      else await api.kbDelete(d.id);
      await load(); onRefresh(); showToast("已删除");
    } catch (e: any) { showToast(String(e?.message || e)); }
  };

  const add = async () => {
    if (!newDoc.title.trim() || !newDoc.text.trim()) return;
    try {
      await api.kbAddNote(newDoc.title.trim(), newDoc.text.trim(), newDoc.tags.split(/[,，]/).map((x) => x.trim()).filter(Boolean), newDoc.doi.trim());
      setNewDoc({ title: "", text: "", tags: "", doi: "" }); setAdding(false);
      await load(); onRefresh(); showToast("已加入知识库");
    } catch (e: any) { showToast(String(e?.message || e)); }
  };

  const reindex = async () => {
    try { await api.kbReindex(); onRefresh(); showToast("索引已重建"); }
    catch (e: any) { showToast(String(e?.message || e)); }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="m-0 text-[13px] font-semibold">知识库</h3>
        <div className="flex items-center gap-2 text-[11.5px] text-[var(--color-ink-3)]">
          <span>{kbStats?.n_docs ?? total} 条知识{kbStats?.papers?.n_papers ? ` · 本地论文 ${kbStats.papers.n_papers} 篇（${kbStats.papers.n_chunks} 切片）` : ""}</span>
          <Button variant="ghost" size="xs" onClick={reindex} title="重建 BM25 索引">
            <RotateCcw size={11} /> 重建索引
          </Button>
        </div>
      </div>

      {/* filter tabs */}
      <div className="flex items-center gap-1.5">
        {TYPES.map(([id, label]) => (
          <Button key={id} size="sm" variant={tab === id ? "primary" : "secondary"}
            onClick={() => { setTab(id); setHits(null); }}
            className={`rounded-full ${tab === id ? "" : "border-transparent bg-[#f4f4f5]"}`}>
            {label}
          </Button>
        ))}
      </div>

      {/* search */}
      <div className="flex gap-1.5">
        <div className="relative flex-1">
          <Search size={12.5} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-3)]" />
          <Input value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) search(); }}
            placeholder={tab ? "在当前分类中过滤…" : "检索知识库…"}
            className="py-[7px] pl-8 pr-2" />
        </div>
        <Button variant="primary" size="md" onClick={search} disabled={searching || !q.trim()}>
          {searching ? "…" : "检索"}
        </Button>
      </div>

      {/* 本地论文全文库导入 */}
      <div className="space-y-2 rounded-[10px] border border-[var(--color-line)] bg-white p-2.5">
        <div className="flex items-center gap-2">
          <FileText size={13} className="shrink-0 text-[var(--color-teal)]" />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-medium">本地论文全文库</div>
            <div className="truncate text-[11.5px] text-[var(--color-ink-3)]" title="D:\CdSe\CdSe文献2016-2026\文献PDF_2016-2026_OA">
              {kbStats?.papers?.n_papers
                ? `已导入 ${kbStats.papers.n_papers} 篇 · ${kbStats.papers.n_chunks} 切片（可检索，带页码）`
                : "扫描 D:\\CdSe\\CdSe文献2016-2026 的本地 PDF（约 947 篇）建全文索引"}
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={startImport} disabled={polling || job?.running}>
            {job?.running || polling ? "导入中…" : kbStats?.papers?.n_papers ? "继续导入（补缺）" : "开始导入"}
          </Button>
        </div>
        {(job?.running || polling || (job && job.done > 0)) && (
          <div className="space-y-1">
            <Progress value={job?.total ? Math.round(((job.done || 0) / job.total) * 100) : 0} label="论文导入进度" className="rounded-full" />
            <div className="flex justify-between text-[10px] text-[var(--color-ink-3)]">
              <span>{job?.done || 0}/{job?.total || "…"} · 新增 {job?.imported || 0} · 跳过 {job?.skipped || 0} · 切片 {job?.chunks || 0}</span>
            </div>
            {job?.current && <div className="truncate text-[10px] text-[var(--color-ink-3)]" title={job.current}>当前：{job.current}</div>}
            {job?.error && <div className="text-[11.5px] text-[var(--color-danger)]">错误：{job.error}</div>}
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => setAdding((v) => !v)}
          className="hover:border-[var(--color-teal)] hover:text-[var(--color-teal)]">
          <Plus size={12} /> 新增笔记
        </Button>
        <Button variant="ghost" size="sm" onClick={() => load()}>刷新列表</Button>
      </div>

      {adding && (
        <div className="space-y-2 rounded-[10px] border border-[var(--color-line)] bg-[#fafafa] p-2.5">
          <Input value={newDoc.title} onChange={(e) => setNewDoc({ ...newDoc, title: e.target.value })} placeholder="标题" />
          <Textarea value={newDoc.text} onChange={(e) => setNewDoc({ ...newDoc, text: e.target.value })} rows={4} placeholder="正文" />
          <div className="flex gap-2">
            <Input value={newDoc.tags} onChange={(e) => setNewDoc({ ...newDoc, tags: e.target.value })} placeholder="标签（逗号分隔）" className="min-w-0 flex-1" />
            <Input value={newDoc.doi} onChange={(e) => setNewDoc({ ...newDoc, doi: e.target.value })} placeholder="DOI（可选）" className="min-w-0 flex-1" />
            <Button variant="primary" size="md" onClick={add} disabled={!newDoc.title.trim() || !newDoc.text.trim()}>保存</Button>
          </div>
        </div>
      )}

      {/* semantic search hits */}
      {hits && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11.5px] text-[var(--color-ink-3)]">
            <span>检索命中 {hits.length} 条（含本地论文全文）</span>
            <Button variant="ghost" size="xs" onClick={() => setHits(null)}>返回列表</Button>
          </div>
          {hits.map((h, i) => (
            <div key={h.id || i} className="rounded-[10px] border border-[var(--color-line)] bg-white p-2.5">
              <div className="mb-1 flex items-center gap-1.5">
                <TypeChip t={h.source_type} />
                <span className="text-[10px] text-[var(--color-ink-3)]">score {h.score}</span>
                {h.year && <span className="text-[10px] text-[var(--color-ink-3)]">{h.year}</span>}
              </div>
              <div className="text-[12px] font-medium leading-snug">{h.title}</div>
              {h.snippet && <p className="m-0 mt-1 line-clamp-3 text-[11px] leading-relaxed text-[var(--color-ink-2)]">{h.snippet}</p>}
              {h.doi && <a href={`https://doi.org/${h.doi}`} target="_blank" rel="noreferrer" className="mono mt-1 block text-[10px] text-[var(--color-teal)] hover:underline">{h.doi}</a>}
            </div>
          ))}
        </div>
      )}

      {/* doc list / editor */}
      {!hits && (
        <div className="space-y-1.5">
          <div className="text-[11.5px] text-[var(--color-ink-3)]">{busy ? "加载中…" : `共 ${total} 条，显示 ${docs.length} 条`}</div>
          {docs.length === 0 && !busy && <div className="py-6 text-center text-[12px] text-[var(--color-ink-3)]">该分类下没有内容</div>}
          {docs.map((d) => {
            const isEditing = editing === d.id;
            if (isEditing) {
              return (
                <div key={d.id} className="space-y-2 rounded-[10px] border border-[var(--color-teal-line)] bg-white p-2.5">
                  <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="标题" className="font-medium" />
                  <Textarea value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} rows={6} className="leading-relaxed" />
                  <div className="flex gap-2">
                    <Input value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} placeholder="标签（逗号分隔）" className="min-w-0 flex-1" />
                    <Input value={draft.doi} onChange={(e) => setDraft({ ...draft, doi: e.target.value })} placeholder="DOI" className="min-w-0 flex-1" />
                    <Button variant="primary" size="sm" onClick={() => saveEdit(d.id)}><Check size={12} /> 保存</Button>
                    <Button variant="ghost" size="icon-sm" onClick={() => setEditing(null)} aria-label="取消编辑"><X size={13} /></Button>
                  </div>
                </div>
              );
            }
            const isPdf = d.id.startsWith("pdf:");
            return (
              <div key={d.id} className="group rounded-[10px] border border-[var(--color-line)] bg-white p-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <TypeChip t={d.source_type} />
                      {d.edited && <span className="text-[9.5px] text-[var(--color-ink-3)]">已编辑</span>}
                      {isPdf && <span className="inline-flex items-center gap-0.5 text-[9.5px] text-[var(--color-ink-3)]"><FileText size={10} /> PDF</span>}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] font-medium" title={d.title}>{d.title}</div>
                    <p className="m-0 mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--color-ink-2)]">{d.text}</p>
                    {(d.tags || []).length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {(d.tags || []).slice(0, 6).map((t) => <Badge key={t} variant="neutral">{t}</Badge>)}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                    {(d.editable ?? true) && (
                      <Button variant="ghost" size="icon-sm" onClick={() => startEdit(d)} title="编辑" aria-label="编辑"><Pencil size={12.5} /></Button>
                    )}
                    {(d.deletable ?? false) && (
                      <Button variant="danger" size="icon-sm" onClick={() => remove(d)} title="删除" aria-label="删除"><Trash2 size={12.5} /></Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* pdf bulk delete */}
      <div className="flex items-end gap-2 border-t border-[var(--color-line)] pt-3">
        <label className="min-w-0 flex-1">
          <span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">按 PDF 文件名删除全部切片（如 paper.pdf）</span>
          <Input value={pdfFile} onChange={(e) => setPdfFile(e.target.value)} placeholder="paper.pdf" />
        </label>
        <Button variant="secondary" size="sm" onClick={async () => {
          if (!pdfFile.trim()) return;
          try { const r = await api.kbDeletePdf(pdfFile.trim()); await load(); onRefresh(); showToast(`已删除 ${r.removed} 条切片`); }
          catch (e: any) { showToast(String(e?.message || e)); }
        }} className="hover:border-[var(--color-danger)] hover:text-[var(--color-danger)]">删除 PDF 切片</Button>
      </div>
    </div>
  );
}

function TypeChip({ t }: { t?: string }) {
  if (!t) return null;
  const variant = t === "curated_knowledge" ? "accent" as const
    : t === "user_note" ? "emerald" as const
    : t === "local_paper" ? "rose" as const : "sky" as const;
  return <Badge variant={variant}>{LABEL[t] || t}</Badge>;
}
