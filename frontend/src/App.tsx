import { useEffect, useMemo, useRef, useState } from "react";
import {
  Atom, BookOpen, Beaker, FlaskConical, FolderOpen, Gauge, Hexagon, Layers, Library,
  MessageSquarePlus, Plug, Search, Settings2, Sparkles, Thermometer, Upload, X, ChevronDown,
  CheckCircle2, AlertTriangle, CircleDot, Network, FileText, BarChart3, Loader2, ArrowUp,
  PanelRight, Download, GripVertical,
} from "lucide-react";
import { api } from "./lib/api";
import { KbPanel } from "./components/KbPanel";
import { lazy, Suspense } from "react";
import { toast } from "sonner";
import { Toaster } from "./components/ui/Toaster";
import { Tip, TooltipProvider } from "./components/ui/Tooltip";
import { Button } from "./components/ui/Button";
import { Switch } from "./components/ui/Switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/Select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/Tabs";
import { PlotsPanel } from "./components/PlotsPanel";
import { CatalogPanel } from "./components/CatalogPanel";
import { AnalysisPanel } from "./components/AnalysisPanel";
import { ZoomableImage, plotAssetUrl } from "./components/ImageZoom";
import { ThinkingOrb } from "./components/cilo/thinking-orb/thinking-orb";
import { Beam } from "./components/cilo/beam/beam";

// three.js 体积大，只在真正需要 3D 时加载
const MoleculeViewer = lazy(() =>
  import("./components/MoleculeViewer").then((m) => ({ default: m.MoleculeViewer })));

/* ---------------- tiny helpers ---------------- */
type Ev = { type: string; [k: string]: any };
type ToolRun = { id: string; name: string; args: string; ok?: boolean; summary?: string; durationMs?: number; result?: any };
type Turn = {
  id: string; question: string; mode: string; answer: string; tools: ToolRun[];
  elapsedMs?: number; error?: string; at: number; model?: string; kbHits?: any[];
  task?: TaskResult;
};
type TaskResult = {
  kind: string; task: string; task_name: string; status: "need_info" | "done" | "error";
  slots?: Record<string, any>; missing?: string[]; question?: string; hint?: string;
  unit?: string; options?: string[]; optional?: boolean; filled?: { key: string; label: string; value: any; unit: string }[];
  deliverable?: Deliverable; error?: string;
};
type Deliverable = {
  kind: string; title: string; task: string; slots: Record<string, any>;
  sections: { type: string; title: string; columns?: string[]; rows?: string[][]; items?: any[];
              text?: string; note?: string; tone?: string;
              png?: string | null; svg?: string | null; csv?: string | null;
              overlay?: string | null; caption?: string | null }[];
  sources?: { type: string; detail: string }[]; caveats?: string[];
};
type Session = { id: string; title: string; turns: Turn[]; at: number };

/** 欢迎页按「用户想干什么」分组，避免八个按钮平铺成一堆看不出差别的选项。 */
const EXAMPLE_GROUPS: { label: string; items: string[] }[] = [
  { label: "定目标", items: ["做到 530 nm 的绿光", "预测配方 5 5 10 240 60 的峰位"] },
  { label: "挑材料", items: ["筛选 COC 用的配体", "油酸对 COC 的相容性怎么样"] },
  { label: "看数据", items: ["用我的数据建模，预测下一批实验", "从这篇文献抽配方"] },
  { label: "查资料", items: ["查 CdSe ligand exchange 的文献", "CdSe 和 CsPbBr3 有什么区别"] },
];

