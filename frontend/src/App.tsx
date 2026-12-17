import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Atom, BookOpen, Beaker, FlaskConical, FolderOpen, Gauge, Hexagon, Layers, Library,
  MessageSquarePlus, Plug, Search, Settings2, Sparkles, Thermometer, Upload, X, ChevronDown,
  CircleDot, Network, FileText, BarChart3, Loader2, ArrowUp, ArrowDown, PanelRight, PanelLeft, GripVertical, Paperclip,
} from "lucide-react";
import { api } from "./lib/api";
import { KbPanel } from "./components/KbPanel";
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
import { PendingTurn, TurnView, Welcome } from "./components/Conversation";
import { EvidencePanel, ResultsPanel } from "./components/panels/ResultsPanels";
import { ModelsPanel } from "./components/panels/ModelsPanel";
import { SpectraPanel } from "./components/panels/SpectraPanel";
import { LiteraturePanel } from "./components/panels/LiteraturePanel";
import { NotebookPanel } from "./components/panels/NotebookPanel";
import { ModelingPanel } from "./components/panels/ModelingPanel";
import { StructurePanel } from "./components/panels/StructurePanel";
import { PluginsPanel } from "./components/panels/PluginsPanel";
import { bytesToB64 } from "./lib/base64";
import { PANEL_MIN_WIDTH, RIGHT_W_DEFAULT, RIGHT_W_MIN, clampRightWidth, rightWidthMax } from "./lib/layout";
import type { PanelId, Session, ToolRun, Turn } from "./lib/types";
import { Row } from "./components/shared";

/** 右栏页签分组：研究（证据链）/ 工具 / 资料 / 系统，避免 13 个平级页签横滚找不到。 */
const PANEL_GROUPS: { label: string; tabs: [PanelId, string][] }[] = [
  { label: "研究", tabs: [["results", "结果"], ["evidence", "证据"], ["plots", "图表"], ["catalog", "样品"], ["notebook", "批次"]] },
  { label: "工具", tabs: [["models", "模型"], ["data", "数据"], ["structure", "结构"], ["spectra", "光谱"], ["analysis", "分析"]] },
  { label: "资料", tabs: [["kb", "知识库"], ["literature", "文献"]] },
  { label: "系统", tabs: [["plugins", "插件"]] },
];
const PANEL_LABEL = Object.fromEntries(PANEL_GROUPS.flatMap((g) => g.tabs.map(([id, label]) => [id, label]))) as Record<PanelId, string>;

