import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { FileText } from "lucide-react";
import { Card, SourceChip } from "../shared";
import { ExtractResult } from "../ResultCards";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

/**
 * 文献面板（B 主从双栏，用户选定方案）：左列可抽取 PDF 列表（可搜索、点击回填），
 * 右列抽取操作与已保存列表；抽取结果在双栏下方全宽显示。双栏按容器宽度切换
 * （见 index.css .lit-grid：右栏 ≥560px 双列，否则堆叠）。全部后端调用与现行一致。
 */
export function LiteraturePanel({ files, plugins, showToast }: { files: any[]; plugins: any[]; showToast: (m: string) => void }) {
  const pdfs = files.filter((f) => f.kind === ".pdf" || /\.pdf$/i.test(f.name)).slice(0, 40);
  const [manual, setManual] = useState("");
  const [res, setRes] = useState<any>(null);
  const [list, setList] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => { api.litList().then((r) => setList(r.items || [])).catch((e) => showToast(`已保存抽取列表读取失败：${String(e?.message || e)}`)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (p: string, llm = false) => {
    setBusy(true);
    try {
      const r = llm ? await api.litRunLlm(p) : await api.litExtract(p);
      setRes(r);
      const l = await api.litList(); setList(l.items || []);
    } catch (e: any) { showToast(String(e?.message || e)); } finally { setBusy(false); }
  };
  const approve = async (x: any) => {
    try {
      // 优先按 sha256/file 定位：列表去重或重排后 index 会指错条目
      await api.litApprove(x.sha256 ? { sha256: x.sha256, file: x.file } : { file: x.file });
      const l = await api.litList(); setList(l.items || []); showToast("已人工确认");
    }
    catch (e: any) { showToast(String(e?.message || e)); }
  };

  const q = query.trim().toLowerCase();
  const visiblePdfs = q ? pdfs.filter((f) => String(f.name).toLowerCase().includes(q)) : pdfs;
  const selName = manual.trim() ? (manual.trim().split(/[\\/]/).pop() || manual.trim()) : "";

  return (
    <div className="lit-root space-y-3">
      <div className="lit-grid">
        <Card title={`可抽取 PDF（${pdfs.length}）`}>
          <Input value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索文件名筛选…" aria-label="搜索 PDF 文件名" className="mb-2" />
          {pdfs.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">未发现；可把 PDF 直接拖到窗口上传。</div>}
          {pdfs.length > 0 && visiblePdfs.length === 0 && (
            <div className="text-[11.5px] text-[var(--color-ink-3)]">没有匹配「{query.trim()}」的文件。</div>
          )}
          <div className="max-h-[300px] space-y-0.5 overflow-y-auto">
            {visiblePdfs.map((f) => {
              const selected = manual === f.path;
              return (
                <button key={f.path} onClick={() => setManual(f.path)} title={f.path}
                  aria-pressed={selected}
                  className={`flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[11.5px] text-[var(--color-ink-2)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)] ${selected ? "bg-[var(--color-rail)] shadow-[inset_0_0_0_1px_var(--color-line-strong)]" : ""}`}>
                  <FileText size={12} className="shrink-0 text-[var(--color-ink-3)]" />
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                </button>
              );
            })}
          </div>
        </Card>

        <div className="min-w-0 space-y-3">
          <Card title="抽取" right={<SourceChip s="literature_extraction" />}>
            <div className="break-all text-[12.5px] font-medium text-[var(--color-ink)]">
              {selName || "未选择文件"}
            </div>
            <p className="m-0 mt-1 text-[11.5px] text-[var(--color-ink-3)]">
              点击左侧文件以回填路径；也可粘贴绝对路径（或拖入窗口上传）：
            </p>
            <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="PDF 绝对路径（或拖入窗口上传）"
              className="mt-2" aria-label="PDF 路径" />
            <div className="mt-2.5 flex flex-col gap-2">
              <Button variant="primary" size="md" className="w-full" onClick={() => manual.trim() && run(manual.trim(), true)} disabled={busy || !manual.trim()}>
                {busy ? "抽取中…" : "LLM 抽取"}
              </Button>
              <Button variant="secondary" size="md" className="w-full" onClick={() => manual.trim() && run(manual.trim(), false)} disabled={busy || !manual.trim()}>
                规则抽取（不花积分）
              </Button>
            </div>
            <p className="m-0 mt-2 text-[11.5px] text-[var(--color-ink-3)]">LLM 结果标待审核，须人工核对原文页码。</p>
          </Card>

          <Card title={`已保存抽取（${list.length}）`}>
            {list.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">暂无。抽取后自动保存为待审核。</div>}
            <div className="max-h-64 space-y-1.5 overflow-y-auto">
              {list.map((x, i) => (
                <div key={i} className="flex items-center gap-2 rounded-[8px] border border-[var(--color-line)] px-2.5 py-2 text-[11.5px]">
                  <FileText size={12} className="shrink-0 text-[var(--color-ink-3)]" />
                  <span className="min-w-0 flex-1 truncate" title={x.file || x.source}>{x.file || x.source}</span>
                  <Badge variant={x.status === "approved" ? "emerald" : "amber"}>{x.status === "approved" ? "已确认" : "待审核"}</Badge>
                  {x.status !== "approved" && (
                    <Button variant="ghost" size="xs" onClick={() => approve(x)} className="shrink-0 text-[var(--color-teal)]">确认</Button>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      {res && <ExtractResult r={res} />}
    </div>
  );
}