const SOURCE_META: Record<string, { label: string; cls: string }> = {
  computed_descriptor: { label: "计算", cls: "bg-teal-50 text-teal-700 border-teal-200" },
  heuristic_screening: { label: "启发式", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  literature_evidence: { label: "文献", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  patent_sample_evidence: { label: "专利样本", cls: "bg-violet-50 text-violet-700 border-violet-200" },
  model_prediction: { label: "模型", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  computed_from_spectrum: { label: "光谱计算", cls: "bg-teal-50 text-teal-700 border-teal-200" },
  evaluation_metric: { label: "评测", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  notebook_record: { label: "实验记录", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  literature_extraction: { label: "文献抽取", cls: "bg-sky-50 text-sky-700 border-sky-200" },
  domain_reference: { label: "领域参考", cls: "bg-stone-100 text-stone-600 border-stone-200" },
  comsol_mock: { label: "COMSOL mock", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  comsol_simulation: { label: "COMSOL 仿真", cls: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  geometry_construction: { label: "几何构造", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  geometry_comparison: { label: "几何对比", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  vdw_cross_section: { label: "vdW 截面", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  geometry_export: { label: "结构导出", cls: "bg-slate-100 text-slate-600 border-slate-200" },
  plot_artifact: { label: "图表产物", cls: "bg-cyan-50 text-cyan-700 border-cyan-200" },
  digitized: { label: "读图数字化", cls: "bg-orange-50 text-orange-700 border-orange-200" },
  mechanism_evidence: { label: "机理证据图", cls: "bg-teal-50 text-teal-700 border-teal-200" },
  computed_from_data: { label: "数据计算", cls: "bg-slate-100 text-slate-600 border-slate-200" },
};

function SourceChip({ s }: { s?: string }) {
  const m = s ? SOURCE_META[s] : undefined;
  if (!m) return null;
  return <span className={`inline-flex items-center rounded border px-1.5 py-px text-[10px] leading-4 ${m.cls}`}>{m.label}</span>;
}

/** 分块转 base64：直接展开大 Uint8Array 会爆调用栈（大 PDF 拖拽上传即触发）。 */
function bytesToB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(s);
}

const RIGHT_W_DEFAULT = 404;
const RIGHT_W_MIN = 320;

/** 右栏宽度上限：留出左栏与对话区最小宽度，窗口窄时不把中栏挤没。 */
function rightWidthMax(): number {
  const avail = (typeof window !== "undefined" ? window.innerWidth : 1440) - 228 - 360;
  return Math.max(420, Math.min(980, avail));
}
function clampRightWidth(w: number): number {
  return Math.round(Math.max(RIGHT_W_MIN, Math.min(rightWidthMax(), w || RIGHT_W_DEFAULT)));
}

/** 各页签的建议最小宽（图/3D/表格类页面自动加宽；文本页保持紧凑）。 */
const PANEL_MIN_WIDTH: Record<string, number> = {
  plots: 640, structure: 640, analysis: 600, catalog: 600,
  data: 560, kb: 520, literature: 520, models: 520,
  spectra: 480, notebook: 480, results: 460, evidence: 460, plugins: 440,
};

type PanelId = "results" | "evidence" | "plots" | "catalog" | "analysis" | "kb" | "models" | "data" | "structure" | "spectra" | "literature" | "notebook" | "plugins";

function plotDownloads(files?: { png?: string | null; svg?: string | null; csv?: string | null; overlay?: string | null }) {
  const out: { label: string; href: string }[] = [];
  if (files?.png) out.push({ label: "PNG", href: plotAssetUrl(files.png) });
  if (files?.svg) out.push({ label: "SVG", href: plotAssetUrl(files.svg) });
  if (files?.csv) out.push({ label: "CSV", href: plotAssetUrl(files.csv) });
  return out;
}

/* ---------------- app ---------------- */
export function App() {
  const [sessions, setSessions] = useState<Session[]>(() => {
    try {
      const raw: Session[] = JSON.parse(localStorage.getItem("cdse:sessions") || "[]");
      // 清掉历史遗留的空会话（只有默认标题、没有 turns），保留最新一个作为当前会话
      const meaningful = raw.filter((s) => (s.turns?.length ?? 0) > 0 || (s.title && s.title !== "新对话"));
      const kept = meaningful.length ? meaningful : raw.slice(0, 1);
      return kept.map((s) => (s.title === "新对话" && !s.turns?.length ? { ...s, title: "" } : s));
    } catch { return []; }
  });
  const [activeId, setActiveId] = useState<string | null>(sessions[0]?.id ?? null);
  const [status, setStatus] = useState<any>(null);
  const [plugins, setPlugins] = useState<any[]>([]);
  const [llmInfo, setLlmInfo] = useState<any>(null);
  const [model, setModel] = useState<string>(() => localStorage.getItem("cdse:model") || "");
  const [models, setModels] = useState<any[]>([]);
  const [modelsBusy, setModelsBusy] = useState(false);
  const [plugin, setPlugin] = useState<string>("");
  const [matrix, setMatrix] = useState("COC");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  // 提交后先回显用户气泡与进行中状态，否则长请求期间界面完全没反应
  const [pending, setPending] = useState<{ text: string } | null>(null);
  const [autoMode, setAutoMode] = useState(true);
  const [actions, setActions] = useState([
    { id: "discover", label: "配体发现", q: "配体发现", track: true, busy: false, last: "" },
    { id: "inverse530", label: "逆向设计 530nm", q: "我要绿光530nm，逆向设计配方", track: true, busy: false, last: "" },
    { id: "spectra", label: "批量光谱", q: "", track: false, busy: false, last: "" },
  ]);

  // 自动任务：每 30 分钟按顺序在本地运行一次（仅触发一次排队，结果进入对话流）
  useEffect(() => {
    if (!autoMode) return;
    const runOnce = async () => {
      for (const a of actions) {
        if (!a.track || a.id === "spectra") continue;
        try {
          const r = await api.local(a.q);
          setActions((prev) => prev.map((x) => (x.id === a.id ? { ...x, last: (r.answer || "").slice(0, 40) } : x)));
          const sidNow = activeIdRef.current;
          if (sidNow) {
            setSessions((prev) => prev.map((s) => (s.id === sidNow
              ? { ...s, turns: [...s.turns, { id: crypto.randomUUID(), question: a.label, mode: "local",
                  answer: r.answer || "", tools: (r.tool_results || []).map((t: any, i: number) => ({
                    id: `a${i}`, name: t.tool, args: JSON.stringify(t.arguments || {}), ok: true, result: t.result })),
                  at: Date.now() }] }
              : s)));
          }
        } catch { /* ignore auto task errors */ }
      }
    };
    const id = window.setInterval(runOnce, 30 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [autoMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const [panel, setPanel] = useState<PanelId>("results");
  // 右栏：可拖拽/键盘调宽并持久化；手动调过后不再自动覆盖（双击分隔条恢复自动）
  const [rightW, setRightW] = useState<number>(() => clampRightWidth(Number(localStorage.getItem("cdse:rightW")) || RIGHT_W_DEFAULT));
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(() => localStorage.getItem("cdse:rightCollapsed") === "1");
  const rightManualRef = useRef(false);
  const ensureRightWidth = (minW: number) => {
    if (rightManualRef.current) return;
    setRightW((w) => clampRightWidth(Math.max(w, minW)));
  };
  const openPanel = (p: PanelId) => {
    setPanel(p);
    setRightCollapsed(false);
    ensureRightWidth(PANEL_MIN_WIDTH[p] ?? RIGHT_W_DEFAULT);
  };
  const [files, setFiles] = useState<any[]>([]);
  const [skills, setSkills] = useState<any[]>([]);
  const [lastTurn, setLastTurn] = useState<Turn | null>(null);
  const [inverseTarget, setInverseTarget] = useState(530);
  const [kbStats, setKbStats] = useState<any>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // 定时任务的 effect 只依赖 autoMode，用 ref 读最新会话，避免闭包捕获旧 activeId 把结果写进已切走的会话
  const activeIdRef = useRef<string | null>(activeId);
  useEffect(() => { activeIdRef.current = activeId; }, [activeId]);

  const active = useMemo(() => sessions.find((s) => s.id === activeId) ?? null, [sessions, activeId]);

  useEffect(() => {
    api.status().then(setStatus).catch(() => {});
    api.kbStats().then(setKbStats).catch(() => {});
    api.plugins().then((r) => {
      setPlugins(r.plugins || []);
      setLlmInfo(r.llm || null);
      const first = (r.plugins || []).find((p: any) => p.provider?.resolved_key) || (r.plugins || []).find((p: any) => p.provider);
      if (first) setPlugin(first.name);
    }).catch(() => {});
    api.skills().then((r) => setSkills(r.skills || [])).catch(() => {});
    api.files().then((r) => setFiles(r.files || [])).catch(() => {});
  }, []);

  // load model list whenever the plugin changes; persist picked model
  useEffect(() => {
    if (!plugin) return;
    setModelsBusy(true);
    api.models(plugin).then((r) => {
      const rows: any[] = r.models || [];
      setModels(rows);
      const saved = localStorage.getItem("cdse:model");
      const pick = rows.find((m: any) => m.id === saved)?.id || r.defaultModel || rows[0]?.id || "";
      if (pick) setModel(pick);
    }).catch(() => setModels([])).finally(() => setModelsBusy(false));
  }, [plugin]);

  const chooseModel = (id: string) => {
    setModel(id);
    localStorage.setItem("cdse:model", id);
  };

  useEffect(() => {
    if (active && active.turns.length) setLastTurn(active.turns[active.turns.length - 1]);
  }, [activeId]);

  // 提问/回答后自动滚到底。用两帧 + 直接改 scrollTop：
  // smooth 滚动会被随后到达的 markdown 渲染打断，停在半路（实测差 400px）。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const toBottom = () => { el.scrollTop = el.scrollHeight; };
    const id = requestAnimationFrame(() => {
      toBottom();
      requestAnimationFrame(toBottom);
    });
    return () => cancelAnimationFrame(id);
  }, [pending, active?.turns.length, busy]);

  useEffect(() => {
    try {
      localStorage.setItem("cdse:sessions", JSON.stringify(sessions.slice(0, 30)));
    } catch {
      // 工具结果可能很大撑爆 localStorage（~5MB）：写失败时只留最近 5 个会话，避免静默丢全部历史
      try { localStorage.setItem("cdse:sessions", JSON.stringify(sessions.slice(0, 5))); } catch { /* 仍失败则放弃持久化 */ }
    }
  }, [sessions]);

  useEffect(() => { localStorage.setItem("cdse:rightW", String(rightW)); }, [rightW]);
  useEffect(() => { localStorage.setItem("cdse:rightCollapsed", rightCollapsed ? "1" : "0"); }, [rightCollapsed]);

  // 窗口变窄时把右栏压回可用上限，防止被挤出可视区
  useEffect(() => {
    const onResize = () => setRightW((w) => clampRightWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const persistTurn = (sessionId: string, turn: Turn) => {
    setSessions((prev) => prev.map((s) => (s.id === sessionId
      ? { ...s, at: Date.now(), turns: [...s.turns, turn] }
      : s)));
    setLastTurn(turn);
  };

  const newSession = () => {
    const id = crypto.randomUUID();
    // 空会话不写进列表：只有真正产生内容（提问/自动化）时才落库，
    // 否则连点几次「新建对话」会堆出一串同名「新对话」。
    const s: Session = { id, title: "", turns: [], at: Date.now() };
    setSessions((prev) => [s, ...prev]);
    setActiveId(id);
    setLastTurn(null);
  };

  const deleteSession = (id: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeId === id) setActiveId(null);
  };

  const ask = async (q?: string) => {
    const text = (q ?? question).trim();
    if (!text || busy) return;
    setBusy(true);
    setPending({ text });
    setQuestion("");
    let sid = activeId;
    if (!sid) {
      sid = crypto.randomUUID();
      const s: Session = { id: sid, title: text.slice(0, 22), turns: [], at: Date.now() };
      setSessions((prev) => [s, ...prev]);
      setActiveId(sid);
    } else {
      setSessions((prev) => prev.map((s) => (s.id === sid && s.turns.length === 0 ? { ...s, title: text.slice(0, 22) } : s)));
    }
    try {
      const res = await api.chat(text, plugin || undefined, model || undefined, sid);
      const tools: ToolRun[] = (res.tool_results || []).map((t: any, i: number) => {
        const evStart = (res.events || []).find((e: any) => e.type === "tool_call_start" && e.name === t.tool);
        const evEnd = (res.events || []).filter((e: any) => e.type === "tool_call_end")[i] || {};
        return { id: evStart?.callId || `t${i}`, name: t.tool, args: JSON.stringify(t.arguments || {}),
          ok: evEnd.ok !== false, summary: evEnd.summary || "", durationMs: evEnd.durationMs, result: t.result };
      });
      const turn: Turn = { id: crypto.randomUUID(), question: text, mode: res.mode || "llm",
        answer: res.answer || "", tools, elapsedMs: res.elapsed_ms, error: res.error, at: Date.now(),
        model: res.model || model, kbHits: res.kb_hits, task: res.task };
      persistTurn(sid, turn);
      // 图/建模到达时：右栏自动加宽（手动调过则尊重用户）；图同时切到「图表」页省一次点击
      const hasPlot = turn.task?.task === "plot"
        || tools.some((t) => t.name === "plot_data" || t.result?.files?.png || t.result?.files?.svg || t.result?.files?.overlay);
      const hasModel = turn.task?.task === "model_next"
        || tools.some((t) => /^model_(train|auto|predict|suggest)$/.test(t.name));
      if (hasPlot) { setRightCollapsed(false); openPanel("plots"); }
      else if (hasModel) {
        setRightCollapsed(false);
        ensureRightWidth(560);
        if (turn.task?.task === "model_next") setPanel("data");
      }
      api.status().then(setStatus).catch(() => {});
    } catch (e: any) {
      persistTurn(sid, { id: crypto.randomUUID(), question: text, mode: "llm", answer: "", tools: [],
        error: String(e?.message || e), at: Date.now() });
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  // sonner 统一管理堆叠、自动消失与 aria-live；错误走 error 变体以便区分
  const showToast = (msg: string, kind: "info" | "error" | "success" = "info") => {
    const text = String(msg);
    if (kind === "error") toast.error(text);
    else if (kind === "success") toast.success(text);
    else toast(text);
  };

  // 拖入 PDF：上传 → 规则抽取 → 自动存入知识库（待人工核对字段）
  const autoIngestPdf = async (path: string) => {
    const r = await api.litExtract(path).catch((err) => { showToast(String(err)); return null; });
    if (r) {
      await api.litSave(r).catch(() => {});
      await api.kbAddPdf(path).catch(() => {});
      setPanel("literature");
      showToast(`已抽取并加入知识库：${r.file}（置信度 ${r.confidence}）`);
      api.kbStats().then(setKbStats).catch(() => {});
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    if (f.name.endsWith(".pdf")) {
      const buf = await f.arrayBuffer();
      const b64 = bytesToB64(buf);
      const r = await api.uploadPdf(f.name, b64).catch((err) => { showToast(String(err)); return null; });
      if (r) {
        api.files().then((x) => setFiles(x.files || []));
        await autoIngestPdf(r.path);
      }
    } else if (/\.(csv|txt|xlsx)$/i.test(f.name)) {
      const r = await api.uploadSpectrum(f.name, bytesToB64(await f.arrayBuffer())).catch((err) => { showToast(String(err)); return null; });
      if (r) { setPanel("spectra"); showToast(`光谱已上传：${f.name}`); api.files().then((x) => setFiles(x.files || [])); }
    }
  };

  const statusReady = status && !status.error;

  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={200}>
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--color-canvas)] text-[var(--color-ink)]"
         onDrop={onDrop} onDragOver={(e) => e.preventDefault()}>
      {/* top bar —— 同时是自绘标题栏：整条可拖拽，控件区 no-drag */}
      <header className="titlebar flex h-14 shrink-0 items-center gap-3 border-b border-[var(--color-line)] bg-white pl-5 pr-0">
        <div className="flex items-center gap-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-[9px] bg-[var(--color-ink)] text-white"><Hexagon size={15} strokeWidth={2.2} /></span>
          <span className="text-[14px] font-semibold tracking-[-0.01em]">CdSe Research Harness</span>
        </div>
        <div className="ml-2 h-5 w-px bg-[var(--color-line)]" />
        <div className="no-drag flex items-center gap-1">
          <Tip label="模型服务商插件">
            <Select value={plugin} onValueChange={setPlugin}>
              <SelectTrigger className="max-w-[170px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {plugins.filter((p) => p.provider).map((p) => (
                  <SelectItem key={p.name} value={p.name}>
                    {p.provider.label || p.name}{p.provider.resolved_key ? "" : " (未配置)"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Tip>
          <Tip label="切换模型（与 DSH 同一 Trae 渠道）">
            <Select value={model} onValueChange={chooseModel}>
              <SelectTrigger className="max-w-[250px] font-medium text-[var(--color-ink)]">
                <SelectValue placeholder={modelsBusy ? "加载模型…" : "无可用模型"} />
              </SelectTrigger>
              <SelectContent>
                {models.length === 0 && model && <SelectItem value={model}>{model}</SelectItem>}
                {models.map((m) => (
                  <SelectItem key={m.id} value={m.id}>{m.name || m.id}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Tip>
          <Tip label="目标基质">
            <Select value={matrix} onValueChange={setMatrix}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["COC", "COP", "PMMA", "PDMS_silicone", "aqueous", "toluene"].map((m) => (
                  <SelectItem key={m} value={m}>{m}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Tip>
        </div>
        <div className="ml-auto flex items-center gap-4 text-[11.5px] text-[var(--color-ink-3)]">
          <Tip label={llmInfo ? `${llmInfo.provider} · ${model || llmInfo.model}` : "模型未配置"}>
            <span className="inline-flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${llmInfo?.configured ? "bg-[var(--color-green)]" : "bg-[var(--color-danger)]"}`} />
              {llmInfo?.configured ? "模型已连接" : "模型未配置"}
            </span>
          </Tip>
          <Tip label="知识库文档数">
            <span className="inline-flex items-center gap-1.5"><Library size={12.5} /> {kbStats?.n_docs ?? status?.kb?.n_docs ?? "…"}</span>
          </Tip>
          <Tip label="实验批次">
            <span className="inline-flex items-center gap-1.5"><Beaker size={12.5} /> {status?.notebook?.batches ?? 0}</span>
          </Tip>
          <Tip label={rightCollapsed ? "展开右侧材料面板" : "收起右侧材料面板（给对话腾宽）"}>
            <button onClick={() => setRightCollapsed((v) => !v)} aria-label="切换右侧面板"
              className="no-drag grid h-7 w-7 place-items-center rounded-[7px] text-[var(--color-ink-3)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)]">
              <PanelRight size={14} />
            </button>
          </Tip>
        </div>
        <WindowControls />
      </header>

      <div className="flex min-h-0 flex-1">
        {/* left rail */}
        <aside className="flex w-[228px] shrink-0 flex-col border-r border-[var(--color-line)] bg-white">
          <div className="p-3">
            <button onClick={newSession}
              className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--color-ink)] px-3 py-2 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90">
              <MessageSquarePlus size={14} /> 新建对话
            </button>
          </div>
          <div className="px-4 pb-1 text-[10.5px] font-medium tracking-[0.06em] text-[var(--color-ink-3)]">会话</div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {sessions.filter((s) => s.title || s.turns.length > 0).length === 0 && (
              <div className="px-2.5 py-3 text-[12px] leading-relaxed text-[var(--color-ink-3)]">还没有对话</div>
            )}
            {sessions.filter((s) => s.title || s.turns.length > 0 || s.id === activeId).map((s) => (
              <div key={s.id}
                className={`group mb-0.5 flex cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-[7px] text-[12.5px] transition-colors ${s.id === activeId ? "bg-[var(--color-teal-soft)] text-[var(--color-ink)]" : "text-[var(--color-ink-2)] hover:bg-[#f4f4f5]"}`}
                onClick={() => { setActiveId(s.id); setLastTurn(s.turns[s.turns.length - 1] ?? null); }}>
                <span className="min-w-0 flex-1 truncate">{s.title || "新对话"}</span>
                <button className="hidden text-[var(--color-ink-3)] hover:text-[var(--color-danger)] group-hover:inline"
                  onClick={(e) => { e.stopPropagation(); deleteSession(s.id); }} aria-label="删除会话"><X size={12} /></button>
              </div>
            ))}
          </div>

          <div className="border-t border-[var(--color-line)] p-3">
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="text-[10.5px] font-medium tracking-[0.06em] text-[var(--color-ink-3)]">本地自动化</span>
              <Tip label={autoMode ? "每 30 分钟自动跑一次" : "已关闭定时任务"}>
                <Switch checked={autoMode} onCheckedChange={setAutoMode} aria-label="本地自动化定时开关" />
              </Tip>
            </div>
            <div className="space-y-0.5">
              {actions.map((a) => (
                <button key={a.id}
                  onClick={async () => {
                    if (a.busy) return;
                    if (a.id === "spectra") { setPanel("spectra"); return; }
                    setActions((prev) => prev.map((x) => (x.id === a.id ? { ...x, busy: true } : x)));
                    try {
                      const r = await api.local(a.q);
                      setActions((prev) => prev.map((x) => (x.id === a.id ? { ...x, busy: false } : x)));
                      let sid = activeId;
                      if (!sid) { sid = crypto.randomUUID(); setSessions((p) => [{ id: sid!, title: a.label, turns: [], at: Date.now() }, ...p]); setActiveId(sid); }
                      const turn = { id: crypto.randomUUID(), question: a.label, mode: "local", answer: r.answer || "", tools: (r.tool_results || []).map((t: any, i: number) => ({ id: `a${i}`, name: t.tool, args: JSON.stringify(t.arguments || {}), ok: true, result: t.result })), at: Date.now() };
                      setSessions((prev) => prev.map((s) => s.id === sid ? { ...s, turns: [...s.turns, turn] } : s));
                      setLastTurn(turn);
                    } catch (e: any) { showToast(String(e?.message || e)); setActions((prev) => prev.map((x) => (x.id === a.id ? { ...x, busy: false } : x))); }
                  }}
                  className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-1.5 text-[12px] text-[var(--color-ink-2)] transition-colors hover:bg-[#f4f4f5] hover:text-[var(--color-ink)] disabled:opacity-50" disabled={a.busy}>
                  <span className="truncate">{a.label}</span>
                  {a.busy ? <Loader2 size={11} className="animate-spin text-[var(--color-teal)]" /> : <ChevronDown size={11} className="-rotate-90 text-[var(--color-ink-3)]" />}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-[var(--color-line)] p-3">
            <div className="mb-1.5 px-1 text-[10.5px] font-medium tracking-[0.06em] text-[var(--color-ink-3)]">数据</div>
            <dl className="space-y-1 px-1 text-[11px]">
              <Row k="知识库" v={kbStats?.n_docs != null ? `${kbStats.n_docs} 篇` : "—"} />
              <Row k="文献语料" v={status?.evidence ? `${status.evidence.rows} 行` : "—"} />
              <Row k="专利样本" v={status?.patents ? `${status.patents.n_sample} 件` : "—"} />
              <Row k="实验批次" v={status?.notebook ? `${status.notebook.batches}` : "—"} />
              <Row k="工具 / 技能" v={`${status?.tools?.length ?? "—"} / ${skills.length}`} />
            </dl>
          </div>
        </aside>

        {/* center */}
        <main className="flex min-w-0 flex-1 flex-col bg-white">
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
            {(!active || active.turns.length === 0) && !pending ? (
              <Welcome onPick={(q) => ask(q)} disabled={busy} />
            ) : (
              <div className="mx-auto max-w-[760px] space-y-7 pb-4">
                {(active?.turns || []).map((t) => <TurnView key={t.id} turn={t} onPick={(v) => ask(v)} onOpenPanel={openPanel} />)}
                {pending && <PendingTurn text={pending.text} />}
              </div>
            )}
          </div>

          {/* composer */}
          <div className="shrink-0 px-6 pb-4 pt-1">
            <div className="mx-auto max-w-[760px]">
              <div className="flex items-end gap-2 rounded-[16px] border border-[var(--color-line-strong)] bg-white p-2 shadow-[0_2px_10px_rgba(24,24,27,0.04)] focus-within:border-[#c7d2fe] focus-within:shadow-[0_2px_14px_rgba(79,70,229,0.08)]">
                <textarea ref={inputRef} value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    // Enter 发送；IME 组字期间（isComposing 或 keyCode 229）不提交
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault();
                      ask();
                    }
                  }}
                  placeholder="输入问题，例如：分析油酸对 COC 的相容性"
                  className="field-sizing-content min-h-[44px] max-h-40 flex-1 resize-none bg-transparent px-2 py-2 text-[13.5px] leading-[1.5] outline-none placeholder:text-[var(--color-ink-3)]" />
                <button onClick={() => ask()} disabled={busy || !question.trim()}
                  className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[var(--color-ink)] text-white transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-25" aria-label="发送">
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <ArrowUp size={15} strokeWidth={2.2} />}
                </button>
              </div>
              <div className="mt-2 flex items-center justify-between px-1 text-[10.5px] text-[var(--color-ink-3)]">
                <span>Enter 发送 · Shift+Enter 换行 · 拖入 PDF 入库</span>
                <span>{model || "未选模型"} · Trae 积分</span>
              </div>
            </div>
          </div>
        </main>

        {/* right panel resize handle：拖拽调宽（双击复位自动模式），键盘 ←/→，Home 复位 */}
        {!rightCollapsed && (
          <div role="separator" aria-orientation="vertical" aria-label="调整右侧面板宽度" aria-valuemin={RIGHT_W_MIN}
            aria-valuemax={rightWidthMax()} aria-valuenow={rightW} tabIndex={0}
            title="拖拽调整右侧面板宽度（双击或 Home 复位；自动加宽在新图/建模到达时生效）"
            className="group/handle relative z-10 w-[7px] shrink-0 cursor-col-resize self-stretch outline-none"
            onPointerDown={(e) => {
              e.preventDefault();
              const startX = e.clientX;
              const startW = rightW;
              rightManualRef.current = true;
              const move = (ev: PointerEvent) => setRightW(clampRightWidth(startW + (startX - ev.clientX)));
              const up = () => {
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", up);
                document.body.style.cursor = "";
                document.body.style.userSelect = "";
              };
              document.body.style.cursor = "col-resize";
              document.body.style.userSelect = "none";
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
            }}
            onDoubleClick={() => { rightManualRef.current = false; setRightW(clampRightWidth(Math.max(RIGHT_W_DEFAULT, PANEL_MIN_WIDTH[panel] ?? 0))); }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 48 : 16;
              if (e.key === "ArrowLeft") { e.preventDefault(); rightManualRef.current = true; setRightW((w) => clampRightWidth(w + step)); }
              else if (e.key === "ArrowRight") { e.preventDefault(); rightManualRef.current = true; setRightW((w) => clampRightWidth(w - step)); }
              else if (e.key === "Home") { e.preventDefault(); rightManualRef.current = false; setRightW(clampRightWidth(RIGHT_W_DEFAULT)); }
            }}
          >
            <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[var(--color-line)] transition-colors group-hover/handle:bg-[var(--color-teal)] group-focus-visible/handle:bg-[var(--color-teal)]" />
            <span className="absolute left-1/2 top-1/2 grid h-8 w-[14px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-[var(--color-line)] bg-white text-[var(--color-ink-3)] opacity-0 shadow-sm transition-opacity group-hover/handle:opacity-100">
              <GripVertical size={10} />
            </span>
          </div>
        )}

        {/* right material panel */}
        {rightCollapsed ? (
          <div className="flex w-[36px] shrink-0 flex-col items-center border-l border-[var(--color-line)] bg-white py-2">
            <Tip label="展开右侧材料面板">
              <button onClick={() => setRightCollapsed(false)} aria-label="展开右侧面板"
                className="grid h-7 w-7 place-items-center rounded-[7px] text-[var(--color-ink-3)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)]">
                <PanelRight size={14} />
              </button>
            </Tip>
          </div>
        ) : (
        <aside style={{ width: rightW }} className="flex shrink-0 flex-col bg-white">
          <Tabs value={panel} onValueChange={(v) => openPanel(v as PanelId)} className="flex min-h-0 flex-1 flex-col">
            <TabsList className="h-12 shrink-0 flex-nowrap items-end overflow-x-auto pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="材料面板页签">
              {([
                ["results", "结果"],
                ["evidence", "证据"],
                ["plots", "图表"],
                ["catalog", "样品"],
                ["analysis", "分析"],
                ["kb", "知识库"],
                ["models", "模型"],
                ["data", "数据"],
                ["structure", "结构"],
                ["spectra", "光谱"],
                ["literature", "文献"],
                ["notebook", "批次"],
                ["plugins", "插件"],
              ] as const).map(([id, label]) => (
                <TabsTrigger key={id} value={id}>{label}</TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value="results"><ResultsPanel turn={lastTurn} /></TabsContent>
            <TabsContent value="evidence"><EvidencePanel turn={lastTurn} /></TabsContent>
            <TabsContent value="plots"><PlotsPanel showToast={showToast} /></TabsContent>
            <TabsContent value="catalog"><CatalogPanel showToast={showToast} /></TabsContent>
            <TabsContent value="analysis"><AnalysisPanel showToast={showToast} /></TabsContent>
            <TabsContent value="kb">
              <KbPanel kbStats={kbStats} onRefresh={() => api.kbStats().then(setKbStats).catch(() => {})} showToast={showToast} />
            </TabsContent>
            <TabsContent value="models">
              <ModelsPanel status={status} target={inverseTarget} setTarget={setInverseTarget} onDone={(turn) => {
                ensureRightWidth(520);
                setLastTurn(turn);
                if (activeId) setSessions((prev) => prev.map((s) => s.id === activeId ? { ...s, turns: [...s.turns, turn] } : s));
              }} />
            </TabsContent>
            <TabsContent value="data">
              <ModelingPanel showToast={showToast} onDone={(turn) => {
                ensureRightWidth(560);
                setLastTurn(turn);
                if (activeId) setSessions((prev) => prev.map((s) => s.id === activeId ? { ...s, turns: [...s.turns, turn] } : s));
              }} />
            </TabsContent>
            <TabsContent value="structure"><StructurePanel showToast={showToast} /></TabsContent>
            <TabsContent value="spectra"><SpectraPanel files={files} showToast={showToast} /></TabsContent>
            <TabsContent value="literature"><LiteraturePanel files={files} plugins={plugins} showToast={showToast} /></TabsContent>
            <TabsContent value="notebook"><NotebookPanel showToast={showToast} /></TabsContent>
            <TabsContent value="plugins"><PluginsPanel plugins={plugins} status={status} /></TabsContent>
          </Tabs>
        </aside>
        )}
      </div>
      <Toaster />
      {!statusReady && (
        <div className="fixed bottom-5 right-5 text-[11px] text-[var(--color-danger)]">后端状态读取失败</div>
      )}
    </div>
    </TooltipProvider>
  );
}

/** 自绘窗口按钮（无边框窗口）。非 Electron 环境下自动不渲染。 */
function WindowControls() {
  const bridge = (window as any).cdse;
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!bridge?.onState) return;
    return bridge.onState((s: any) => setMaximized(!!s.maximized));
  }, [bridge]);
  if (!bridge?.minimize) return null;
  const btn = "no-drag grid h-14 w-12 place-items-center text-[var(--color-ink-3)] transition-colors hover:bg-[#f4f4f5] hover:text-[var(--color-ink)]";
  return (
    <div className="no-drag ml-1 flex items-stretch self-stretch">
      <button onClick={() => bridge.minimize()} className={btn} aria-label="最小化" title="最小化">
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" stroke="currentColor" strokeWidth="1" /></svg>
      </button>
      <button onClick={() => bridge.toggleMaximize()} className={btn}
        aria-label={maximized ? "还原" : "最大化"} title={maximized ? "还原" : "最大化"}>
        {maximized ? (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect x="0.5" y="2.5" width="7" height="7" fill="none" stroke="currentColor" strokeWidth="1" />
            <path d="M2.5 2.5V0.5h7v7h-2" fill="none" stroke="currentColor" strokeWidth="1" />
          </svg>
        ) : (
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1" />
          </svg>
        )}
      </button>
      <button onClick={() => bridge.close()} className={`${btn} hover:!bg-[var(--color-danger)] hover:!text-white`}
        aria-label="关闭" title="关闭">
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" strokeWidth="1" />
        </svg>
      </button>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-[var(--color-ink-3)]">{k}</dt>
      <dd className="truncate font-medium text-[var(--color-ink-2)]" title={v}>{v}</dd>
    </div>
  );
}

function Welcome({ onPick, disabled }: { onPick: (q: string) => void; disabled: boolean }) {
  return (
    <div className="mx-auto flex h-full max-w-[700px] flex-col justify-center gap-6 pb-14">
      <h1 className="m-0 text-[27px] font-semibold tracking-[-0.025em] text-[var(--color-ink)]">今天想研究点什么？</h1>
      <div className="grid grid-cols-2 gap-2.5">
        {EXAMPLE_GROUPS.map((g) => (
          <section key={g.label} className="rounded-[12px] border border-[var(--color-line)] bg-white p-1.5">
            <h2 className="m-0 px-1.5 pb-1 pt-0.5 text-[10.5px] font-medium tracking-[0.04em] text-[var(--color-ink-3)]">{g.label}</h2>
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

/**
 * 进行中的那一轮：先回显用户气泡，再显示「正在处理」。
 * orb 的 state 用 working（运行中的动画），text colour 跟随当前文字色。
 */
function PendingTurn({ text }: { text: string }) {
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

/** 工具产物卡：图（plot_data/digitize/mechanism）与建模结果直接显示在对话里，不必去右栏翻。 */
function PlotToolCard({ t, onOpenPanel }: { t: ToolRun; onOpenPanel?: (p: PanelId) => void }) {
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
            <a key={d.label} href={d.href} download title={`下载 ${d.label}`}
              className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--color-line-strong)] px-1.5 py-0.5 text-[10.5px] text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-teal)] hover:text-[var(--color-teal)]">
              <Download size={10} />{d.label}
            </a>
          ))}
          {onOpenPanel && (
            <button onClick={() => onOpenPanel(isAnalysis ? "analysis" : "plots")}
              className="rounded-[6px] px-1.5 py-0.5 text-[10.5px] text-[var(--color-teal)] transition-colors hover:bg-[var(--color-teal-soft)]">
              在右侧面板打开
            </button>
          )}
        </span>
      </div>
      <div className="p-3.5">
        <ZoomableImage src={src} alt={r.caption || title} caption={r.caption} downloads={downloads} />
        {(r.warnings || []).slice(0, 2).map((w: string, i: number) => (
          <p key={i} className="m-0 mt-2 text-[10.5px] leading-relaxed text-[var(--color-amber)]">{w}</p>
        ))}
      </div>
    </div>
  );
}

function InlineArtifacts({ turn, onOpenPanel }: { turn: Turn; onOpenPanel?: (p: PanelId) => void }) {
  const plots = turn.tools.filter((t) => t.ok !== false && (t.result?.files?.png || t.result?.files?.svg || t.result?.files?.overlay));
  const models = turn.tools.filter((t) => t.ok !== false && !t.result?.error
    && (/^model_(train|auto)$/.test(t.name) || /^model_(predict|suggest)$/.test(t.name)));
  if (!plots.length && !models.length) return null;
  return (
    <div className="space-y-2.5">
      {plots.map((t) => <PlotToolCard key={`p-${t.id}`} t={t} onOpenPanel={onOpenPanel} />)}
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

function TurnView({ turn, onPick, onOpenPanel }: { turn: Turn; onPick?: (v: string) => void; onOpenPanel?: (p: PanelId) => void }) {
  return (
    <div className="space-y-2.5">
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

function ResultsPanel({ turn }: { turn: Turn | null }) {
  if (!turn) return <Empty icon={Layers} text="提问后这里会显示结构化结果卡" />;
  const tr = turn.tools[0]?.result;
  return (
    <div className="space-y-3">
      <h3 className="m-0 text-[13px] font-semibold">最近一次结果</h3>
      {turn.tools.map((t) => {
        const r = t.result || {};
        if (/analyze_ligand|ligand_card/.test(t.name)) return <LigandResult key={t.id} r={r} />;
        if (/recommend_ligands/.test(t.name)) return <RankingResult key={t.id} r={r} />;
        if (/inverse_design/.test(t.name)) return <InverseResult key={t.id} r={r} />;
        if (/predict_recipe/.test(t.name)) return <PredictResult key={t.id} r={r} />;
        if (/material_info/.test(t.name)) return <MaterialResult key={t.id} r={r} />;
        if (/spectra_fit/.test(t.name)) return <SpectraResult key={t.id} r={r} />;
        if (/brus_size/.test(t.name)) return <BrusResult key={t.id} r={r} />;
        if (/evaluate_recipe_model/.test(t.name)) return <EvalResult key={t.id} r={r} />;
        if (/literature_extract/.test(t.name)) return <ExtractResult key={t.id} r={r} />;
        if (/^model_(train|auto)$/.test(t.name)) return <ModelResult key={t.id} r={r} />;
        if (/^model_(predict|suggest)$/.test(t.name)) return <ModelPredictResult key={t.id} r={r} />;
        if ((t.name === "plot_data" || t.name === "digitize_trace" || t.name === "mechanism_diagram") && (r.files?.png || r.files?.svg || r.files?.overlay))
          return <PlotToolCard key={t.id} t={t} />;
        return null;
      })}
      {turn.tools.every((t) => !/(analyze_ligand|ligand_card|recommend_ligands|inverse_design|predict_recipe|material_info|spectra_fit|brus_size|evaluate_recipe_model|^model_|plot_data|digitize_trace|mechanism_diagram)/.test(t.name)) && tr ? (
        <pre className="mono max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--color-line)] bg-white p-2.5 text-[10.5px]">{JSON.stringify(tr, null, 2).slice(0, 3000)}</pre>
      ) : null}
    </div>
  );
}

function Empty({ icon: Icon, text }: { icon: any; text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--color-rail)] text-[var(--color-ink-3)]">
        <Icon size={19} strokeWidth={1.5} />
      </span>
      <span className="max-w-[240px] text-[11.5px] leading-relaxed text-[var(--color-ink-3)]">{text}</span>
    </div>
  );
}

function Card({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-canvas)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--color-line)] px-3.5 py-2.5">
        <h3 className="m-0 text-[12px] font-semibold text-[var(--color-ink-2)]">{title}</h3>
        {right}
      </div>
      <div className="p-3.5">{children}</div>
    </section>
  );
}

/** 配体 3D：按需拉取坐标，展示球棍模型 + 表面摆放。 */
function Ligand3D({ smiles, headgroup }: { smiles?: string; headgroup?: string }) {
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
    if (!smiles) return;
    setBusy(true); setErr(null); setData(null);
    const url = mode === "ligand"
      ? `/api/struct/ligand3d?smiles=${encodeURIComponent(smiles)}`
      : `/api/struct/surface?smiles=${encodeURIComponent(smiles)}&headgroup=${encodeURIComponent(headgroup || "carboxylate")}&n=${nLig}&tilt=${tilt}&radius=${radius}&shell=${shell}&shell_material=${encodeURIComponent(shellMat)}`;
    fetch(url).then((r) => r.json())
      .then((d) => { if (d.ok) setData(d); else setErr(d.error || "3D 生成失败"); })
      .catch((e) => setErr(String(e?.message || e)))
      .finally(() => setBusy(false));
  }, [smiles, headgroup, mode, nLig, tilt, radius, shell, shellMat]);

  if (!smiles) return null;
  return (
    <div className="mt-3 border-t border-[var(--color-line)] pt-2.5">
      <div className="mb-2 flex items-center gap-1">
        {([["ligand", "配体 3D"], ["surface", "表面包覆"]] as const).map(([id, label]) => (
          <button key={id} onClick={() => setMode(id)}
            className={`rounded-[7px] px-2 py-1 text-[11px] transition-colors ${mode === id
              ? "bg-[var(--color-teal-soft)] font-medium text-[var(--color-teal)]"
              : "text-[var(--color-ink-3)] hover:bg-[var(--color-rail)] hover:text-[var(--color-ink-2)]"}`}>
            {label}
          </button>
        ))}
        {data?.method && <span className="ml-auto text-[9.5px] text-[var(--color-ink-3)]">{data.method}</span>}
      </div>
      {mode === "surface" && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[var(--color-ink-3)]">
          <label className="flex items-center gap-1.5">
            配体数
            <input type="range" min={2} max={16} step={1} value={nLig}
              onChange={(e) => setNLig(Number(e.target.value))} className="w-16 accent-[var(--color-teal)]" />
            <span className="w-4 tabular-nums text-[var(--color-ink-2)]">{nLig}</span>
          </label>
          <label className="flex items-center gap-1.5">
            倾角
            <input type="range" min={0} max={90} step={5} value={tilt}
              onChange={(e) => setTilt(Number(e.target.value))} className="w-16 accent-[var(--color-teal)]" />
            <span className="w-7 tabular-nums text-[var(--color-ink-2)]">{tilt}°</span>
          </label>
          <label className="flex items-center gap-1.5">
            核半径
            <input type="range" min={10} max={50} step={1} value={radius}
              onChange={(e) => setRadius(Number(e.target.value))} className="w-16 accent-[var(--color-teal)]" />
            <span className="w-8 tabular-nums text-[var(--color-ink-2)]">{radius} Å</span>
          </label>
          <label className="flex items-center gap-1.5">
            壳厚
            <input type="range" min={0} max={12} step={1} value={shell}
              onChange={(e) => setShell(Number(e.target.value))} className="w-16 accent-[var(--color-teal)]" />
            <span className="w-7 tabular-nums text-[var(--color-ink-2)]">{shell} Å</span>
          </label>
          <select value={shellMat} onChange={(e) => setShellMat(e.target.value)}
            className="rounded-[6px] border border-[var(--color-line-strong)] bg-white px-1.5 py-0.5 text-[10.5px] text-[var(--color-ink-2)]">
            {["ZnS", "CdS", "ZnSe"].map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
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
    </div>
  );
}

function LigandResult({ r }: { r: any }) {
  const d = r.descriptor || {}; const c = r.compatibility || {};
  return (
    <Card title={d.chinese_name || d.canonical || "配体分析"} right={<SourceChip s="heuristic_screening" />}>
      <div className="mb-3 flex items-end gap-3">
        <div className="text-[30px] font-semibold leading-none text-[var(--color-teal)]">{c.score ?? "—"}<span className="ml-0.5 text-[12px] font-normal text-[var(--color-ink-3)]">/100</span></div>
        <div className="flex-1">
          <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--color-line)]">
            <div className="h-full rounded bg-[var(--color-teal)]" style={{ width: `${c.score ?? 0}%` }} />
          </div>
          <div className="mt-1 text-[10.5px] text-[var(--color-ink-3)]">{c.matrix} 初筛 · {c.grade} 级 · 非实测性能</div>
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
          className="mono block truncate text-[10.5px] text-[var(--color-teal)] hover:underline">{e.doi}</a>
      ))}
      <Ligand3D smiles={d.smiles} headgroup={d.headgroup} />
    </Card>
  );
}

function RankingResult({ r }: { r: any }) {
  const rows = r.ranking || [];
  return (
    <Card title={`${r.matrix || "COC"} 相容性初筛排序`} right={<SourceChip s="heuristic_screening" />}>
      <div className="space-y-1.5">
        {rows.map((x: any, i: number) => (
          <div key={i} className="flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-[12px]">
            <span className="w-4 text-center text-[10px] font-semibold text-[var(--color-ink-3)]">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate font-medium">{x.candidate}</span>
            <div className="h-1.5 w-16 overflow-hidden rounded bg-[var(--color-line)]">
              <div className="h-full rounded bg-[var(--color-teal)]" style={{ width: `${x.score ?? 0}%` }} />
            </div>
            <span className="w-8 text-right text-[11px] font-semibold text-[var(--color-teal)]">{x.score ?? "—"}</span>
            <span className="w-4 text-center text-[10px] text-[var(--color-ink-3)]">{x.grade}</span>
          </div>
        ))}
      </div>
      {r.disclaimer && <p className="m-0 mt-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">{r.disclaimer}</p>}
    </Card>
  );
}

function InverseResult({ r }: { r: any }) {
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
      {r.note && <p className="m-0 mt-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">{r.note}</p>}
    </Card>
  );
}

function PredictResult({ r }: { r: any }) {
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
        <div key={i} className="mt-2 flex gap-1.5 text-[10.5px] leading-relaxed text-[var(--color-amber)]"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{w}</div>
      ))}
    </Card>
  );
}

function MaterialResult({ r }: { r: any }) {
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

function SpectraResult({ r }: { r: any }) {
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
      <div className="text-[10px] uppercase tracking-wide text-[var(--color-ink-3)]">{label}</div>
      <div className="mt-0.5 text-[15px] font-semibold text-[var(--color-teal)]">{value}</div>
    </div>
  );
}

function ModelResult({ r }: { r: any }) {
  const isAuto = !!r.best_model_id;
  const met = r.metrics?.cv || r.metrics?.holdout || {};
  return (
    <Card title={isAuto ? `自动建模 · ${r.target}` : `模型训练 · ${r.target}`} right={<SourceChip s="model_prediction" />}>
      <div className="mono text-[10.5px] text-[var(--color-ink-3)]">{isAuto ? r.best_model_id : r.model_id} · {isAuto ? r.best_model_type : r.model_type}</div>
      {isAuto ? (
        <div className="mt-2 space-y-1">
          {(r.results || []).map((x: any) => (
            <div key={x.model_type} className="flex justify-between rounded-md bg-white px-2 py-1 text-[11px]">
              <span className="font-medium">{x.model_type}</span>
              <span className="text-[var(--color-ink-3)]">
                {x.error ? `失败：${x.error}` : `RMSE ${(x.metrics?.cv || x.metrics?.holdout || {}).rmse} · n=${x.n_rows_used}`}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-2 grid grid-cols-3 gap-1.5">
          <Stat label="CV R²" value={String(met.r2 ?? "—")} />
          <Stat label="RMSE" value={String(met.rmse ?? "—")} />
          <Stat label="MAE" value={String(met.mae ?? "—")} />
        </div>
      )}
      {(r.feature_importance || []).length > 0 && (
        <dl className="mt-2 space-y-1 text-[11px]">
          {r.feature_importance.slice(0, 4).map((x: any) => (
            <Row key={x.feature} k={x.feature} v={`${(x.importance * 100).toFixed(0)}%`} />
          ))}
        </dl>
      )}
      {(r.warnings || []).slice(0, 2).map((w: string, i: number) => (
        <p key={i} className="m-0 mt-1.5 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
      ))}
    </Card>
  );
}

function ModelPredictResult({ r }: { r: any }) {
  if (r.candidates) {
    return (
      <Card title="下一批实验建议" right={<SourceChip s="model_prediction" />}>
        <div className="space-y-1">
          {(r.candidates || []).map((c: any, i: number) => (
            <div key={i} className="rounded-md bg-white px-2 py-1.5 text-[10.5px]">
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
      <div className="text-[24px] font-semibold text-[var(--color-teal)]">
        {p.mean ?? "—"}<span className="ml-1 text-[12px] font-normal text-[var(--color-ink-3)]">± {p.std}</span>
      </div>
      <div className="mt-1 text-[10.5px] text-[var(--color-ink-3)]">95% 近似区间 {p.interval_approx_95?.join(" ~ ")} · n={r.n_train}</div>
      {(r.warnings || []).map((w: string, i: number) => (
        <p key={i} className="m-0 mt-1.5 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
      ))}
    </Card>
  );
}

function BrusResult({ r }: { r: any }) {
  const p = r.parameters || {};
  return (
    <Card title="Brus 方程粒径估计" right={<SourceChip s="computed_from_spectrum" />}>
      <div className="text-[24px] font-semibold text-[var(--color-teal)]">{r.diameter_nm ?? "—"}<span className="ml-1 text-[12px] font-normal text-[var(--color-ink-3)]">nm</span></div>
      <dl className="mt-2 space-y-1 text-[11px]">
        <Row k="输入 1S 峰" v={`${r.input_peak_nm} nm`} />
        <Row k="me / mh / ε" v={`${p.me} / ${p.mh} / ${p.eps}`} />
        <Row k="体相带隙" v={`${p.bulk_gap_ev} eV`} />
      </dl>
      {r.note && <p className="m-0 mt-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">{r.note}</p>}
    </Card>
  );
}

function EvalResult({ r }: { r: any }) {
  const t = r.targets || {};
  return (
    <Card title="配方模型评测" right={<SourceChip s="evaluation_metric" />}>
      <div className="mb-2 text-[10.5px] text-[var(--color-ink-3)]">{r.dataset}</div>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Peak MAE" value={`${t.Peak_nm?.mae ?? "—"} nm`} />
        <Stat label="FWHM MAE" value={`${t.FWHM_nm?.mae ?? "—"} nm`} />
      </div>
    </Card>
  );
}

function ExtractResult({ r }: { r: any }) {
  const e = r.extracted || {};
  return (
    <Card title={`文献抽取 · ${r.file || ""}`} right={<SourceChip s="literature_extraction" />}>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]">
        {Object.entries(e).filter(([k]) => k !== "evidence").map(([k, v]) => (
          <Row key={k} k={k} v={Array.isArray(v) ? (v.length ? v.join(",") : "—") : v == null ? "—" : String(v)} />
        ))}
      </dl>
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[10.5px] text-[var(--color-ink-3)]">置信度 {r.confidence} · {r.status}</span>
        <span className="rounded border border-[var(--color-amber)]/40 bg-[var(--color-amber-soft)] px-1.5 py-0.5 text-[10px] text-[var(--color-amber)]">待人工确认</span>
      </div>
      {(r.evidence || []).slice(0, 3).map((x: any, i: number) => (
        <div key={i} className="mt-1.5 rounded bg-white px-2 py-1.5 text-[10.5px] text-[var(--color-ink-2)]">
          <span className="mono text-[var(--color-ink-3)]">p.{x.page} · {x.field}</span> — {String(x.text || "").slice(0, 140)}
        </div>
      ))}
    </Card>
  );
}

function EvidencePanel({ turn }: { turn: Turn | null }) {
  const rows: any[] = [];
  (turn?.tools || []).forEach((t) => {
    const r = t.result || {};
    const list = r.evidence?.results || r.results || r.patent_hits?.results || [];
    list.forEach((x: any) => rows.push({ ...x, _tool: t.name }));
  });
  if (rows.length === 0) return <Empty icon={BookOpen} text="最近一次回答没有文献/专利命中；问「查 CdSe ligand exchange 文献」试试" />;
  return (
    <div className="space-y-2.5">
      <h3 className="m-0 text-[13px] font-semibold">证据（标题+摘要级，须回原文）</h3>
      {rows.map((e, i) => (
        <div key={i} className="rounded-lg border border-[var(--color-line)] bg-[var(--color-canvas)] p-2.5">
          <div className="mb-1 flex items-center gap-1.5">
            <SourceChip s={e._tool === "search_patents" ? "patent_sample_evidence" : "literature_evidence"} />
            <span className="text-[10px] text-[var(--color-ink-3)]">{e.year || e.priority_date || ""}</span>
          </div>
          <div className="text-[12px] font-medium leading-snug text-[var(--color-ink)]">{e.title || e.publication_number}</div>
          {(e.doi || e.paper_id) && (
            e.doi ? <a className="mono text-[10.5px] text-[var(--color-teal)] hover:underline" href={`https://doi.org/${e.doi}`} target="_blank" rel="noreferrer">{e.doi}</a>
                 : <span className="mono text-[10.5px] text-[var(--color-ink-3)]">{e.paper_id}</span>
          )}
          {e.snippet && <p className="m-0 mt-1 line-clamp-3 text-[11px] leading-relaxed text-[var(--color-ink-2)]">{e.snippet}</p>}
        </div>
      ))}
    </div>
  );
}

function ModelsPanel({ status, target, setTarget, onDone }: { status: any; target: number; setTarget: (n: number) => void; onDone: (t: Turn) => void }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [disc, setDisc] = useState<any>(null);
  const [discBusy, setDiscBusy] = useState(false);
  const run = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.inverse(target, 5);
      setRes(r);
      onDone({ id: crypto.randomUUID(), question: `逆向设计 ${target} nm`, mode: "offline",
        answer: "", tools: [{ id: "inv", name: "inverse_design", args: JSON.stringify({ target_nm: target }), ok: true, result: r }],
        at: Date.now() });
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(false); }
  };
  const runDisc = async () => {
    setDiscBusy(true); setErr(null);
    try {
      const r = await api.discoveryRun("COC", 4, 16, "offline");
      setDisc(r);
      onDone({ id: crypto.randomUUID(), question: "配体发现活动", mode: "local",
        answer: "", tools: [{ id: "disc", name: "ligand_discovery", args: JSON.stringify({ matrix: "COC" }), ok: true, result: r }],
        at: Date.now() });
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setDiscBusy(false); }
  };
  return (
    <div className="space-y-3">
      <Card title="逆向设计（CdSe_ML 数据空间）" right={<SourceChip s="model_prediction" />}>
        <div className="flex items-end gap-2">
          <label className="flex-1">
            <span className="mb-1 block text-[10.5px] text-[var(--color-ink-3)]">目标峰位 (nm)</span>
            <input type="number" value={target} onChange={(e) => setTarget(Number(e.target.value))}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1.5 text-[13px] outline-none focus:border-[var(--color-teal)]" />
          </label>
          <button onClick={run} disabled={busy}
            className="rounded-md bg-[var(--color-teal)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50">{busy ? "搜索中" : "搜索候选"}</button>
        </div>
        <p className="m-0 mt-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">在公开训练数据的真实参数组合中按预测峰位排序；不含 PLQY/换配体变量。</p>
      </Card>
      {err && <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--color-danger)]">{err}</div>}
      {res && <InverseResult r={res} />}
      <Card title="配体发现活动（PerovAgent 式循环）" right={<SourceChip s="heuristic_screening" />}>
        <p className="m-0 mb-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">
          探索/利用提议 → RDKit 录用闸 → 启发式目标打分 → SMARTS 原则统计（含混杂审计）→ JSONL 日志。
          目标是 COC 相容性代理分数，<b>不是结合能/实测</b>。
        </p>
        <button onClick={runDisc} disabled={discBusy}
          className="w-full rounded-md bg-[var(--color-teal)] py-1.5 text-[12px] font-medium text-white disabled:opacity-50">{discBusy ? "运行中…" : "启动一次发现活动（本地，≤16 分子）"}</button>
        {disc && (
          <div className="mt-2 space-y-2 text-[11.5px]">
            <div className="flex justify-between text-[var(--color-ink-3)]">
              <span>评估 {disc.n_evaluated} · 拒收 {disc.n_rejected}</span><span>{disc.elapsed_s}s</span>
            </div>
            {(disc.candidates || []).slice(0, 5).map((c: any, i: number) => (
              <div key={i} className="flex items-center gap-2 rounded bg-white px-2 py-1">
                <span className="w-4 text-[10px] text-[var(--color-ink-3)]">{i + 1}</span>
                <span className="mono min-w-0 flex-1 truncate" title={c.smiles}>{c.smiles}</span>
                <span className="text-[10px] text-[var(--color-ink-3)]">{c.anchor}</span>
                <span className={`w-9 text-right font-semibold ${c.score >= 75 ? "text-[var(--color-teal)]" : c.score >= 55 ? "text-[var(--color-amber)]" : "text-[var(--color-danger)]"}`}>{c.score}</span>
              </div>
            ))}
            {(disc.principles || []).length > 0 && (
              <div className="rounded bg-white p-2">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--color-ink-3)]">原则台账</div>
                {disc.principles.map((p: any) => (
                  <div key={p.id} className="mb-1 text-[10.5px]">
                    <span className={`mr-1 rounded px-1 py-px text-[9.5px] ${p.verdict === "supported" ? "bg-emerald-50 text-emerald-700" : p.verdict === "contradicted" ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-600"}`}>{p.verdict}</span>
                    <span className="mono">{p.smarts}</span>
                    <span className="text-[var(--color-ink-3)]"> p={p.p_value ?? "—"} Δ={p.delta ?? "—"}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="truncate text-[10px] text-[var(--color-ink-3)]" title={disc.log}>日志：{disc.log}</div>
          </div>
        )}
      </Card>
      <Card title="当前模型口径">
        <dl className="space-y-1.5 text-[11.5px]">
          <Row k="LLM" v={status?.llm?.configured ? `${status.llm.provider} · ${status.llm.model}` : "未配置"} />
          <Row k="配方模型" v={status?.recipe_model?.loaded ? "随机森林（CdSe_ML）" : "按需训练"} />
          <Row k="Peak MAE" v="约 8.4 nm（分布外测试）" />
          <Row k="FWHM MAE" v="约 2.4 nm（分布外测试）" />
        </dl>
      </Card>
    </div>
  );
}

function SpectraPanel({ files, showToast }: { files: any[]; showToast: (m: string) => void }) {
  const spectra = files.filter((f) => /\.(csv|txt|xlsx)$/i.test(f.name)).slice(0, 40);
  const [manual, setManual] = useState("");
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const fit = async (p: string) => {
    setBusy(true);
    try { setRes(await api.spectraFit(p)); } catch (e: any) { showToast(String(e?.message || e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <Card title="光谱拟合（CSV / TXT / XLSX）" right={<SourceChip s="computed_from_spectrum" />}>
        <div className="flex gap-2">
          <input value={manual} onChange={(e) => setManual(e.target.value)}
            placeholder="本地文件绝对路径，或从下面列表选"
            className="min-w-0 flex-1 rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1.5 text-[12px] outline-none focus:border-[var(--color-teal)]" />
          <button onClick={() => manual.trim() && fit(manual.trim())} disabled={busy || !manual.trim()}
            className="rounded-md bg-[var(--color-teal)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50">{busy ? "拟合中" : "拟合"}</button>
        </div>
      </Card>
      {res && <SpectraResult r={res} />}
      <Card title={`可用光谱文件（${spectra.length}）`}>
        {spectra.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">data/ 或桌面「文献」目录下没有 CSV/TXT/XLSX。</div>}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {spectra.map((f) => (
            <button key={f.path} onClick={() => fit(f.path)} title={f.path}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] hover:bg-[var(--color-teal-soft)]">
              <FlaskConical size={12} className="shrink-0 text-[var(--color-ink-3)]" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-[10px] text-[var(--color-ink-3)]">{Math.round(f.size / 1024)} KB</span>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}

function LiteraturePanel({ files, plugins, showToast }: { files: any[]; plugins: any[]; showToast: (m: string) => void }) {
  const pdfs = files.filter((f) => f.kind === ".pdf" || /\.pdf$/i.test(f.name)).slice(0, 40);
  const [manual, setManual] = useState("");
  const [res, setRes] = useState<any>(null);
  const [list, setList] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.litList().then((r) => setList(r.items || [])).catch(() => {}); }, []);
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
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="PDF 绝对路径（或拖入窗口上传）"
            className="min-w-0 flex-1 rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1.5 text-[12px] outline-none focus:border-[var(--color-teal)]" />
          <button onClick={() => manual.trim() && run(manual.trim(), false)} disabled={busy || !manual.trim()}
            className="rounded-md border border-[var(--color-teal-line)] bg-[var(--color-teal-soft)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--color-teal)] disabled:opacity-50">规则抽取</button>
          <button onClick={() => manual.trim() && run(manual.trim(), true)} disabled={busy || !manual.trim()}
            className="rounded-md bg-[var(--color-teal)] px-2.5 py-1.5 text-[12px] font-medium text-white disabled:opacity-50">LLM 抽取</button>
        </div>
        <p className="m-0 mt-2 text-[10.5px] text-[var(--color-ink-3)]">规则抽取不花钱；LLM 抽取走已配置插件并标 pending，须人工核对原文页码。</p>
      </Card>
      {res && <ExtractResult r={res} />}
      <Card title={`已保存抽取（${list.length}）`}>
        {list.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">暂无。抽取后自动保存为待审核。</div>}
        <div className="max-h-64 space-y-1.5 overflow-y-auto">
          {list.map((x, i) => (
            <div key={i} className="flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-[11px]">
              <span className="min-w-0 flex-1 truncate">{x.file || x.source}</span>
              <span className={`shrink-0 rounded px-1.5 py-px text-[10px] ${x.status === "approved" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{x.status === "approved" ? "已确认" : "待审核"}</span>
              {x.status !== "approved" && <button onClick={() => approve(x)} className="shrink-0 text-[10.5px] text-[var(--color-teal)] hover:underline">确认</button>}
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

function NotebookPanel({ showToast }: { showToast: (m: string) => void }) {
  const [batches, setBatches] = useState<any[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<any>(null);
  const [form, setForm] = useState({ material: "CdSe", solvent: "ODE", temperature_c: 240, growth_time_s: 60, oa: 0.4, oam: 0.1 });
  const reload = () => { api.notebookList().then((r) => setBatches(r.batches || [])).catch(() => {}); };
  useEffect(() => { reload(); }, []);
  const add = async () => {
    try {
      await api.notebookAdd({ material: form.material, solvent: form.solvent, temperature_c: form.temperature_c,
        growth_time_s: form.growth_time_s,
        ligands: [{ name: "OA", mmol: form.oa }, { name: "OAm", mmol: form.oam }] });
      showToast("已新建批次"); setForm(form); reload();
    } catch (e: any) { showToast(String(e?.message || e)); }
  };
  const q = async () => {
    if (!query.trim()) return;
    try { setHits(await api.notebookQuery(query.trim())); } catch (e: any) { showToast(String(e?.message || e)); }
  };
  return (
    <div className="space-y-3">
      <Card title="实验批次（SQLite）" right={<SourceChip s="notebook_record" />}>
        <div className="grid grid-cols-2 gap-2 text-[11.5px]">
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">材料</span>
            <input value={form.material} onChange={(e) => setForm({ ...form, material: e.target.value })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">溶剂</span>
            <input value={form.solvent} onChange={(e) => setForm({ ...form, solvent: e.target.value })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">温度 °C</span>
            <input type="number" value={form.temperature_c} onChange={(e) => setForm({ ...form, temperature_c: Number(e.target.value) })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">时间 s</span>
            <input type="number" value={form.growth_time_s} onChange={(e) => setForm({ ...form, growth_time_s: Number(e.target.value) })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">OA mmol</span>
            <input type="number" step="0.05" value={form.oa} onChange={(e) => setForm({ ...form, oa: Number(e.target.value) })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
          <label><span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">OAm mmol</span>
            <input type="number" step="0.05" value={form.oam} onChange={(e) => setForm({ ...form, oam: Number(e.target.value) })}
              className="w-full rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1 outline-none focus:border-[var(--color-teal)]" /></label>
        </div>
        <button onClick={add} className="mt-2 w-full rounded-md bg-[var(--color-teal)] py-1.5 text-[12px] font-medium text-white">记录批次</button>
      </Card>
      <Card title="自然语言查询">
        <div className="flex gap-2">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="找出 OA/OAm > 3 且峰位 < 600 nm 的批次"
            className="min-w-0 flex-1 rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1.5 text-[12px] outline-none focus:border-[var(--color-teal)]" />
          <button onClick={q} className="rounded-md border border-[var(--color-teal-line)] bg-[var(--color-teal-soft)] px-3 py-1.5 text-[12px] font-medium text-[var(--color-teal)]">查询</button>
        </div>
      </Card>
      {hits && (
        <Card title={`命中 ${hits.n} 条`}>
          {hits.batches.map((b: any) => (
            <div key={b.batch_id} className="mb-1.5 rounded-md bg-white px-2 py-1.5 text-[11px]">
              <div className="mono font-medium">{b.batch_id}</div>
              <div className="text-[var(--color-ink-3)]">{b.material} · {(b.ligands || []).map((l: any) => `${l.name} ${l.mmol}`).join(" / ")}</div>
            </div>
          ))}
          {hits.note && <p className="m-0 text-[10.5px] text-[var(--color-ink-3)]">{hits.note}</p>}
        </Card>
      )}
      <Card title={`全部批次（${batches.length}）`}>
        {batches.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">暂无记录。</div>}
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {batches.map((b) => (
            <div key={b.batch_id} className="rounded-md bg-white px-2 py-1.5 text-[11px]">
              <div className="mono font-medium">{b.batch_id}</div>
              <div className="text-[var(--color-ink-3)]">{b.material} · {(b.ligands || []).map((l: any) => l.name).join("/")} · {b.temperature_c}°C</div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function ModelingPanel({ showToast, onDone }: { showToast: (m: string) => void; onDone: (t: Turn) => void }) {
  const [files, setFiles] = useState<any[]>([]);
  const [models, setModels] = useState<any[]>([]);
  const [sel, setSel] = useState<string>("");
  const [desc, setDesc] = useState<any>(null);
  const [target, setTarget] = useState("");
  const [modelType, setModelType] = useState("rf");
  const [trained, setTrained] = useState<any>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [pred, setPred] = useState<any>(null);
  const [sug, setSug] = useState<any>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const reloadModels = () => api.mlModels().then((r) => setModels(r.models || [])).catch(() => {});
  useEffect(() => {
    api.dataFiles().then((r) => {
      const list = (r.files || []).filter((f: any) => /\.(csv|xlsx|tsv|txt)$/i.test(f.name));
      setFiles(list);
      // 默认选真正的建模数据（reference/ 下的实验数据），而不是词表这类小表
      const datasets = list.filter((f: any) => f.role !== "corpus");
      const pool = datasets.length ? datasets : list;
      const preferred = pool.find((f: any) => /reference/i.test(f.path))
        || pool.find((f: any) => !/vocab|template|candidate/i.test(f.name))
        || list[0];
      if (preferred) setSel(preferred.path);
    }).catch(() => {});
    reloadModels();
  }, []);

  useEffect(() => {
    if (!sel) return;
    setDesc(null); setTrained(null); setPred(null); setSug(null); setErr(null);
    api.dataDescribe(sel).then((d) => {
      setDesc(d);
      setTarget(d.suggested_target || "");
    }).catch((e) => setErr(String(e?.message || e)));
  }, [sel]);

  const pickModel = (m: any) => {
    setTrained({ model_id: m.model_id, target: m.target, features: m.features, model_type: m.model_type,
      metrics: m.metrics, n_rows_used: m.n_rows_used, feature_importance: [], warnings: m.warnings || [],
      dataset_name: m.dataset_name });
    const init: Record<string, string> = {};
    for (const f of m.features || []) init[f] = "";
    setInputs(init); setPred(null); setSug(null);
  };

  const train = async (auto: boolean) => {
    if (!sel) return;
    setBusy(auto ? "auto" : "train"); setErr(null); setPred(null); setSug(null);
    try {
      const r = auto
        ? await api.mlAuto({ path: sel, target: target || undefined })
        : await api.mlTrain({ path: sel, target, model_type: modelType });
      setTrained(r);
      const init: Record<string, string> = {};
      for (const f of r.features || []) init[f] = "";
      setInputs(init);
      await reloadModels();
      showToast(auto ? `自动建模完成：${r.best_model_id}` : `训练完成：${r.model_id}`);
      onDone({ id: crypto.randomUUID(), question: auto ? `自动建模 ${sel}` : `训练模型 ${target}`, mode: "local",
        answer: "", tools: [{ id: "mt", name: auto ? "model_auto" : "model_train",
          args: JSON.stringify({ path: sel, target }), ok: true, result: r }], at: Date.now() });
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(""); }
  };

  const predict = async () => {
    if (!trained?.model_id) return;
    setBusy("predict"); setErr(null);
    try {
      const vals: Record<string, any> = {};
      for (const f of trained.features || []) {
        const raw = inputs[f];
        if (raw === "" || raw == null) continue;
        const n = Number(raw);
        vals[f] = Number.isFinite(n) ? n : raw;
      }
      setPred(await api.mlPredict(trained.model_id, vals));
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(""); }
  };

  const suggest = async () => {
    if (!trained?.model_id) return;
    setBusy("suggest"); setErr(null);
    try { setSug(await api.mlSuggest(trained.model_id, { batch_size: 5, strategy: "ei", goal: "max" })); }
    catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(""); }
  };

  const remove = async (id: string) => {
    try { await api.mlDelete(id); await reloadModels(); if (trained?.model_id === id) setTrained(null); }
    catch (e: any) { showToast(String(e?.message || e)); }
  };

  const cv = trained?.metrics?.cv || trained?.metrics?.holdout || {};
  const catCols = new Set(desc?.categorical_columns || []);

  return (
    <div className="space-y-3">
      <Card title="数据" right={<SourceChip s="computed_from_data" />}>
        <select value={sel} onChange={(e) => setSel(e.target.value)}
          className="ctl w-full text-[11.5px]">
          {files.length === 0 && <option value="">未找到 CSV/XLSX（可拖入窗口上传）</option>}
          {files.filter((f) => f.role !== "corpus").length > 0 && (
            <optgroup label="数据集">
              {files.filter((f) => f.role !== "corpus").map((f) => (
                <option key={f.path} value={f.path}>{f.name}</option>
              ))}
            </optgroup>
          )}
          {files.filter((f) => f.role === "corpus").length > 0 && (
            <optgroup label="知识库语料（多为图/统计产物）">
              {files.filter((f) => f.role === "corpus").map((f) => (
                <option key={f.path} value={f.path}>{f.name}</option>
              ))}
            </optgroup>
          )}
        </select>
        {desc && (
          <div className="mt-2 space-y-1.5 text-[11px]">
            <div className="flex gap-3 text-[var(--color-ink-3)]">
              <span>{desc.n_rows} 行</span>
              <span>{desc.columns.length} 列</span>
              <span>{desc.numeric_columns.length} 数值 / {desc.categorical_columns.length} 类别</span>
            </div>
            <div className="flex gap-2">
              <label className="flex-1">
                <span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">目标列</span>
                <select value={target} onChange={(e) => setTarget(e.target.value)} className="ctl w-full text-[11.5px]">
                  {(desc.numeric_columns || []).map((c: string) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="w-[104px]">
                <span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">模型</span>
                <select value={modelType} onChange={(e) => setModelType(e.target.value)} className="ctl w-full text-[11.5px]">
                  <option value="rf">随机森林</option>
                  <option value="gp">高斯过程</option>
                </select>
              </label>
            </div>
            <div className="flex gap-2 pt-0.5">
              <button onClick={() => train(false)} disabled={!!busy || !target}
                className="flex-1 rounded-md bg-[var(--color-ink)] py-1.5 text-[11.5px] font-medium text-white disabled:opacity-40">
                {busy === "train" ? "训练中…" : "训练"}
              </button>
              <button onClick={() => train(true)} disabled={!!busy}
                className="flex-1 rounded-md border border-[var(--color-line-strong)] bg-white py-1.5 text-[11.5px] font-medium text-[var(--color-ink-2)] disabled:opacity-40">
                {busy === "auto" ? "对比中…" : "自动比较 rf/gp"}
              </button>
            </div>
            {(desc.warnings || []).slice(0, 3).map((w: string, i: number) => (
              <p key={i} className="m-0 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
            ))}
          </div>
        )}
      </Card>

      {err && <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--color-danger)]">{err}</div>}

      {trained && (
        <Card title={`模型 ${trained.model_id || trained.best_model_id || ""}`} right={<SourceChip s="model_prediction" />}>
          <dl className="space-y-1.5 text-[11.5px]">
            <Row k="目标" v={String(trained.target || "—")} />
            <Row k="类型" v={trained.model_type === "gp" ? "高斯过程" : "随机森林"} />
            <Row k="样本" v={String(trained.n_rows_used ?? "—")} />
            <Row k="交叉验证 R²" v={cv.r2 != null ? String(cv.r2) : "—"} />
            <Row k="CV RMSE" v={cv.rmse != null ? String(cv.rmse) : "—"} />
            <Row k="CV MAE" v={cv.mae != null ? String(cv.mae) : "—"} />
          </dl>
          {(trained.feature_importance || []).length > 0 && (
            <div className="mt-2 space-y-1">
              {(trained.feature_importance || []).slice(0, 5).map((x: any) => (
                <div key={x.feature} className="flex items-center gap-2 text-[10.5px]">
                  <span className="w-24 shrink-0 truncate text-[var(--color-ink-3)]" title={x.feature}>{x.feature}</span>
                  <div className="h-1 flex-1 rounded-full bg-[var(--color-rail)]">
                    <div className="h-1 rounded-full bg-[var(--color-teal)]" style={{ width: `${Math.min(100, x.importance * 100)}%` }} />
                  </div>
                  <span className="w-9 text-right text-[var(--color-ink-3)]">{(x.importance * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>
          )}
          {(trained.warnings || []).slice(0, 3).map((w: string, i: number) => (
            <p key={i} className="m-0 mt-2 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
          ))}
        </Card>
      )}

      {trained?.model_id && (trained.features || []).length > 0 && (
        <Card title="预测">
          <div className="space-y-1.5">
            {(trained.features || []).map((f: string) => (
              <div key={f} className="flex items-center gap-2">
                <span className="w-[104px] shrink-0 truncate text-[10.5px] text-[var(--color-ink-3)]" title={f}>{f}</span>
                <input value={inputs[f] ?? ""} onChange={(e) => setInputs({ ...inputs, [f]: e.target.value })}
                  placeholder={catCols.has(f) ? "类别值" : "数值"}
                  className="ctl-input min-w-0 flex-1 py-1 text-[11.5px]" />
              </div>
            ))}
            <div className="flex gap-2 pt-1">
              <button onClick={predict} disabled={!!busy}
                className="flex-1 rounded-md bg-[var(--color-ink)] py-1.5 text-[11.5px] font-medium text-white disabled:opacity-40">
                {busy === "predict" ? "预测中…" : "预测"}
              </button>
              <button onClick={suggest} disabled={!!busy}
                className="flex-1 rounded-md border border-[var(--color-line-strong)] bg-white py-1.5 text-[11.5px] font-medium text-[var(--color-ink-2)] disabled:opacity-40">
                {busy === "suggest" ? "采样中…" : "下一批实验"}
              </button>
            </div>
          </div>
          {pred && (
            <div className="mt-2 rounded-md bg-white px-2.5 py-2">
              <div className="text-[15px] font-semibold tracking-tight">
                {pred.prediction?.mean} <span className="text-[11px] font-normal text-[var(--color-ink-3)]">± {pred.prediction?.std}</span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--color-ink-3)]">
                95% 近似区间 {pred.prediction?.interval_approx_95?.join(" ~ ")} · {pred.target}
              </div>
              {(pred.warnings || []).map((w: string, i: number) => (
                <p key={i} className="m-0 mt-1 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
              ))}
            </div>
          )}
          {sug && (
            <div className="mt-2 space-y-1">
              {(sug.candidates || []).map((c: any, i: number) => (
                <div key={i} className="rounded-md bg-white px-2 py-1.5 text-[10.5px]">
                  <div className="flex justify-between">
                    <span className="font-medium">{i + 1}. {c.predicted_mean} ± {c.predicted_std}</span>
                    <span className="text-[var(--color-ink-3)]">acq {c.acquisition}</span>
                  </div>
                  <div className="mono mt-0.5 truncate text-[10px] text-[var(--color-ink-3)]" title={JSON.stringify(c.inputs)}>
                    {Object.entries(c.inputs).map(([k, v]) => `${k}=${v}`).join(" · ")}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card title={`已训练模型（${models.length}）`}>
        {models.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">还没有模型。</div>}
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {models.map((m) => (
            <div key={m.model_id} className="group flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-[11px]">
              <button onClick={() => pickModel(m)} className="min-w-0 flex-1 text-left">
                <div className="mono truncate font-medium" title={m.model_id}>{m.model_id}</div>
                <div className="truncate text-[10px] text-[var(--color-ink-3)]">
                  {m.model_type} → {m.target} · n={m.n_rows_used}
                </div>
              </button>
              <button onClick={() => remove(m.model_id)} aria-label="删除模型"
                className="shrink-0 rounded p-1 text-[var(--color-ink-3)] opacity-0 hover:bg-[var(--color-rail)] hover:text-[var(--color-danger)] group-hover:opacity-100">
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

/** 结构分析：输入 SMILES 或配体名 → 描述符 + 3D + 表面几何 + 配位估算。 */
function StructurePanel({ showToast }: { showToast: (m: string) => void }) {
  const [input, setInput] = useState("OA");
  const [card, setCard] = useState<any>(null);
  const [coord, setCoord] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [nLig, setNLig] = useState(4);
  const [tilt, setTilt] = useState(35);

  const isSmiles = /^[A-Za-z0-9@+\-\[\]\(\)=#$:\\/%.]+$/.test(input.trim()) && !/^\s*$/.test(input);

  const run = async () => {
    if (!input.trim()) return;
    setBusy(true); setErr(null); setCard(null); setCoord(null);
    try {
      const r = await api.tool("ligand_card", isSmiles && input.length > 8 ? { smiles: input.trim() } : { name: input.trim() });
      setCard(r);
      const smiles = r?.descriptor?.smiles;
      if (smiles) {
        const c = await fetch(`/api/struct/coordination?smiles=${encodeURIComponent(smiles)}&headgroup=${encodeURIComponent(r.descriptor.headgroup || "carboxylate")}`).then((x) => x.json());
        if (c.ok) setCoord(c);
      }
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(false); }
  };

  const d = card?.descriptor || {};
  const c = card?.compatibility || {};
  return (
    <div className="space-y-3">
      <Card title="配体结构分析" right={<SourceChip s="computed_descriptor" />}>
        <div className="flex gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") run(); }}
            placeholder="配体名（OA / TOPO）或 SMILES"
            className="ctl-input min-w-0 flex-1 py-1.5 text-[12px]" />
          <button onClick={run} disabled={busy || !input.trim()}
            className="rounded-md bg-[var(--color-ink)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-40">
            {busy ? "分析中" : "分析"}
          </button>
        </div>
        <div className="mt-2 flex gap-2">
          {["OA", "OAm", "TOPO", "DDT", "ODPA"].map((n) => (
            <button key={n} onClick={() => { setInput(n); }}
              className="rounded-[6px] border border-[var(--color-line)] px-2 py-0.5 text-[10.5px] text-[var(--color-ink-3)] transition-colors hover:border-[var(--color-line-strong)] hover:text-[var(--color-ink-2)]">
              {n}
            </button>
          ))}
        </div>
      </Card>

      {err && <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--color-danger)]">{err}</div>}

      {card && (
        <Card title={d.chinese_name || d.canonical || input} right={<SourceChip s="computed_descriptor" />}>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px]">
            <Row k="头基" v={d.headgroup ?? "—"} />
            <Row k="结合类型" v={d.binding_class ?? "—"} />
            <Row k="链长" v={d.chain_carbons != null ? `C${d.chain_carbons}` : "—"} />
            <Row k="描述符来源" v={d.descriptor_source ?? "—"} />
            {d.rdkit_mw != null && <Row k="MW" v={`${d.rdkit_mw} g/mol`} />}
            {d.rdkit_mol_logp != null && <Row k="MolLogP" v={String(d.rdkit_mol_logp)} />}
            {d.rdkit_tpsa != null && <Row k="TPSA" v={`${d.rdkit_tpsa} Å²`} />}
            {d.rdkit_rotatable_bonds != null && <Row k="可旋转键" v={String(d.rdkit_rotatable_bonds)} />}
            <Row k={`${c.matrix || "COC"} 初筛`} v={c.score != null ? `${c.score} / 100 (${c.grade})` : "—"} />
          </dl>
          {d.smiles && (
            <div className="mono mt-2 truncate rounded bg-[var(--color-rail)] px-2 py-1 text-[10px] text-[var(--color-ink-2)]" title={d.smiles}>
              {d.smiles}
            </div>
          )}
          {(d.warnings || []).slice(0, 3).map((w: string, i: number) => (
            <p key={i} className="m-0 mt-1.5 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
          ))}
          <Ligand3D smiles={d.smiles} headgroup={d.headgroup} />
        </Card>
      )}

      {coord && (
        <Card title="配位几何估算" right={<SourceChip s="computed_descriptor" />}>
          <dl className="space-y-1 text-[11.5px]">
            <Row k="Cd–配位原子距离" v={`${coord.contact_distance_A} Å`} />
            <Row k="配体伸展长度" v={`${coord.ligand_reach_A} Å`} />
            <Row k="vdW 截面面积" v={`${coord.estimated_footprint_A2} Å²`} />
            <Row k="5 nm 量子点最大几何容纳" v={`≈ ${coord.max_ligands_on_5nm_dot} 个`} />
          </dl>
          <p className="m-0 mt-2 text-[10px] leading-relaxed text-[var(--color-amber)]">{coord.warning}</p>
        </Card>
      )}

      <PackingCompare />
    </div>
  );
}

/** 从已选配体里按 SMILES 找回显示名（OA/TOPO…），找不到就截断 SMILES。 */
function shortLigand(row: any, rows: any[]): string {
  const hit = rows.find((r) => r.smiles === row.smiles);
  if (hit?.name) return hit.name;
  const s = String(row.smiles || "");
  return s.length > 12 ? s.slice(0, 11) + "…" : s;
}

/** 多配体钝化几何对比：只比几何与启发式基质分，不给"钝化总分"。 */
function PackingCompare() {
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<any>(null);
  const [shell, setShell] = useState(0);
  const [mat, setMat] = useState("ZnS");
  const [nLig, setNLig] = useState(8);
  const [tilt, setTilt] = useState(35);

  const add = async (name: string) => {
    try {
      const r = await api.tool("ligand_card", { name });
      const smi = r?.descriptor?.smiles;
      if (!smi) { setErr(`未找到 ${name} 的 SMILES`); return; }
      setRows((p) => p.some((x) => x.smiles === smi)
        ? p
        : [...p, { name, smiles: smi, headgroup: r.descriptor.headgroup }]);
    } catch (e: any) { setErr(String(e?.message || e)); }
  };

  const run = async () => {
    if (rows.length < 2) { setErr("至少选 2 个配体"); return; }
    setBusy(true); setErr(null); setRes(null);
    try {
      const r = await fetch(`/api/struct/compare?smiles=${encodeURIComponent(JSON.stringify(rows.map((x) => x.smiles)))}`
        + `&radius=25&shell=${shell}&shell_material=${encodeURIComponent(mat)}&n=${nLig}&tilt=${tilt}`).then((x) => x.json());
      if (!r.ok) throw new Error(r.error || "对比失败");
      setRes(r);
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(false); }
  };

  return (
    <Card title="配体钝化几何对比" right={<SourceChip s="geometry_comparison" />}>
      <div className="flex flex-wrap gap-1.5">
        {["OA", "OAm", "TOPO", "DDT", "ODPA"].map((n) => (
          <button key={n} onClick={() => add(n)}
            className="rounded-[6px] border border-[var(--color-line)] px-2 py-0.5 text-[10.5px] text-[var(--color-ink-3)] transition-colors hover:border-[var(--color-line-strong)] hover:text-[var(--color-ink-2)]">
            + {n}
          </button>
        ))}
      </div>
      {rows.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {rows.map((r) => (
            <span key={r.smiles} className="inline-flex items-center gap-1 rounded-[6px] bg-[var(--color-rail)] px-1.5 py-0.5 text-[10.5px] text-[var(--color-ink-2)]">
              {r.name || r.smiles.slice(0, 10)}
              <button onClick={() => setRows((p) => p.filter((x) => x.smiles !== r.smiles))}
                className="text-[var(--color-ink-3)] hover:text-[var(--color-danger)]">×</button>
            </span>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[var(--color-ink-3)]">
        <label className="flex items-center gap-1.5">
          壳厚
          <input type="range" min={0} max={12} step={1} value={shell}
            onChange={(e) => setShell(Number(e.target.value))} className="w-14 accent-[var(--color-teal)]" />
          <span className="w-6 tabular-nums text-[var(--color-ink-2)]">{shell} Å</span>
        </label>
        <select value={mat} onChange={(e) => setMat(e.target.value)}
          className="rounded-[6px] border border-[var(--color-line-strong)] bg-white px-1.5 py-0.5 text-[10.5px] text-[var(--color-ink-2)]">
          {["ZnS", "CdS", "ZnSe"].map((m) => <option key={m}>{m}</option>)}
        </select>
        <label className="flex items-center gap-1.5">
          配体数
          <input type="range" min={4} max={16} step={2} value={nLig}
            onChange={(e) => setNLig(Number(e.target.value))} className="w-14 accent-[var(--color-teal)]" />
          <span className="w-4 tabular-nums text-[var(--color-ink-2)]">{nLig}</span>
        </label>
        <button onClick={run} disabled={busy || rows.length < 2}
          className="rounded-md bg-[var(--color-ink)] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40">
          {busy ? "对比中" : "对比"}
        </button>
      </div>
      {err && <p className="m-0 mt-2 text-[10.5px] text-[var(--color-danger)]">{err}</p>}
      {res && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-[var(--color-rail)] text-left text-[10px] text-[var(--color-ink-3)]">
                <th className="px-1.5 py-1">配体</th>
                <th className="px-1.5 py-1">头基</th>
                <th className="px-1.5 py-1 text-right">截面 Å²</th>
                <th className="px-1.5 py-1 text-right">间距 Å</th>
                <th className="px-1.5 py-1 text-right">覆盖</th>
                <th className="px-1.5 py-1 text-right">COC</th>
              </tr>
            </thead>
            <tbody>
              {(res.rows || []).map((x: any, i: number) => (
                <tr key={i} className="border-t border-[var(--color-line)]">
                  <td className="px-1.5 py-1 text-[11px] font-medium text-[var(--color-ink-2)]" title={x.smiles}>{shortLigand(x, rows)}</td>
                  <td className="px-1.5 py-1 text-[10.5px] text-[var(--color-ink-3)]">{x.headgroup || "—"}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{x.area_A2 ?? "—"}</td>
                  <td className={`px-1.5 py-1 text-right tabular-nums ${x.crowded ? "text-[var(--color-danger)]" : ""}`}>{x.min_interligand_gap_A ?? "—"}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{x.coverage_fraction != null ? `${Math.round(x.coverage_fraction * 100)}%` : "—"}</td>
                  <td className="px-1.5 py-1 text-right tabular-nums">{x.matrix_score ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 mt-1.5 text-[10px] leading-relaxed text-[var(--color-amber)]">{res.warning}</p>
        </div>
      )}
    </Card>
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
                <span className="text-[10.5px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</span>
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
              <div className="mb-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-[10px] border border-[var(--color-line)] bg-white px-3 py-2 text-[12px]">
                {(s.items || []).map((it: any, j: number) => (
                  <div key={j} className="flex items-baseline justify-between gap-2 border-b border-dashed border-[var(--color-line)] pb-1 last:border-0">
                    <dt className="shrink-0 text-[var(--color-ink-3)]">{it[0]}</dt>
                    <dd className="m-0 text-right font-medium tabular-nums text-[var(--color-ink)]">{it[1]}</dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        }
        if (s.type === "table") {
          return (
            <div key={i}>
              <div className="mb-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</div>
              <div className="overflow-x-auto rounded-[10px] border border-[var(--color-line)] bg-white">
                <table className="w-full border-collapse text-[11.5px]">
                  <thead>
                    <tr className="bg-[var(--color-rail)]">
                      {(s.columns || []).map((c, j) => (
                        <th key={j} className="whitespace-nowrap px-2 py-1.5 text-left font-medium text-[var(--color-ink-2)]">{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(s.rows || []).map((r, j) => (
                      <tr key={j} className={j === 0 ? "bg-[var(--color-teal-soft)]/40" : ""}>
                        {r.map((c, k) => (
                          <td key={k} className="whitespace-nowrap px-2 py-1 tabular-nums text-[var(--color-ink)]">{c}</td>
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
              <div className="mb-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</div>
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
            <div className="mb-1 text-[10.5px] font-medium uppercase tracking-wide text-[var(--color-ink-3)]">{s.title}</div>
            <p className="m-0 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">{s.text}</p>
          </div>
        );
      })}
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
    <div className="rounded-[12px] border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-3.5">
      <div className="mb-3 flex items-baseline gap-2">
        <span className="shrink-0 text-[10.5px] font-medium text-[var(--color-ink-3)]">{t.task_name}</span>
        <h3 className="m-0 text-[14.5px] font-semibold text-[var(--color-ink)]">{d.title}</h3>
      </div>
      <DeliverableCard d={d} onOpenPanel={onOpenPanel} />
    </div>
  );
}

function PluginsPanel({ plugins, status }: { plugins: any[]; status: any }) {
  return (
    <div className="space-y-3">
      <Card title="模型服务商插件" right={<SourceChip s="domain_reference" />}>
        <p className="m-0 mb-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">
          清单格式同 Witness：<code className="mono">plugin.json</code> 的 <code className="mono">provider</code>（baseURL/models/auth）。
          工作区 <code className="mono">.harness/plugins/</code> 或 <code className="mono">~/.cdse-harness/plugins/</code>。
          本机 Trae 登录经 DSH 的 Trae 插件，不直接读凭据。
        </p>
        {plugins.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">未发现插件。</div>}
        <div className="space-y-1.5">
          {plugins.map((p) => (
            <div key={p.name} className="rounded-md bg-white px-2.5 py-2 text-[11.5px]">
              <div className="flex items-center gap-2">
                <Network size={12} className="text-[var(--color-ink-3)]" />
                <span className="font-medium">{p.name}</span>
                <span className="text-[10px] text-[var(--color-ink-3)]">v{p.version}</span>
                {p.provider && (
                  <span className={`ml-auto rounded px-1.5 py-px text-[10px] ${p.provider.resolved_key ? "bg-emerald-50 text-emerald-700" : "bg-[var(--color-amber-soft)] text-[var(--color-amber)]"}`}>
                    {p.provider.resolved_key ? "可用" : "未配置"}
                  </span>
                )}
              </div>
              {p.description && <div className="mt-1 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">{p.description}</div>}
              {p.provider && (
                <div className="mono mt-1 truncate text-[10px] text-[var(--color-ink-3)]" title={p.provider.baseURL}>{p.provider.id} · {p.provider.baseURL}</div>
              )}
            </div>
          ))}
        </div>
      </Card>
      <Card title="本次会话后端状态">
        <dl className="space-y-1.5 text-[11.5px]">
          <Row k="工具数" v={String(status?.tools?.length ?? "—")} />
          <Row k="LLM" v={status?.llm?.configured ? `${status.llm.provider} · ${status.llm.model}` : "未配置"} />
          <Row k="证据语料" v={String(status?.evidence?.rows ?? "—")} />
          <Row k="专利样本" v={String(status?.patents?.n_sample ?? "—")} />
        </dl>
      </Card>
    </div>
  );
}
