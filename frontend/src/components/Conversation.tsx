import { useState } from "react";
import { AlertTriangle, ArrowUp, CheckCircle2, ChevronDown } from "lucide-react";
import type { Deliverable, PanelId, TaskResult, ToolRun, Turn } from "../lib/types";
import { SourceChip, plotDownloads } from "./shared";
import { InlineArtifacts } from "./ResultCards";
import { ZoomableImage, plotAssetUrl } from "./ImageZoom";
import { ThinkingOrb } from "./cilo/thinking-orb/thinking-orb";
import { Beam } from "./cilo/beam/beam";

/**
 * 欢迎页按手册主线三步组织（§01 验收条件 → §12 制膜设计 → §36 筛选复验）：
 * 定标准 → 选材料 → 验证复验；每步的问题都对应一条能直接跑的流水线/工具链，
 * 而不是八个互相看不出差别的泛问题。底部证据行对应 §06「带页码的文献问答」。
 */
const WELCOME_STEPS: { step: string; desc: string; items: string[] }[] = [
  {
    step: "1 · 定标准", desc: "先定绿光达标线，再谈配方",
    items: ["绿光做到 530 nm，FWHM≤28 nm，反推配方", "按膜 PLQY≥92% 筛组合（保持率与绝对值分开看）"],
  },
  {
    step: "2 · 选材料", desc: "同批量子点，只变配体与基体",
    items: ["筛选 COC 用配体：成膜保持率优先", "油酸、油胺、TOPO 在 COC 里谁更合适？为什么"],
  },
  {
    step: "3 · 验证复验", desc: "同批成膜配对数据说话，前沿之外必复验",
    items: ["画一张 24 样筛选的帕累托图（过门才进前沿）", "看样品库四个数字：同批成膜前后配对了几批"],
  },
];
const WELCOME_EVIDENCE: string[] = [
  "查本地论文 CdSe/ZnS 核壳的 PLQY 记录，带页码和 DOI",
  "成膜后红移又掉 PLQY：列竞争解释与能推翻它们的对照实验",
  "用我的数据建模预测下一批（按批次分组防泄漏）",
];