function sameDay(a: Date, b: Date) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
function fmtWhen(at: number): string {
  if (!at) return "";
  const d = new Date(at), now = new Date();
  if (sameDay(d, now)) return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return "昨天";
  return `${d.getMonth() + 1}/${d.getDate()}`;
}
function sessionGroupLabel(at: number): string {
  if (!at) return "更早";
  const d = new Date(at), now = new Date();
  if (sameDay(d, now)) return "今天";
  const y = new Date(now); y.setDate(now.getDate() - 1);
  return sameDay(d, y) ? "昨天" : "更早";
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

  const [sessionQuery, setSessionQuery] = useState("");
  const [showDown, setShowDown] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(() => localStorage.getItem("cdse:leftCollapsed") === "1");
  useEffect(() => { localStorage.setItem("cdse:leftCollapsed", leftCollapsed ? "1" : "0"); }, [leftCollapsed]);

  // sonner 统一管理堆叠、自动消失与 aria-live；错误走 error 变体以便区分（提前定义供首屏加载失败提示用）
  const showToast = (msg: string, kind: "info" | "error" | "success" = "info") => {
    const text = String(msg);
    if (kind === "error") toast.error(text);
    else if (kind === "success") toast.success(text);
    else toast(text);
  };

  const active = useMemo(() => sessions.find((s) => s.id === activeId) ?? null, [sessions, activeId]);

  // 会话以后端镜像为准（首次启动用 localStorage 种子迁移）；boot 完成前不回写，避免空表覆盖远端
  const sessionsBootRef = useRef(false);
  useEffect(() => {
    let alive = true;
    api.sessionsGet().then((r) => {
      if (!alive) return;
      const remote: Session[] = Array.isArray(r.sessions) ? r.sessions : [];
      if (remote.length) {
        setSessions(remote);
        setActiveId(remote[0]?.id ?? null);
      } else {
        // 远端为空：把本机 localStorage 旧会话迁过去（仅首次）
        try {
          const local: Session[] = JSON.parse(localStorage.getItem("cdse:sessions") || "[]");
          if (local.length) api.sessionsSave(local.slice(0, 30) as any).catch(() => {});
        } catch { /* 种子损坏则忽略 */ }
      }
      sessionsBootRef.current = true;
    }).catch(() => {
      // 后端不可达时继续用 localStorage 会话（顶部状态提示会说明后端问题）
      sessionsBootRef.current = true;
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    api.status().then(setStatus).catch((e) => showToast(`后端状态读取失败：${String(e?.message || e)}（请确认本地服务已启动）`, "error"));
    api.kbStats().then(setKbStats).catch((e) => showToast(`知识库统计读取失败：${String(e?.message || e)}`, "error"));
    api.plugins().then((r) => {
      setPlugins(r.plugins || []);
      setLlmInfo(r.llm || null);
      const first = (r.plugins || []).find((p: any) => p.provider?.resolved_key) || (r.plugins || []).find((p: any) => p.provider);
      if (first) setPlugin(first.name);
    }).catch((e) => showToast(`模型插件读取失败：${String(e?.message || e)}`, "error"));
    api.skills().then((r) => setSkills(r.skills || [])).catch((e) => showToast(`技能列表读取失败：${String(e?.message || e)}`, "error"));
    api.files().then((r) => setFiles(r.files || [])).catch((e) => showToast(`文件列表读取失败：${String(e?.message || e)}`, "error"));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    }).catch((e) => { setModels([]); showToast(`模型列表读取失败：${String(e?.message || e)}`, "error"); }).finally(() => setModelsBusy(false));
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
    // 后端镜像（防抖 600ms；boot 完成前跳过，防空表覆盖远端）
    if (!sessionsBootRef.current) return;
    const t = window.setTimeout(() => {
      api.sessionsSave(sessions.slice(0, 30) as any).catch(() => {});
    }, 600);
    return () => window.clearTimeout(t);
  }, [sessions]);

  useEffect(() => { localStorage.setItem("cdse:rightW", String(rightW)); }, [rightW]);
  useEffect(() => { localStorage.setItem("cdse:rightCollapsed", rightCollapsed ? "1" : "0"); }, [rightCollapsed]);

  // 窗口变窄/左栏收起状态变化时把右栏压回可用上限，防止被挤出可视区
  useEffect(() => {
    const onResize = () => setRightW((w) => clampRightWidth(w, undefined, leftCollapsed ? 52 : 228));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [leftCollapsed]);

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

  // 拖入 PDF：上传 → 规则抽取 → 自动存入知识库（待人工核对字段）
  const autoIngestPdf = async (path: string) => {
    const r = await api.litExtract(path).catch((err) => { showToast(String(err)); return null; });
    if (r) {
      const saveErr = await api.litSave(r).then(() => null).catch((err) => String(err?.message || err));
      const kbErr = await api.kbAddPdf(path).then(() => null).catch((err) => String(err?.message || err));
      setPanel("literature");
      if (saveErr || kbErr) {
        showToast(`抽取完成但入库未全部成功${saveErr ? `（待审核保存失败：${saveErr}）` : ""}${kbErr ? `（知识库切片失败：${kbErr}）` : ""}`, "error");
      } else {
        showToast(`已抽取并加入知识库：${r.file}（置信度 ${r.confidence}）`, "success");
      }
      api.kbStats().then(setKbStats).catch(() => {});
    }
  };

  const ingestFile = async (f: File) => {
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
    } else {
      showToast(`不支持的文件类型：${f.name}（支持 PDF / CSV / TXT / XLSX）`, "error");
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer.files?.[0];
    if (f) await ingestFile(f);
  };
  const fileInputRef = useRef<HTMLInputElement>(null);

  const visibleSessions = sessions.filter((s) => {
    if (!(s.title || s.turns.length > 0 || s.id === activeId)) return false;
    const q = sessionQuery.trim();
    if (!q) return true;
    return (s.title || "").includes(q) || s.turns.some((t) => t.question.includes(q));
  });
  const sessionGroups = (["今天", "昨天", "更早"] as const)
    .map((label) => ({ label, items: visibleSessions.filter((s) => sessionGroupLabel(s.at) === label) }))
    .filter((g) => g.items.length > 0);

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
          <Tip label={leftCollapsed ? "展开左侧会话栏" : "收起左侧会话栏（给对话与图腾宽）"}>
            <button onClick={() => setLeftCollapsed((v) => !v)} aria-label="切换左侧栏"
              className="no-drag grid h-7 w-7 place-items-center rounded-[7px] text-[var(--color-ink-3)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)]">
              <PanelLeft size={14} />
            </button>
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
        {/* left rail：收起时为窄轨（展开按钮 + 新建 + 会话首字），给对话与图腾宽 */}
        {leftCollapsed ? (
          <div className="flex w-[52px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-[var(--color-line)] py-2">
            <Tip label="展开左侧会话栏">
              <button onClick={() => setLeftCollapsed(false)} aria-label="展开左侧栏"
                className="grid h-8 w-8 place-items-center rounded-[8px] text-[var(--color-ink-3)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)]">
                <PanelLeft size={15} />
              </button>
            </Tip>
            <Tip label="新建对话">
              <button onClick={newSession} aria-label="新建对话"
                className="grid h-8 w-8 place-items-center rounded-[8px] bg-[var(--color-ink)] text-white transition-opacity hover:opacity-85">
                <MessageSquarePlus size={14} />
              </button>
            </Tip>
            <div className="my-1.5 h-px w-6 bg-[var(--color-line)]" />
            {visibleSessions.map((s) => (
              <Tip key={s.id} label={s.title || "新对话"}>
                <button onClick={() => { setActiveId(s.id); setLastTurn(s.turns[s.turns.length - 1] ?? null); }}
                  aria-label={s.title || "新对话"}
                  className={`grid h-8 w-8 place-items-center rounded-[8px] text-[12px] font-medium transition-colors ${s.id === activeId ? "bg-[var(--color-teal-soft)] text-[var(--color-teal)]" : "text-[var(--color-ink-2)] hover:bg-[var(--color-rail)]"}`}>
                  {(s.title || "新").slice(0, 1)}
                </button>
              </Tip>
            ))}
          </div>
        ) : (
        <aside className="flex w-[228px] shrink-0 flex-col border-r border-[var(--color-line)]">
          <div className="p-3">
            <button onClick={newSession}
              className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-[var(--color-ink)] px-3 py-2 text-[12.5px] font-medium text-white transition-opacity hover:opacity-90">
              <MessageSquarePlus size={14} /> 新建对话
            </button>
          </div>
          <div className="px-3 pb-2">
            <div className="relative">
              <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-3)]" />
              <input value={sessionQuery} onChange={(e) => setSessionQuery(e.target.value)}
                placeholder="搜索会话标题/提问" aria-label="搜索会话"
                className="w-full rounded-[8px] bg-[var(--color-rail)] py-1.5 pl-8 pr-2.5 text-[12px] outline-none transition-shadow placeholder:text-[var(--color-ink-3)] focus:bg-white focus:shadow-[0_0_0_2px_var(--color-teal-soft)]" />
            </div>
          </div>
          <div className="px-4 pb-1 text-[10.5px] font-medium tracking-[0.06em] text-[var(--color-ink-3)]">会话</div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {visibleSessions.length === 0 && (
              <div className="px-2.5 py-3 text-[12px] leading-relaxed text-[var(--color-ink-3)]">
                {sessionQuery.trim() ? "没有匹配的会话" : "还没有对话"}
              </div>
            )}
            {sessionGroups.map((g) => (
              <div key={g.label} className="mb-1">
                <div className="px-2.5 pb-0.5 pt-2 text-[10px] font-medium tracking-[0.06em] text-[var(--color-ink-3)]">{g.label}</div>
                {g.items.map((s) => (
                  <div key={s.id}
                    className={`group mb-0.5 flex cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-[7px] text-[12.5px] transition-colors ${s.id === activeId ? "bg-white font-medium text-[var(--color-ink)] shadow-[0_1px_2px_rgba(24,24,27,0.05)]" : "text-[var(--color-ink-2)] hover:bg-white/70 hover:text-[var(--color-ink)]"}`}
                    onClick={() => { setActiveId(s.id); setLastTurn(s.turns[s.turns.length - 1] ?? null); }}>
                    <span className="min-w-0 flex-1 truncate">{s.title || "新对话"}</span>
                    <span className="shrink-0 text-[10px] tabular-nums text-[var(--color-ink-3)]">{fmtWhen(s.at)}</span>
                    <button className="hidden shrink-0 text-[var(--color-ink-3)] hover:text-[var(--color-danger)] group-hover:inline"
                      onClick={(e) => { e.stopPropagation(); deleteSession(s.id); }} aria-label="删除会话"><X size={12} /></button>
                  </div>
                ))}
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
        )}

        {/* center */}
        <main className="relative flex min-w-0 flex-1 flex-col bg-white shadow-[0_0_24px_rgba(24,24,27,0.03)]">
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-6"
            onScroll={(e) => { const el = e.currentTarget; setShowDown(el.scrollHeight - el.scrollTop - el.clientHeight > 240); }}>
            {(!active || active.turns.length === 0) && !pending ? (
              <Welcome onPick={(q) => ask(q)} disabled={busy} />
            ) : (
              <div className="mx-auto max-w-[860px] space-y-7 pb-4">
                {(active?.turns || []).map((t) => <TurnView key={t.id} turn={t} onPick={(v) => ask(v)} onOpenPanel={openPanel} onSelect={(tt) => setLastTurn(tt)} />)}
                {pending && <PendingTurn text={pending.text} />}
              </div>
            )}
          </div>

          {showDown && (
            <button onClick={() => { const el = scrollRef.current; el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); }}
              aria-label="回到底部" title="回到底部"
              className="absolute bottom-[132px] right-5 z-10 grid h-8 w-8 place-items-center rounded-full border border-[var(--color-line)] bg-white text-[var(--color-ink-2)] shadow-[0_2px_10px_rgba(24,24,27,0.1)] transition-colors hover:text-[var(--color-teal)]">
              <ArrowDown size={14} />
            </button>
          )}

          {/* composer */}
          <div className="shrink-0 px-6 pb-4 pt-1">
            <div className="mx-auto max-w-[860px]">
              <div className="flex items-end gap-2 rounded-[16px] border border-[var(--color-line-strong)] bg-white p-2 shadow-[0_2px_10px_rgba(24,24,27,0.04)] transition-shadow focus-within:border-[var(--color-teal-line)] focus-within:shadow-[0_2px_14px_rgba(79,70,229,0.08)]">
                <input ref={fileInputRef} type="file" accept=".pdf,.csv,.txt,.xlsx" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void ingestFile(f); }} />
                <button onClick={() => fileInputRef.current?.click()} aria-label="附加文件（PDF 入库 / 光谱 CSV）" title="附加 PDF（自动抽取入库）或光谱 CSV/TXT/XLSX（也可直接拖入窗口）"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-[var(--color-ink-3)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)]">
                  <Paperclip size={15} />
                </button>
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
                <span>Enter 发送 · Shift+Enter 换行 · 拖入或点回形针附加 PDF/光谱 · 点任意一轮钉到右栏</span>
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
          <div className="flex w-[36px] shrink-0 flex-col items-center border-l border-[var(--color-line)] py-2">
            <Tip label="展开右侧材料面板">
              <button onClick={() => setRightCollapsed(false)} aria-label="展开右侧面板"
                className="grid h-7 w-7 place-items-center rounded-[7px] text-[var(--color-ink-3)] transition-colors hover:bg-[var(--color-rail)] hover:text-[var(--color-ink)]">
                <PanelRight size={14} />
              </button>
            </Tip>
            <span className="mt-3 text-[10px] font-medium tracking-[0.24em] text-[var(--color-ink-3)] [writing-mode:vertical-rl]">{PANEL_LABEL[panel]}</span>
          </div>
        ) : (
        <aside style={{ width: rightW }} className="flex shrink-0 flex-col">
          <Tabs value={panel} onValueChange={(v) => openPanel(v as PanelId)} className="flex min-h-0 flex-1 flex-col">
            <TabsList className="h-12 shrink-0 flex-nowrap items-end overflow-x-auto pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="材料面板页签">
              {PANEL_GROUPS.map((g, gi) => (
                <Fragment key={g.label}>
                  {gi > 0 && <span className="mx-1.5 mb-2.5 h-4 w-px shrink-0 self-center bg-[var(--color-line)]" aria-hidden="true" />}
                  <span className="shrink-0 px-1 pb-3 pt-3 text-[9.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-ink-3)]">{g.label}</span>
                  {g.tabs.map(([id, label]) => (
                    <TabsTrigger key={id} value={id}>{label}</TabsTrigger>
                  ))}
                </Fragment>
              ))}
            </TabsList>
            <TabsContent value="results"><ResultsPanel turn={lastTurn} /></TabsContent>
            <TabsContent value="evidence"><EvidencePanel turn={lastTurn} /></TabsContent>
            <TabsContent value="plots"><PlotsPanel showToast={showToast} /></TabsContent>
            <TabsContent value="catalog"><CatalogPanel showToast={showToast} /></TabsContent>
            <TabsContent value="analysis"><AnalysisPanel showToast={showToast} /></TabsContent>
            <TabsContent value="kb">
              <KbPanel kbStats={kbStats} onRefresh={() => api.kbStats().then(setKbStats).catch((e) => showToast(`知识库统计刷新失败：${String(e?.message || e)}`, "error"))} showToast={showToast} />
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
