import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { FileText } from "lucide-react";
import { Card, SourceChip } from "../shared";
import { ExtractResult } from "../ResultCards";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";

export function LiteraturePanel({ files, plugins, showToast }: { files: any[]; plugins: any[]; showToast: (m: string) => void }) {
  const pdfs = files.filter((f) => f.kind === ".pdf" || /\.pdf$/i.test(f.name)).slice(0, 40);
  const [manual, setManual] = useState("");
  const [res, setRes] = useState<any>(null);
  const [list, setList] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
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
  return (
    <div className="space-y-3">
      <Card title="文献 PDF 抽取" right={<SourceChip s="literature_extraction" />}>
        <div className="flex gap-2">
          <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="PDF 绝对路径（或拖入窗口上传）"
            className="min-w-0 flex-1" aria-label="PDF 路径" />
          <Button variant="accent" size="md" onClick={() => manual.trim() && run(manual.trim(), false)} disabled={busy || !manual.trim()}>规则抽取</Button>
          <Button variant="primary" size="md" onClick={() => manual.trim() && run(manual.trim(), true)} disabled={busy || !manual.trim()}>LLM 抽取</Button>
        </div>
        <p className="m-0 mt-2 text-[11.5px] text-[var(--color-ink-3)]">规则抽取不花钱；LLM 抽取走已配置插件并标 pending，须人工核对原文页码。</p>
      </Card>
      {res && <ExtractResult r={res} />}
      <Card title={`已保存抽取（${list.length}）`}>
        {list.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">暂无。抽取后自动保存为待审核。</div>}
        <div className="max-h-64 space-y-1.5 overflow-y-auto">
          {list.map((x, i) => (
            <div key={i} className="flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-[11px]">
              <span className="min-w-0 flex-1 truncate">{x.file || x.source}</span>
              <Badge variant={x.status === "approved" ? "emerald" : "amber"}>{x.status === "approved" ? "已确认" : "待审核"}</Badge>
              {x.status !== "approved" && <Button variant="ghost" size="xs" onClick={() => approve(x)} className="text-[var(--color-teal)]">确认</Button>}
            </div>
          ))}
        </div>
      </Card>
      <Card title={`可抽取 PDF（${pdfs.length}）`}>
        {pdfs.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">未发现；可把 PDF 直接拖到窗口上传。</div>}
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {pdfs.map((f) => (
            <button key={f.path} onClick={() => setManual(f.path)} title={f.path}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] hover:bg-[var(--color-teal-soft)]">
              <FileText size={12} className="shrink-0 text-[var(--color-ink-3)]" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