export function Welcome({ onPick, disabled }: { onPick: (q: string) => void; disabled: boolean }) {
  const pickBtn = (q: string) => (
    <button key={q} disabled={disabled} onClick={() => onPick(q)}
      className="group flex w-full items-center justify-between gap-2 rounded-[8px] px-2 py-2 text-left text-[12.5px] leading-snug text-[var(--color-ink-2)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)] disabled:opacity-50">
      <span className="min-w-0">{q}</span>
      <ArrowUp size={12} className="shrink-0 rotate-45 text-[var(--color-ink-3)] opacity-0 transition-opacity group-hover:opacity-100" />
    </button>
  );
  return (
    <div className="mx-auto flex h-full max-w-[860px] flex-col justify-center gap-5 pb-10">
      <div>
        <p className="m-0 mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--color-teal)]">
          CdSe 量子点 · 成膜验证工作台
        </p>
        <h1 className="m-0 text-[26px] font-semibold leading-tight tracking-[-0.02em] text-[var(--color-ink)]">
          同一批绿光量子点，哪种配体＋基体最值得复验？
        </h1>
        <p className="m-0 mt-2 max-w-[640px] text-[13px] leading-relaxed text-[var(--color-ink-2)]">
          先定达标线（520–535 nm · FWHM≤28 · 膜 PLQY≥92%），再选配体与基体，最后用同批成膜前后配对数据和帕累托前沿做决定。按顺序点任意一步开始即可。
        </p>
      </div>

      <div className="grid gap-2.5 md:grid-cols-3">
        {WELCOME_STEPS.map((g) => (
          <section key={g.step} className="rounded-[14px] border border-[var(--color-line)] bg-white p-2 shadow-[0_1px_2px_rgba(24,24,27,0.03)]">
            <h2 className="m-0 px-2 pb-0.5 pt-1 text-[12px] font-semibold text-[var(--color-ink)]">{g.step}</h2>
            <p className="m-0 px-2 pb-1.5 text-[11px] leading-snug text-[var(--color-ink-3)]">{g.desc}</p>
            {g.items.map(pickBtn)}
          </section>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="px-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-ink-3)]">证据优先</span>
        {WELCOME_EVIDENCE.map((q) => (
          <button key={q} disabled={disabled} onClick={() => onPick(q)}
            className="rounded-full border border-[var(--color-line-strong)] bg-white px-3 py-1.5 text-[12px] text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] hover:text-[var(--color-teal)] disabled:opacity-50">
            {q}
          </button>
        ))}
      </div>

      <p className="m-0 text-[11px] leading-relaxed text-[var(--color-ink-3)]">
        建议顺序：先用第 1 步生成实验单 → 第 2 步筛配体 → 第 3 步用样品库与筛选图复验。所有数值带来源标记（计算/启发式/文献/模型预测），缺数据会明确列出而不补造。
      </p>
    </div>
  );
}

/**
 * 进行中的那一轮：先回显用户气泡，再显示「正在处理」。
 * orb 的 state 用 working（运行中的动画），text colour 跟随当前文字色。
 */
export function PendingTurn({ text }: { text: string }) {
  return (
    <div className="space-y-2.5">
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-[16px] rounded-br-[4px] bg-[#f4f4f5] px-3.5 py-2 text-[13px] text-[var(--color-ink)]">{text}</div>
      </div>
      <div
        aria-live="polite"
        className="relative flex items-center gap-2.5 overflow-hidden rounded-[12px] border border-[var(--color-line)] bg-white px-3 py-2.5 text-[12px] text-[var(--color-ink-3)]"
      >
        <Beam paint="halo" edge="border" shape="comet" active className="rounded-[12px]" />
        <ThinkingOrb state="working" detail="mini" paint="halo" className="size-4 shrink-0 text-[var(--color-teal)]" />
        <span>正在查询工具与知识库…</span>
      </div>
    </div>
  );
}

export function TurnView({ turn, onPick, onOpenPanel, onSelect }: {
  turn: Turn; onPick?: (v: string) => void; onOpenPanel?: (p: PanelId) => void;
  /** 点击任意一轮 → 把该轮钉到右栏「结果/证据」页（不再只认最后一轮） */
  onSelect?: (t: Turn) => void;
}) {
  return (
    <div className="space-y-2.5" onClick={() => onSelect?.(turn)} title="点击本轮：把结果钉到右侧面板">
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-[16px] rounded-br-[4px] bg-[#f4f4f5] px-3.5 py-2 text-[13px] text-[var(--color-ink)]">{turn.question}</div>
      </div>
      {turn.task && <TaskCard t={turn.task} onPick={onPick} onOpenPanel={onOpenPanel} />}
      {turn.tools.length > 0 && (
        <div className="space-y-1">
          {turn.tools.map((t) => <ToolRow key={t.id} t={t} />)}
        </div>
      )}
      <InlineArtifacts turn={turn} onOpenPanel={onOpenPanel} />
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
      <div className="flex items-center gap-2 text-[10.5px] text-[var(--color-ink-3)]">
        <span>{turn.mode === "llm" ? "LLM" : turn.mode === "task" ? "任务流程" : turn.mode === "local" ? "本地工具" : "离线"}</span>
        {turn.model && <span>· {turn.model}</span>}
        {turn.elapsedMs != null && <span>· {Math.round(turn.elapsedMs)} ms</span>}
        <button onClick={() => navigator.clipboard?.writeText(turn.answer).catch(() => {})}
          className="ml-auto rounded px-1.5 py-0.5 text-[10.5px] text-[var(--color-ink-3)] hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)]">复制</button>
      </div>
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
      <div key={`t${key}`} className="my-1 overflow-x-auto rounded-lg border border-[var(--color-line)]">
        <table className="w-full text-[12px]">
          <thead><tr className="bg-[var(--color-rail)] text-left text-[10.5px] uppercase tracking-wide text-[var(--color-ink-3)]">
            {table[0].map((c, j) => <th key={j} className="px-2.5 py-1.5 font-semibold"><Inline text={c} /></th>)}
          </tr></thead>
          <tbody>
            {table.slice(1).map((row, r) => (
              <tr key={r} className="border-t border-[var(--color-line)] odd:bg-white/60">
                {row.map((c, j) => <td key={j} className="px-2.5 py-1.5 align-top text-[var(--color-ink-2)]"><Inline text={c} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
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
  return <div className="space-y-1 text-[13.5px] leading-relaxed text-[var(--color-ink)]">{out}</div>;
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
          ? <CheckCircle2 size={13} className="shrink-0 text-[var(--color-green)]" />
          : <AlertTriangle size={13} className="shrink-0 text-[var(--color-danger)]" />}
        <span className="shrink-0 text-[11.5px] font-medium text-[var(--color-ink-2)]">{label}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--color-ink-3)]">{detail}</span>
        {t.durationMs != null && <span className="shrink-0 text-[10px] tabular-nums text-[var(--color-ink-3)]">{t.durationMs} ms</span>}
        <ChevronDown size={13} className={`shrink-0 text-[var(--color-ink-3)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="border-t border-[var(--color-line)] bg-white px-2.5 py-2">
          <div className="mb-1 flex items-center gap-1.5 text-[10px] text-[var(--color-ink-3)]">
            <span className="mono">{t.name}</span><span>· 参数</span>
          </div>
          <pre className="mono m-0 mb-2 overflow-x-auto whitespace-pre-wrap text-[10.5px] leading-relaxed text-[var(--color-ink-2)]">{t.args}</pre>
          {t.result && (
            <>
              <div className="mb-1 text-[10px] text-[var(--color-ink-3)]">输出</div>
              <pre className="mono m-0 max-h-52 overflow-auto whitespace-pre-wrap rounded bg-[var(--color-rail)] p-2 text-[10.5px] text-[var(--color-ink-2)]">{JSON.stringify(t.result, null, 2).slice(0, 4000)}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** 任务成品：实验单（image / kv / table / list / text 五种块）。 */
function DeliverableCard({ d, onOpenPanel }: { d: Deliverable; onOpenPanel?: (p: PanelId) => void }) {
  return (
    <div className="space-y-3">
      {d.sections.map((s, i) => {
        if (s.type === "image") {
          const src = plotAssetUrl(s.png || s.overlay || s.svg);
          if (!src) return null;
          const downloads = plotDownloads({ png: s.png, svg: s.svg, csv: s.csv, overlay: s.overlay });
          return (
            <div key={i}>
              <div className="mb-1 flex items-center gap-2">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-ink-2)]">{s.title}</span>
                <SourceChip s="plot_artifact" />
                {onOpenPanel && (
                  <button onClick={() => onOpenPanel("plots")} className="ml-auto rounded-[6px] px-1.5 py-0.5 text-[10.5px] text-[var(--color-teal)] transition-colors hover:bg-[var(--color-teal-soft)]">
                    在右侧面板打开
                  </button>
                )}
              </div>
              <ZoomableImage src={src} alt={s.caption || s.title} caption={s.caption} downloads={downloads} />
            </div>
          );
        }
        if (s.type === "kv") {
          return (
            <div key={i}>
              <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-ink-2)]">{s.title}</div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-[10px] bg-[var(--color-rail)]/60 px-3 py-2 text-[12px]">
                {(s.items || []).map((it: any, j: number) => (
                  <div key={j} className="flex items-baseline justify-between gap-2 border-b border-dashed border-[var(--color-line)] pb-1 last:border-0">
                    <dt className="shrink-0 text-[var(--color-ink-3)]">{it[0]}</dt>
                    <dd className="m-0 min-w-0 truncate text-right font-medium tabular-nums text-[var(--color-ink)]" title={String(it[1])}>{it[1]}</dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        }
        if (s.type === "table") {
          const isNum = (v: any) => { const t = String(v ?? "").trim(); return t === "—" || /^-?[\d][\d,]*(\.\d+)?\s*(%|nm|°C|s|Å)?$/.test(t); };
          const numericCols = (s.columns || []).map((_, j) => (s.rows || []).length > 0 && (s.rows || []).every((r) => isNum(r[j])));
          return (
            <div key={i}>
              <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-ink-2)]">{s.title}</div>
              <div className="overflow-x-auto rounded-[10px] border border-[var(--color-line)] bg-white">
                <table className="w-full border-collapse text-[11.5px]">
                  <thead>
                    <tr className="border-b border-[var(--color-line)] bg-[var(--color-rail)]/70">
                      {(s.columns || []).map((c, j) => (
                        <th key={j} className={`whitespace-nowrap px-2.5 py-1.5 font-semibold text-[var(--color-ink-2)] ${numericCols[j] ? "text-right" : "text-left"}`}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(s.rows || []).map((r, j) => (
                      <tr key={j} className={`border-b border-[var(--color-line)]/70 last:border-0 ${j === 0 ? "bg-[var(--color-teal-soft)]/40" : ""}`}>
                        {r.map((c, k) => (
                          <td key={k} title={String(c)} className={`whitespace-nowrap px-2.5 py-1.5 tabular-nums text-[var(--color-ink)] ${numericCols[k] ? "text-right" : "text-left"}`}>{c}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {s.note && <p className="m-0 mt-1 text-[10px] leading-relaxed text-[var(--color-ink-3)]">{s.note}</p>}
            </div>
          );
        }
        if (s.type === "list") {
          const warn = s.tone === "warn";
          return (
            <div key={i}>
              <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-ink-2)]">{s.title}</div>
              <ul className="m-0 space-y-1 pl-0 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">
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
            <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-ink-2)]">{s.title}</div>
            <p className="m-0 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">{s.text}</p>
          </div>
        );
      })}
      {(d.caveats || []).length > 0 && (
        <div className="space-y-1 rounded-[10px] border border-[var(--color-amber)]/25 bg-[var(--color-amber-soft)] px-3 py-2">
          {d.caveats!.map((c, i) => (
            <p key={i} className="m-0 flex gap-1.5 text-[11px] leading-relaxed text-[var(--color-amber)]">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />{c}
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

/** 任务卡：追问（缺信息）或成品。 */
function TaskCard({ t, onPick, onOpenPanel }: { t: TaskResult; onPick?: (v: string) => void; onOpenPanel?: (p: PanelId) => void }) {
  if (t.status === "need_info") {
    return (
      <div className="flex overflow-hidden rounded-[12px] border border-[var(--color-line)] bg-white shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
        {/* 左侧竖线标记「待确认」，取代胶囊徽章 */}
        <div className="w-[4px] shrink-0 bg-[var(--color-teal)]" />
        <div className="min-w-0 flex-1 px-3.5 py-3">
          <div className="mb-2 flex items-baseline gap-2 text-[10.5px]">
            <span className="font-medium text-[var(--color-ink-2)]">{t.task_name}</span>
            <span className="text-[var(--color-ink-3)]">待确认</span>
          </div>
          <p className="m-0 text-[13.5px] font-medium text-[var(--color-ink)]">{t.question}</p>
          {t.hint && <p className="m-0 mt-1 text-[11px] text-[var(--color-ink-3)]">{t.hint}</p>}
        {(t.options || []).length > 0 && onPick && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {t.options!.map((o) => (
              <button key={o} onClick={() => onPick(o)}
                className="rounded-[7px] border border-[var(--color-line-strong)] px-2.5 py-1 text-[11.5px] text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] hover:text-[var(--color-teal)]">
                {o}
              </button>
            ))}
          </div>
        )}
        {(t.filled || []).length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 border-t border-[var(--color-line)] pt-2 text-[10.5px] text-[var(--color-ink-3)]">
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
    <div className="rounded-[14px] border border-[var(--color-line)] bg-white p-4 shadow-[0_1px_3px_rgba(24,24,27,0.05)]">
      <div className="mb-3.5 flex items-center gap-2.5">
        <span className="shrink-0 rounded-[6px] bg-[var(--color-teal-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--color-teal)]">{t.task_name}</span>
        <h3 className="m-0 text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--color-ink)]">{d.title}</h3>
      </div>
      <DeliverableCard d={d} onOpenPanel={onOpenPanel} />
    </div>
  );
}
