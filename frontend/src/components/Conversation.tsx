import { useEffect, useState } from "react";
import { AlertTriangle, ArrowUp, Check, CheckCircle2, ChevronDown, Loader2 } from "lucide-react";
import type { Deliverable, PanelId, TaskResult, ToolRun, Turn } from "../lib/types";
import { SourceChip, plotDownloads } from "./shared";
import { Button } from "./ui/Button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/Table";
import { InlineArtifacts } from "./ResultCards";
import { ZoomableImage, plotAssetUrl } from "./ImageZoom";
import { buildTimeline, hasTrace } from "../lib/trace";
import { deliverableToMarkdown, downloadMarkdown } from "../lib/exportMd";
import { Input } from "./ui/Input";

/** 欢迎页：只做简单引导——一句话标题 + 分组示例问题（文案越少越好）。 */
const EXAMPLE_GROUPS: { label: string; items: string[] }[] = [
  { label: "定目标", items: ["绿光做到 530 nm，FWHM≤28 nm，反推配方", "按膜 PLQY≥92% 筛组合（保持率与绝对值分开看）"] },
  { label: "选配体", items: ["筛选 COC 用配体：成膜保持率优先", "油酸、油胺、TOPO 在 COC 里谁更合适？为什么"] },
  { label: "验证", items: ["画一张 24 样筛选的帕累托图（过门才进前沿）", "发论文前自检：我的数据够不够发一篇？"] },
  { label: "查资料", items: ["查本地论文 CdSe/ZnS 核壳的 PLQY 记录，带页码和 DOI", "成膜后红移又掉 PLQY：列竞争解释与对照实验"] },
];

export function Welcome({ onPick, disabled }: { onPick: (q: string) => void; disabled: boolean }) {
  return (
    <div className="mx-auto flex h-full max-w-[700px] flex-col justify-center gap-6 pb-14">
      <h1 className="m-0 text-[27px] font-semibold tracking-[-0.025em] text-[var(--color-ink)]">今天想研究点什么？</h1>
      <div className="grid grid-cols-2 gap-2.5">
        {EXAMPLE_GROUPS.map((g) => (
          <section key={g.label} className="rounded-[12px] border border-[var(--color-line)] bg-white p-1.5">
            <h2 className="m-0 px-1.5 pb-1 pt-0.5 text-[11.5px] font-medium tracking-[0.04em] text-[var(--color-ink-3)]">{g.label}</h2>
            {g.items.map((q) => (
              <button key={q} disabled={disabled} onClick={() => onPick(q)}
                className="group flex w-full items-center justify-between gap-2 rounded-[7px] px-1.5 py-1.5 text-left text-[12.5px] leading-snug text-[var(--color-ink-2)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)] disabled:opacity-50">
                <span className="min-w-0">{q}</span>
                <ArrowUp size={12} className="shrink-0 rotate-45 text-[var(--color-ink-3)] opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

/** 流式进行中的一根工具行（SSE tool_call_start/end 实时上屏）。ok=null 表示运行中。 */
export interface LiveTool {
  callId: string; name: string; args?: string; ok?: boolean | null; summary?: string; durationMs?: number;
}

/** 毫秒人性化：≥1s 显示秒（如 99302 → 99 s），不再把 99 秒写成 99302 ms */
export function formatDuration(ms?: number | null): string {
  if (ms == null) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return `${s >= 10 ? Math.round(s) : s.toFixed(1)} s`;
}

/**
 * 进行中的那一轮：先回显用户气泡，再实时显示工具行（流式），最后是处理中状态。
 * orb 的 state 用 working（运行中的动画），text colour 跟随当前文字色。
 */
export function PendingTurn({ text, tools, think }: { text: string; tools?: LiveTool[]; think?: string }) {
  const [waitMs, setWaitMs] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = window.setInterval(() => setWaitMs(Date.now() - t0), 250);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="space-y-2.5">
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-[16px] rounded-br-[4px] bg-[#f4f4f5] px-3.5 py-2 text-[13px] text-[var(--color-ink)] [overflow-wrap:anywhere]">{text}</div>
      </div>
      {(tools || []).map((t) => (
        <div key={t.callId} className="flex items-center gap-2 rounded-[10px] border border-[var(--color-line)] bg-[var(--color-rail)] px-2.5 py-[7px]">
          {t.ok === null || t.ok === undefined
            ? <Loader2 size={13} className="shrink-0 animate-spin text-[var(--color-teal)]" />
            : t.ok
              ? <Check size={13} className="shrink-0 text-[var(--color-ink-3)]" />
              : <AlertTriangle size={13} className="shrink-0 text-[var(--color-danger)]" />}
          <span className="shrink-0 text-[11.5px] font-medium text-[var(--color-ink-2)]">{TOOL_LABEL[t.name] || t.name}</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--color-ink-3)]">
            {t.ok ? (t.summary || "") : (t.args ? describeArgs(t.args) : "")}
          </span>
          {t.durationMs != null && t.durationMs > 3000 && (
            <span className="shrink-0 text-[10px] tabular-nums text-[var(--color-ink-3)]">{formatDuration(t.durationMs)}</span>
          )}
        </div>
      ))}
      {think && (
        <div className="rounded-[10px] border border-[var(--color-line)] bg-white px-3 py-2">
          <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">思考中</div>
          <p className="m-0 max-h-32 overflow-hidden whitespace-pre-wrap text-[12px] leading-relaxed text-[var(--color-ink-2)] [mask-image:linear-gradient(to_bottom,black_72%,transparent)]">{think}</p>
        </div>
      )}
      <div
        aria-live="polite"
        className="flex items-center gap-2.5 rounded-[12px] border border-[var(--color-line)] bg-white px-3 py-2.5 text-[12px] text-[var(--color-ink-3)]"
      >
        <Loader2 size={14} className="shrink-0 animate-spin text-[var(--color-teal)]" />
        <span>{tools?.length ? "正在汇总回答…" : "正在查询工具与知识库…"}</span>
        <span className="ml-auto tabular-nums">已等待 {formatDuration(waitMs)}</span>
        <span className="hidden sm:inline">· 点停止可中断</span>
      </div>
    </div>
  );
}

export function TurnView({ turn, onPick, onOpenPanel, onSelect, onPickFile, selected }: {
  turn: Turn; onPick?: (v: string) => void; onOpenPanel?: (p: PanelId) => void;
  /** 点任意一轮空白处 → 把该轮钉到右栏「结果/证据」页；卡片内按钮点击不冒泡钉选 */
  onSelect?: (t: Turn) => void;
  /** 任务追问卡选文件：App 上传后以路径续答 */
  onPickFile?: (f: File) => void;
  selected?: boolean;
}) {
  const [showTrace, setShowTrace] = useState(false);
  const timeline = buildTimeline(turn.events, turn.answer);
  const showTraceBtn = hasTrace(turn.events, turn.kbHits, turn.answer);
  // 是否已有内联结构化卡（工具行与卡片二选一，避免同轮重复出现两次同信息）
  const inlineIds = new Set(turn.tools.filter((x) => x.ok !== false && (
    x.result?.files?.png || x.result?.files?.svg || x.result?.files?.overlay
    || /^model_(train|auto|predict|suggest)$/.test(x.name)
    || (/analyze_ligand|ligand_card/.test(x.name) && x.result?.descriptor?.smiles)
    || (x.name === "ligand_discovery" && x.result?.candidates)
    || (x.name === "recommend_ligands" && (x.result?.ranking || []).length >= 2)
    || (x.name === "ligand_packing_compare" && (x.result?.rows || []).length >= 2)
  )).map((x) => x.id));
  return (
    <div id={`turn-${turn.id}`} className={`-m-2 space-y-2.5 rounded-[14px] p-2 ${selected ? "ring-2 ring-[var(--color-teal-line)]" : ""} ${onSelect ? "cursor-pointer" : ""}`}
      onClick={() => onSelect?.(turn)} title={onSelect ? "点击本轮空白处：把结果钉到右侧面板" : undefined}>
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-[16px] rounded-br-[4px] bg-[#f4f4f5] px-3.5 py-2 text-[13px] text-[var(--color-ink)] [overflow-wrap:anywhere]">{turn.question}</div>
      </div>
      {turn.task && <TaskCard t={turn.task} onPick={onPick} onOpenPanel={onOpenPanel} onPickFile={onPickFile} />}
      {turn.tools.filter((t) => !inlineIds.has(t.id)).length > 0 && (
        <div className="space-y-1">
          {turn.tools.filter((t) => !inlineIds.has(t.id)).map((t) => <ToolRow key={t.id} t={t} />)}
        </div>
      )}
      <div onClick={(e) => e.stopPropagation()}>
        <InlineArtifacts turn={turn} onOpenPanel={onOpenPanel} />
      </div>
      {turn.error && (
        <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[12px] text-[var(--color-danger)]">
          <div className="mb-0.5 flex items-center gap-1.5 font-medium"><AlertTriangle size={13} /> 调用失败</div>
          <div className="mono whitespace-pre-wrap text-[11px]">{turn.error}</div>
        </div>
      )}
      {turn.answer && (
        <div className="rounded-[14px] border border-[var(--color-line)] bg-white px-4.5 py-4 shadow-[0_1px_2px_rgba(24,24,27,0.03)]">
          <AnswerBlock text={turn.answer} />
        </div>
      )}
      <div className="flex items-center gap-2 text-[11.5px] text-[var(--color-ink-3)]">
        <span>{turn.mode === "llm" ? "LLM" : turn.mode === "task" ? "任务流程" : turn.mode === "local" ? "本地工具" : "离线"}</span>
        {turn.model && <span>· {turn.model}</span>}
        {turn.elapsedMs != null && turn.elapsedMs > 3000 && <span>· {formatDuration(turn.elapsedMs)}</span>}
        {showTraceBtn && (
          <Button variant="ghost" size="xs" className="ml-auto"
            aria-expanded={showTrace}
            onClick={(e) => { e.stopPropagation(); setShowTrace((v) => !v); }}>
            查询与思考 <ChevronDown size={11} className={`transition-transform ${showTrace ? "rotate-180" : ""}`} />
          </Button>
        )}
        <Button variant="ghost" size="xs" className={showTraceBtn ? "" : "ml-auto"}
          onClick={() => navigator.clipboard?.writeText(turn.answer).catch(() => {})}>复制</Button>
      </div>
      {showTrace && (
        <div className="space-y-3 rounded-[12px] border border-[var(--color-line)] bg-[var(--color-rail)]/50 px-3.5 py-3">
          {(turn.kbHits || []).length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold text-[var(--color-ink-2)]">
                知识库查询：{turn.question}
                <span className="ml-1.5 font-normal text-[var(--color-ink-3)]">命中 {turn.kbHits!.length} 条</span>
              </div>
              <div className="space-y-1.5">
                {turn.kbHits!.slice(0, 6).map((h: any, i: number) => (
                  <div key={h.id || i} className="rounded-[8px] bg-white px-2.5 py-1.5 ring-1 ring-[var(--color-line)]">
                    <div className="flex items-center gap-1.5">
                      <SourceChip s={h.source_type} />
                      <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-[var(--color-ink)]" title={h.title}>{h.title}</span>
                      {h.doi && (
                        <a className="mono shrink-0 truncate text-[11px] text-[var(--color-teal)] hover:underline"
                          href={`https://doi.org/${h.doi}`} target="_blank" rel="noreferrer"
                          onClick={(e) => e.stopPropagation()} title="打开 DOI 原文页">{h.doi}</a>
                      )}
                    </div>
                    {h.snippet && <p className="m-0 mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--color-ink-2)]">{h.snippet}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
          {timeline.map((e, i) => {
            if (e.kind === "think") return (
              <div key={i}>
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">思考</div>
                <p className="m-0 whitespace-pre-wrap text-[12px] leading-relaxed text-[var(--color-ink-2)]">{e.text}</p>
              </div>
            );
            if (e.kind === "rag") return (
              <p key={i} className="m-0 text-[11px] text-[var(--color-ink-3)]">检索知识库：命中 {e.count} 条（见上方查询结果）</p>
            );
            return (
              <div key={i} className="flex items-center gap-2 text-[11.5px]">
                {e.ok === false
                  ? <AlertTriangle size={12} className="shrink-0 text-[var(--color-danger)]" />
                  : <Check size={12} className="shrink-0 text-[var(--color-ink-3)]" />}
                <span className="shrink-0 font-medium text-[var(--color-ink-2)]">{TOOL_LABEL[e.name] || e.name}</span>
                <span className="mono min-w-0 flex-1 truncate text-[11.5px] text-[var(--color-ink-3)]" title={e.args}>
                  {e.ok === false ? "调用失败" : (e.summary || (e.args ? describeArgs(e.args) : ""))}
                </span>
                {e.durationMs != null && e.durationMs > 3000 && (
                  <span className="shrink-0 tabular-nums text-[10px] text-[var(--color-ink-3)]">{formatDuration(e.durationMs)}</span>
                )}
              </div>
            );
          })}
          {!timeline.length && !(turn.kbHits || []).length && (
            <p className="m-0 text-[11.5px] text-[var(--color-ink-3)]">本轮没有可展示的查询/思考记录（确定性任务直接由工具得出数值）。</p>
          )}
        </div>
      )}
    </div>
  );
}

function Inline({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <>
      {parts.map((p, i) => {
        if (p.startsWith("**") && p.endsWith("**") && p.length > 4)
          return <strong key={i} className="font-semibold text-[var(--color-ink)]">{p.slice(2, -2)}</strong>;
        if (p.startsWith("`") && p.endsWith("`") && p.length > 2)
          return <code key={i} className="mono rounded bg-[#f4f4f5] px-1.5 py-px text-[12px] text-[#4338ca]">{p.slice(1, -1)}</code>;
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}

function AnswerBlock({ text }: { text: string }) {
  const lines = text.split("\n");
  const out: React.ReactNode[] = [];
  let table: string[][] = [];
  const flushTable = (key: number) => {
    if (!table.length) return;
    out.push(
      <div key={`t${key}`} className="my-1 rounded-lg border border-[var(--color-line)]">
        <Table>
          <TableHeader>
            <TableRow className="text-[11.5px] uppercase tracking-wide text-[var(--color-ink-3)]">
              {table[0].map((c, j) => <TableHead key={j} className="font-semibold"><Inline text={c} /></TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {table.slice(1).map((row, r) => (
              <TableRow key={r} className="border-t border-[var(--color-line)] odd:bg-white/60">
                {row.map((c, j) => <TableCell key={j} className="text-[var(--color-ink-2)]"><Inline text={c} /></TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
    table = [];
  };
  lines.forEach((line, i) => {
    const s = line.trim();
    if (/^\|.*\|$/.test(s)) {
      if (/^\|[\s\-:|]+\|$/.test(s)) return;
      table.push(s.slice(1, -1).split("|").map((c) => c.trim()));
      return;
    }
    flushTable(i);
    if (!s) { out.push(<div key={i} className="h-1.5" />); return; }
    const h = /^(#{1,4})\s+(.*)$/.exec(s);
    if (h) { out.push(<div key={i} className="mt-2 text-[15px] font-semibold text-[var(--color-ink)]">{h[2].replace(/\*\*/g, "")}</div>); return; }
    if (s.startsWith("【")) { out.push(<div key={i} className="mt-1 flex items-center gap-2 text-[13px] font-semibold text-[var(--color-teal)]"><Inline text={s} /></div>); return; }
    if (s.startsWith(">")) { out.push(<div key={i} className="border-l-2 border-[var(--color-teal-line)] pl-3 text-[12.5px] text-[var(--color-ink-2)]"><Inline text={s.replace(/^>\s?/, "")} /></div>); return; }
    const b = /^([-*•]|\d+[.)、])\s+(.*)$/.exec(s);
    if (b) {
      const ordered = /^\d/.test(b[1]);
      out.push(
        <div key={i} className={`flex gap-2 ${ordered ? "pl-0" : "pl-1"}`}>
          <span className="mt-[2px] shrink-0 select-none text-[11px] text-[var(--color-teal)]">{ordered ? b[1].replace(/[.)、].*/, ".") : "·"}</span>
          <span className="min-w-0"><Inline text={b[2]} /></span>
        </div>
      );
      return;
    }
    out.push(<p key={i} className="m-0"><Inline text={s} /></p>);
  });
  flushTable(99999);
  return <div className="space-y-1.5 text-[14px] leading-relaxed text-[var(--color-ink)]">{out}</div>;
}

const TOOL_LABEL: Record<string, string> = {
  analyze_ligand: "配体分析", ligand_card: "配体卡片", recommend_ligands: "配体推荐",
  inverse_design: "逆向设计", predict_recipe: "配方预测", material_info: "材料速查",
  spectra_fit: "光谱拟合", spectra_batch: "批量光谱", brus_size: "Brus 粒径",
  evaluate_recipe_model: "模型评估", literature_extract: "文献抽取",
  search_literature: "文献检索", search_patents: "专利检索", recipes_search: "配方检索",
  notebook_query: "批次查询", notebook_add_batch: "记录批次",
  kb_search: "知识库检索", kb_add_note: "写入知识库",
  data_files: "数据文件", data_describe: "数据结构",
  model_train: "训练模型", model_auto: "自动建模", model_list: "模型列表",
  model_predict: "模型预测", model_suggest: "实验建议", model_delete: "删除模型",
  ligand_discovery: "配体发现",
  ligand_cross_section: "vdW 截面", ligand_packing_compare: "配体钝化对比",
  export_dft_ready: "导出 DFT 结构",
  plot_data: "科研绘图", plot_list: "图库列表",
  digitize_trace: "读图数字化", mechanism_diagram: "机理证据图", gamut_calculate: "色域计算",
  catalog_overview: "样品概览", catalog_films: "薄膜记录", catalog_samples: "样品记录",
};

/** 把工具参数压成一行人类可读摘要：路径只留文件名，其余列成 key=value。 */
function describeArgs(args: string): string {
  let obj: any;
  try { obj = JSON.parse(args || "{}"); } catch { return args || ""; }
  if (!obj || typeof obj !== "object") return String(obj ?? "");
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v == null || v === "") continue;
    if (typeof v === "string" && /[\\/]/.test(v)) {
      parts.push(v.split(/[\\/]/).pop() || v);
    } else if (typeof v === "object") {
      const s = JSON.stringify(v);
      parts.push(`${k}=${s.length > 36 ? s.slice(0, 36) + "…" : s}`);
    } else {
      parts.push(String(v));
    }
  }
  return parts.join(" · ");
}

function ToolRow({ t }: { t: ToolRun }) {
  const [open, setOpen] = useState(false);
  const label = TOOL_LABEL[t.name] || t.name;
  const detail = t.summary || describeArgs(t.args);
  return (
    <div className="overflow-hidden rounded-[10px] border border-[var(--color-line)] bg-[var(--color-rail)]">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full items-center gap-2 px-2.5 py-[7px] text-left transition-colors hover:bg-[#f4f4f5]">
        {t.ok !== false
          ? <Check size={13} className="shrink-0 text-[var(--color-ink-3)]" />
          : <AlertTriangle size={13} className="shrink-0 text-[var(--color-danger)]" />}
        <span className="shrink-0 text-[11.5px] font-medium text-[var(--color-ink-2)]">{label}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--color-ink-3)]">{detail}</span>
        {t.durationMs != null && t.durationMs > 3000 && <span className="shrink-0 text-[10px] tabular-nums text-[var(--color-ink-3)]">{formatDuration(t.durationMs)}</span>}
        <ChevronDown size={13} className={`shrink-0 text-[var(--color-ink-3)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-[var(--color-line)] bg-white px-2.5 py-2">
          <div className="mb-1 flex items-center gap-1.5 text-[10px] text-[var(--color-ink-3)]">
            <span className="mono">{t.name}</span><span>· 参数</span>
          </div>
          <pre className="mono m-0 mb-2 overflow-x-auto whitespace-pre-wrap text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">{t.args}</pre>
          {t.result && (() => {
            const scalars = Object.entries(t.result).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)).slice(0, 8);
            return (
              <>
                <div className="mb-1 text-[11px] font-medium text-[var(--color-ink-3)]">输出摘要</div>
                {scalars.length > 0 ? (
                  <dl className="m-0 space-y-0.5">
                    {scalars.map(([k, v]) => (
                      <div key={k} className="flex items-baseline justify-between gap-3 text-[11.5px]">
                        <dt className="min-w-0 truncate text-[var(--color-ink-3)]">{k}</dt>
                        <dd className="m-0 max-w-[60%] truncate font-medium tabular-nums text-[var(--color-ink-2)]" title={String(v)}>{String(v)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="m-0 text-[11.5px] text-[var(--color-ink-3)]">结构化对象，完整结果见本轮卡片/回答，不在此倾倒原始 JSON。</p>
                )}
              </>
            );
          })()}
        </div>
      )}
    </div>
  );
}

/** 任务成品：实验单（image / kv / table / list / text 五种块）。 */
function DeliverableCard({ d, onOpenPanel }: { d: Deliverable; onOpenPanel?: (p: PanelId) => void }) {
  return (
    <div className="space-y-4">
      {d.sections.map((s, i) => {
        if (s.type === "image") {
          const src = plotAssetUrl(s.png || s.overlay || s.svg);
          if (!src) return null;
          const downloads = plotDownloads({ png: s.png, svg: s.svg, csv: s.csv, overlay: s.overlay });
          return (
            <div key={i}>
              <div className="mb-1 flex items-center gap-2">
                <span className="text-[11.5px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</span>
                <SourceChip s="plot_artifact" />
                {onOpenPanel && (
                  <Button variant="ghost" size="xs" onClick={() => onOpenPanel("plots")}
                    className="ml-auto text-[var(--color-teal)] hover:bg-[var(--color-teal-soft)]">
                    在右侧面板打开
                  </Button>
                )}
              </div>
              <ZoomableImage src={src} alt={s.caption || s.title} caption={s.caption} downloads={downloads} />
            </div>
          );
        }
        if (s.type === "kv") {
          return (
            <div key={i}>
              <div className="mb-2 text-[12px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</div>
              <dl className="grid grid-cols-2 gap-x-5 gap-y-1.5 rounded-[10px] border border-[var(--color-line)] bg-white px-3.5 py-2.5 text-[13px] leading-relaxed">
                {(s.items || []).map((it: any, j: number) => (
                  <div key={j} className="flex items-baseline justify-between gap-3 border-b border-dashed border-[var(--color-line)] pb-1.5 last:border-0">
                    <dt className="shrink-0 text-[var(--color-ink-3)]">{it[0]}</dt>
                    <dd className="m-0 min-w-0 truncate text-right font-medium tabular-nums text-[var(--color-ink)]" title={String(it[1])}>{it[1]}</dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        }
        if (s.type === "table") {
          return (
            <div key={i}>
              <div className="mb-2 text-[12px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</div>
              <div className="rounded-[10px] border border-[var(--color-line)] bg-white">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {(s.columns || []).map((c, j) => (
                        <TableHead key={j}>{c}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(s.rows || []).map((r, j) => (
                      <TableRow key={j} className={j === 0 ? "bg-[var(--color-teal-soft)]/40" : ""}>
                        {r.map((c, k) => (
                          <TableCell key={k} title={String(c)}>{c}</TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {s.note && <p className="m-0 mt-1.5 text-[11px] leading-relaxed text-[var(--color-ink-3)]">{s.note}</p>}
            </div>
          );
        }
        if (s.type === "list") {
          const warn = s.tone === "warn";
          return (
            <div key={i}>
              <div className="mb-2 text-[12px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</div>
              <ul className="m-0 space-y-1.5 pl-0 text-[13px] leading-relaxed text-[var(--color-ink-2)]">
                {(s.items || []).map((it: string, j: number) => (
                  <li key={j} className="flex gap-2">
                    {/^\d+\./.test(it)
                      ? <span className="tabular-nums text-[var(--color-ink-3)]">{it.split(".")[0]}.</span>
                      : <span className="text-[var(--color-ink-3)]">–</span>}
                    <span>{/^\d+\.\s*/.test(it) ? it.replace(/^\d+\.\s*/, "") : it}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        }
        return (
          <div key={i}>
            <div className="mb-2 text-[12px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</div>
            <p className="m-0 text-[13px] leading-relaxed text-[var(--color-ink-2)]">{s.text}</p>
          </div>
        );
      })}
      {(d.caveats || []).length > 0 && (
        <div className="space-y-1.5 border-t border-[var(--color-line)] pt-2.5">
          {d.caveats!.map((c, i) => (
            <p key={i} className="m-0 flex gap-1.5 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
              <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[var(--color-amber)]" />{c}
            </p>
          ))}
        </div>
      )}
      {(d.sources || []).length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--color-line)] pt-2">
          {d.sources!.map((s, i) => <SourceChip key={i} s={s.type} />)}
        </div>
      )}
    </div>
  );
}

/** 任务卡：追问（缺信息）或成品。追问优先卡内结构化输入（数值/文本/选文件），枚举才用按钮组。 */
function TaskCard({ t, onPick, onOpenPanel, onPickFile }: {
  t: TaskResult; onPick?: (v: string) => void; onOpenPanel?: (p: PanelId) => void;
  onPickFile?: (f: File) => void;
}) {
  const [val, setVal] = useState("");
  if (t.status === "need_info") {
    return (
      <div className="flex overflow-hidden rounded-[12px] border border-[var(--color-line)] bg-white shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
        {/* 左侧竖线标记「待确认」，取代胶囊徽章 */}
        <div className="w-[4px] shrink-0 bg-[var(--color-teal)]" />
        <div className="min-w-0 flex-1 px-3.5 py-3">
          <div className="mb-2 flex items-baseline gap-2 text-[11.5px]">
            <span className="font-medium text-[var(--color-ink-2)]">{t.task_name}</span>
            <span className="text-[var(--color-ink-3)]">待确认</span>
          </div>
          <p className="m-0 text-[13.5px] font-medium text-[var(--color-ink)]">{t.question}</p>
          {t.hint && <p className="m-0 mt-1 text-[11px] text-[var(--color-ink-3)]">{t.hint}</p>}
        {(t.options || []).length > 0 && onPick && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {t.options!.map((o) => (
              <Button key={o} variant="secondary" size="sm" onClick={() => onPick(o)}
                className="rounded-full hover:border-[var(--color-teal)] hover:text-[var(--color-teal)]">
                {o}
              </Button>
            ))}
          </div>
        )}
        {onPick && (t.options || []).length === 0 && (
          <form className="mt-2.5 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (val.trim()) { onPick(val.trim()); setVal(""); } }}>
            {t.slot_kind === "path" && onPickFile ? (
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[10px] border border-[var(--color-line-strong)] bg-white px-3 py-2 text-[12.5px] text-[var(--color-ink-2)] hover:bg-[var(--color-rail)]">
                选择文件上传
                <input type="file" accept=".csv,.txt,.xlsx,.pdf" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onPickFile(f); }} />
              </label>
            ) : null}
            <Input value={val} onChange={(e) => setVal(e.target.value)}
              type={t.slot_kind === "number" ? "number" : "text"}
              placeholder={t.slot_kind === "path" ? "或粘贴路径，如 data/uploads/PL.csv" : (t.slot_label ? `填写${t.slot_label}${t.unit ? `（${t.unit}）` : ""}` : "填写")}
              className="min-w-0 flex-1" aria-label={t.slot_label || "任务输入"} />
            <Button type="submit" variant="primary" size="md" disabled={!val.trim()}>发送</Button>
          </form>
        )}
        {(t.filled || []).length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 border-t border-[var(--color-line)] pt-2 text-[11.5px] text-[var(--color-ink-3)]">
            {t.filled!.map((f) => (
              <span key={f.key} className="after:ml-3 after:text-[var(--color-line-strong)] after:content-['·'] last:after:content-['']">
                {f.label} <span className="font-medium text-[var(--color-ink-2)]">{String(f.value)}{f.unit}</span>
              </span>
            ))}
          </div>
        )}
        </div>
      </div>
    );
  }
  if (t.status === "error") {
    return (
      <div className="rounded-[12px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3.5 py-2.5 text-[11.5px] text-[var(--color-danger)]">
        {t.task_name}：{t.error}
      </div>
    );
  }
  const d = t.deliverable;
  if (!d) return null;
  return (
    <div className="rounded-[12px] border border-[var(--color-line-strong)] bg-white p-4">
      <div className="mb-3.5 flex items-baseline gap-2">
        <span className="shrink-0 text-[11px] font-medium text-[var(--color-ink-3)]">{t.task_name}</span>
        <h3 className="m-0 text-[15.5px] font-semibold text-[var(--color-ink)]">{d.title}</h3>
        <span className="ml-auto flex shrink-0 gap-1.5">
          <Button variant="ghost" size="xs" onClick={() => navigator.clipboard?.writeText(deliverableToMarkdown(d, t.task_name)).catch(() => {})}>
            复制实验单
          </Button>
          <Button variant="secondary" size="xs"
            onClick={() => downloadMarkdown(`${d.title || "实验单"}.md`, deliverableToMarkdown(d, t.task_name))}>
            导出 .md
          </Button>
        </span>
      </div>
      <DeliverableCard d={d} onOpenPanel={onOpenPanel} />
    </div>
  );
}
