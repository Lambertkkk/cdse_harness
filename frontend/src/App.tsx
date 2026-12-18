import { useEffect, useMemo, useRef, useState } from "react";
import {
  Atom, BookOpen, FlaskConical, FolderOpen, Gauge, Hexagon, Layers,
  MessageSquarePlus, Plug, Search, Settings2, Sparkles, Thermometer, Upload, X, ChevronDown,
  CircleDot, Network, FileText, BarChart3, Loader2, ArrowUp, ArrowDown, PanelRight, PanelLeft, GripVertical, Paperclip,
  Square, Trash2,
} from "lucide-react";
import { api } from "./lib/api";
import { KbPanel } from "./components/KbPanel";
import { toast } from "sonner";
import { Toaster } from "./components/ui/Toaster";
import { Tip, TooltipProvider } from "./components/ui/Tooltip";
import { Button } from "./components/ui/Button";
import { Input } from "./components/ui/Input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./components/ui/Select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/Tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/DropdownMenu";
import { Dialog, DialogContent } from "./components/ui/Dialog";
import {
  CUSTOM_MODEL_VALUE, customStorageKey, mergeModelRows, parseCustomModels,
  removeCustom, serializeCustomModels, upsertCustom, type CustomModel,
} from "./lib/customModels";
import { PlotsPanel } from "./components/PlotsPanel";
import { CatalogPanel } from "./components/CatalogPanel";
import { AnalysisPanel } from "./components/AnalysisPanel";
import { PendingTurn, TurnView, Welcome, type LiveTool } from "./components/Conversation";
import { EvidencePanel, ResultsPanel } from "./components/panels/ResultsPanels";
import { ModelsPanel } from "./components/panels/ModelsPanel";
import { SpectraPanel } from "./components/panels/SpectraPanel";
import { LiteraturePanel } from "./components/panels/LiteraturePanel";
import { NotebookPanel } from "./components/panels/NotebookPanel";
import { ModelingPanel } from "./components/panels/ModelingPanel";
import { StructurePanel } from "./components/panels/StructurePanel";
import { PluginsPanel } from "./components/panels/PluginsPanel";
import { ElementsPanel } from "./components/ElementsPanel";
import { bytesToB64 } from "./lib/base64";
import { PANEL_MIN_WIDTH, RIGHT_W_DEFAULT, RIGHT_W_MIN, clampRightWidth, rightWidthMax } from "./lib/layout";
import type { PanelId, Session, ToolRun, Turn } from "./lib/types";

/**
 * 右栏页签分级（2026-12-18 产品审核后升格）：专家主链平铺（结果/样品/光谱/图表/文献/知识库/批次），
 * 低频/演示型收进「更多」（证据/分析/模型/数据/元素/结构/插件）。不再让光谱/文献/批次沉底。
 */
const PANEL_TABS_PRIMARY: [PanelId, string][] = [
  ["results", "结果"], ["catalog", "样品"], ["spectra", "光谱"], ["plots", "图表"],
  ["literature", "文献"], ["kb", "知识库"], ["notebook", "批次"],
];
const PANEL_TABS_SECONDARY: [PanelId, string][] = [
  ["evidence", "证据"], ["analysis", "分析"], ["models", "模型"], ["data", "数据"],
  ["elements", "元素"], ["structure", "结构"], ["plugins", "插件"],
];
const SECONDARY_LABEL: Partial<Record<PanelId, string>> = Object.fromEntries(PANEL_TABS_SECONDARY);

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
  const [question, setQuestion] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<string | null>(null);
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  // 提交后先回显用户气泡与进行中状态，否则长请求期间界面完全没反应
  const [pending, setPending] = useState<{ text: string } | null>(null);
  const [pendingTools, setPendingTools] = useState<LiveTool[]>([]);
  const [pendingThink, setPendingThink] = useState("");
  // 本地自动化定时任务已拆除：它每 30 分钟往当前会话塞轮次，正是重复会话的来源；
  // 需要时直接在对话框里说一句即可走同一本地工具链。
  const [panel, setPanel] = useState<PanelId>("results");
  const [ligandPreset, setLigandPreset] = useState<string>("OA");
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

  // 切换页签后把激活标签滚入可视区（横滚条下次级页/末尾页签不被切半看不见）
  useEffect(() => {
    document.querySelector('button[data-state="active"]')?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [panel]);
  const [files, setFiles] = useState<any[]>([]);
  const [lastTurn, setLastTurn] = useState<Turn | null>(null);
  const [inverseTarget, setInverseTarget] = useState(530);
  const [kbStats, setKbStats] = useState<any>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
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
      const remoteAll: Session[] = Array.isArray(r.sessions) ? r.sessions : [];
      // 剪掉镜像里的僵尸空会话（标题「新对话」且无轮次），否则列表会堆同名空行
      const remote = remoteAll.filter((s) => (s.turns?.length ?? 0) > 0 || (s.title && s.title !== "新对话"));
      const bootList = remote.length ? remote : remoteAll.slice(0, 1);
      if (bootList.length) {
        setSessions(bootList);
        setActiveId(bootList[0]?.id ?? null);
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

  // 后端版本探针：旧进程（无 chat_stream_1）顶着 8777 时流式/思维链不可用，明确提示重启服务
  useEffect(() => {
    api.health().then((h: any) => {
      if (!Array.isArray(h.features) || !h.features.includes("chat_stream_1")) {
        showToast("本地服务版本过旧，流式输出与思维链不可用。请完全退出 CdSe Research Harness 后重新打开（应用会自动拉起最新服务）。", "error");
      }
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    api.status().then(setStatus).catch((e) => showToast(`后端状态读取失败：${String(e?.message || e)}（请确认本地服务已启动）`, "error"));
    api.kbStats().then(setKbStats).catch((e) => showToast(`知识库统计读取失败：${String(e?.message || e)}`, "error"));
    api.plugins().then((r) => {
      setPlugins(r.plugins || []);
      setLlmInfo(r.llm || null);
      const first = (r.plugins || []).find((p: any) => p.provider?.resolved_key) || (r.plugins || []).find((p: any) => p.provider);
      if (first) setPlugin(first.name);
    }).catch((e) => showToast(`模型插件读取失败：${String(e?.message || e)}`, "error"));
    api.files().then((r) => setFiles(r.files || [])).catch((e) => showToast(`文件列表读取失败：${String(e?.message || e)}`, "error"));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // load model list whenever the plugin changes; persist picked model
  const [customModels, setCustomModels] = useState<CustomModel[]>([]);
  const [customOpen, setCustomOpen] = useState(false);
  const [customId, setCustomId] = useState("");
  const [customName, setCustomName] = useState("");
  useEffect(() => {
    if (!plugin) return;
    setModelsBusy(true);
    const customs = parseCustomModels(localStorage.getItem(customStorageKey(plugin)));
    setCustomModels(customs);
    api.models(plugin).then((r) => {
      const rows: any[] = mergeModelRows(r.models || [], customs);
      setModels(rows);
      const saved = localStorage.getItem("cdse:model");
      const pick = rows.find((m: any) => m.id === saved)?.id || r.defaultModel || rows[0]?.id || "";
      if (pick) setModel(pick);
    }).catch((e) => { setModels(customs); showToast(`模型列表读取失败：${String(e?.message || e)}`, "error"); }).finally(() => setModelsBusy(false));
  }, [plugin]);

  const chooseModel = (id: string) => {
    if (id === CUSTOM_MODEL_VALUE) { setCustomOpen(true); return; }
    setModel(id);
    localStorage.setItem("cdse:model", id);
  };

  const saveCustomModel = () => {
    const id = customId.trim();
    if (!id) return;
    const next = upsertCustom(customModels, id, customName);
    setCustomModels(next);
    localStorage.setItem(customStorageKey(plugin), serializeCustomModels(next));
    setModels((prev) => mergeModelRows(prev, [{ id, name: customName.trim() || id }]));
    setModel(id);
    localStorage.setItem("cdse:model", id);
    setCustomId(""); setCustomName(""); setCustomOpen(false);
    showToast(`已添加自定义模型：${id}`, "success");
  };

  const deleteCustomModel = (id: string) => {
    const next = removeCustom(customModels, id);
    setCustomModels(next);
    localStorage.setItem(customStorageKey(plugin), serializeCustomModels(next));
    setModels((prev) => prev.filter((m) => m.id !== id));
    if (model === id) {
      const fallback = models.find((m) => m.id !== id)?.id || "";
      setModel(fallback);
      if (fallback) localStorage.setItem("cdse:model", fallback);
    }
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
    const idx = sessions.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const removed = sessions[idx];
    const wasActive = activeId === id;
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (wasActive) setActiveId(null);
    // 误删可撤销：toast 动作条恢复到原位置（10 秒内有效）
    toast("已删除会话", {
      action: {
        label: "撤销",
        onClick: () => {
          setSessions((prev) => {
            if (prev.some((s) => s.id === removed.id)) return prev;
            const next = [...prev];
            next.splice(Math.min(idx, next.length), 0, removed);
            return next;
          });
          if (wasActive) setActiveId(removed.id);
        },
      },
    });
  };

  const ask = async (q?: string) => {
    const text = (q ?? question).trim();
    if (!text) return;
    if (busy) { // 忙时排队：回答完成后由下方 effect 自动发送，不丢用户刚打完的问题
      queueRef.current = text;
      setQuestion("");
      showToast("已排队（当前回答完成后发送；点停止可取消排队）");
      return;
    }
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let aborted = false;
    setPending({ text });
    setPendingTools([]);
    setPendingThink("");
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
      // 流式优先：工具行实时上屏；流在收到任何事件前失败才回退普通请求（已产生事件则不重复花积分）
      let sawEvent = false;
      const res = await api.chatStream(text, plugin || undefined, model || undefined, sid, (ev) => {
        sawEvent = true;
        if (ev.type === "tool_call_start") {
          setPendingTools((prev) => [...prev, { callId: ev.callId || ev.name, name: ev.name, args: ev.args, ok: null }]);
        } else if (ev.type === "tool_call_end") {
          setPendingTools((prev) => prev.map((t) => (t.callId === ev.callId
            ? { ...t, ok: ev.ok, summary: ev.summary, durationMs: ev.durationMs } : t)));
        } else if (ev.type === "reasoning_delta" || ev.type === "message_delta") {
          setPendingThink((prev) => (prev + String(ev.delta || "")).slice(-4000));
        }
      }, ctrl.signal).catch(async (e) => {
        if (ctrl.signal.aborted || sawEvent) throw e;
        return api.chat(text, plugin || undefined, model || undefined, sid);
      });
      const tools: ToolRun[] = (res.tool_results || []).map((t: any, i: number) => {
        const evStart = (res.events || []).find((e: any) => e.type === "tool_call_start" && e.name === t.tool);
        const evEnd = (res.events || []).filter((e: any) => e.type === "tool_call_end")[i] || {};
        return { id: evStart?.callId || `t${i}`, name: t.tool, args: JSON.stringify(t.arguments || {}),
          ok: evEnd.ok !== false, summary: evEnd.summary || "", durationMs: evEnd.durationMs, result: t.result };
      });
      const turn: Turn = { id: crypto.randomUUID(), question: text, mode: res.mode || "llm",
        answer: res.answer || "", tools, elapsedMs: res.elapsed_ms, error: res.error, at: Date.now(),
        model: res.model || model, kbHits: res.kb_hits, task: res.task,
        // 只存轻量事件供「查询与思考」时间线（思考增量截断防膨胀）
        events: (res.events || [])
          .filter((e: any) => ["tool_call_start", "tool_call_end", "message_delta", "reasoning_delta", "rag_context"].includes(e.type))
          .map((e: any) => e.delta ? { ...e, delta: String(e.delta).slice(0, 2000) } : e) };
      persistTurn(sid, turn);
      // 不再自动切右栏页签/抢方向盘：图与建模卡已在对话内，点卡片按钮去右侧看（2026-12-18 审核 P0-6）
      api.status().then(setStatus).catch(() => {});
    } catch (e: any) {
      aborted = ctrl.signal.aborted || e?.name === "AbortError";
      persistTurn(sid, { id: crypto.randomUUID(), question: text, mode: "llm", answer: "", tools: [],
        error: aborted ? "已停止生成（本地工具可能已在后台完成，结果以工具文件为准）" : String(e?.message || e), at: Date.now() });
      if (aborted) queueRef.current = null;
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setBusy(false);
      setPending(null);
      setPendingTools([]);
      setPendingThink("");
    }
  };

  const stopAsk = () => { queueRef.current = null; abortRef.current?.abort(); };

  // 排队问题在本轮结束（busy 落回 false）后自动发送
  useEffect(() => {
    if (!busy && queueRef.current) {
      const next = queueRef.current;
      queueRef.current = null;
      void ask(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  /** 模型未配置时的本地确定性工具回答（不经模型，离线可用） */
  const askLocal = async (q?: string) => {
    const text = (q ?? question).trim();
    if (!text || busy) return;
    setBusy(true);
    setPending({ text });
    setPendingTools([]);
    setPendingThink("");
    setQuestion("");
    let sid = activeId;
    if (!sid) {
      sid = crypto.randomUUID();
      setSessions((prev) => [{ id: sid as string, title: text.slice(0, 22), turns: [], at: Date.now() }, ...prev]);
      setActiveId(sid);
    }
    try {
      const res = await api.local(text);
      const tools: ToolRun[] = (res.tool_results || []).map((t: any, i: number) => ({
        id: `local-${i}`, name: t.tool, args: JSON.stringify(t.arguments || {}),
        ok: !(t.result && t.result.ok === false), summary: "", result: t.result,
      }));
      persistTurn(sid, { id: crypto.randomUUID(), question: text, mode: "local",
        answer: res.answer || "", tools, at: Date.now() });
    } catch (e: any) {
      persistTurn(sid, { id: crypto.randomUUID(), question: text, mode: "local", answer: "", tools: [],
        error: String(e?.message || e), at: Date.now() });
    } finally {
      setBusy(false);
      setPending(null);
      setPendingTools([]);
      setPendingThink("");
    }
  };

  // 拖入 PDF：上传 → 规则抽取 → 自动存入知识库（待人工核对字段）
  const autoIngestPdf = async (path: string) => {
    const r = await api.litExtract(path).catch((err) => { showToast(String(err)); return null; });
    if (r) {
      const saveErr = await api.litSave(r).then(() => null).catch((err) => String(err?.message || err));
      const kbErr = await api.kbAddPdf(path).then(() => null).catch((err) => String(err?.message || err));
      // 不再自动切到文献页抢方向盘：结果在对话/toast 里说明，用户自己点页签
      if (saveErr || kbErr) {
        showToast(`抽取完成但入库未全部成功${saveErr ? `（待审核保存失败：${saveErr}）` : ""}${kbErr ? `（知识库切片失败：${kbErr}）` : ""}`, "error");
      } else {
        showToast(`已抽取并加入知识库：${r.file}（置信度 ${r.confidence}）`, "success");
      }
      api.kbStats().then(setKbStats).catch(() => {});
    }
  };

  /** 仅上传并返回服务端路径（不抽取、不入库、不切页）。 */
  const uploadOnly = async (f: File): Promise<string | null> => {
    const b64 = bytesToB64(await f.arrayBuffer());
    if (f.name.toLowerCase().endsWith(".pdf")) {
      const r = await api.uploadPdf(f.name, b64).catch((err) => { showToast(String(err?.message || err), "error"); return null; });
      if (r) api.files().then((x) => setFiles(x.files || [])).catch(() => {});
      return r?.path || null;
    }
    if (/\.(csv|txt|xlsx)$/i.test(f.name)) {
      const r = await api.uploadSpectrum(f.name, b64).catch((err) => { showToast(String(err?.message || err), "error"); return null; });
      if (r) api.files().then((x) => setFiles(x.files || [])).catch(() => {});
      return r?.path || null;
    }
    showToast(`不支持的文件类型：${f.name}（支持 PDF / CSV / TXT / XLSX）`, "error");
    return null;
  };

  /** 拖拽/回形针只暂存，点 chip 确认后才执行（PDF：抽取入库；表格：上传并把路径填入输入框，用户可编辑后再发） */
  const confirmStaged = async () => {
    const f = stagedFile;
    if (!f) return;
    setStagedFile(null);
    const path = await uploadOnly(f);
    if (!path) return;
    if (f.name.toLowerCase().endsWith(".pdf")) {
      await autoIngestPdf(path);
    } else {
      setQuestion((prev) => (prev.trim() ? `${prev.trim()} ${path}` : path));
      showToast(`已上传并填入路径：${path}（可直接提问拟合/绘图/建模）`, "success");
      inputRef.current?.focus();
    }
  };

  /** 任务追问卡选文件：上传后以路径续答当前任务 */
  const handleTaskFile = (f: File) => {
    void uploadOnly(f).then((path) => { if (path) void ask(path); });
  };

  const stageFile = (f: File) => {
    if (!/\.(pdf|csv|txt|xlsx)$/i.test(f.name)) {
      showToast(`不支持的文件类型：${f.name}（支持 PDF / CSV / TXT / XLSX）`, "error");
      return;
    }
    setStagedFile(f);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) stageFile(f);
  };
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 左栏恢复原本设计（2026-12-18 用户要求）：按存储顺序单行列表；仅保留不可见的搜索扩展与僵尸空会话剪除
  const visibleSessions = sessions.filter((s) => {
    const meaningful = (s.turns?.length ?? 0) > 0 || (!!s.title && s.title !== "新对话");
    if (!meaningful && s.id !== activeId) return false;
    const q = sessionQuery.trim();
    if (!q) return true;
    return (s.title || "").includes(q) || s.turns.some((t) =>
      t.question.includes(q) || (t.answer || "").includes(q) || (t.tools || []).some((x) => x.name.includes(q)));
  });

  const statusReady = status && !status.error;

  return (
    <TooltipProvider delayDuration={400} skipDelayDuration={200}>
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[var(--color-canvas)] text-[var(--color-ink)]"
         onDrop={onDrop}
         onDragEnter={(e) => { e.preventDefault(); setDragOver(true); }}
         onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
         onDragOver={(e) => e.preventDefault()}>
      {dragOver && (
        <div className="pointer-events-none absolute inset-3 z-30 grid place-items-center rounded-[16px] border-2 border-dashed border-[var(--color-teal)] bg-white/80">
          <div className="text-[14px] font-medium text-[var(--color-ink)]">松手暂存文件（不会自动入库，确认后再执行）</div>
        </div>
      )}
      {/* top bar —— 同时是自绘标题栏：整条可拖拽，控件区 no-drag */}
      <header className="titlebar flex h-14 shrink-0 items-center gap-3 bg-white pl-5 pr-0">
        <div className="flex items-center gap-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-[9px] bg-[var(--color-ink)] text-white"><Hexagon size={15} strokeWidth={2.2} /></span>
          <span className="text-[14px] font-semibold tracking-[-0.01em]">CdSe Research Harness</span>
        </div>
        <div className="ml-2 h-5 w-px bg-[var(--color-line)]" />
        <div className="no-drag flex items-center gap-1">
          {plugins.filter((p) => p.provider).length > 1 && (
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
          )}
          <Tip label="切换模型（Trae/WorkBuddy 均可自定义添加模型 ID）">
            <Select value={model} onValueChange={chooseModel}>
              <SelectTrigger className="max-w-[250px] font-medium text-[var(--color-ink)]">
                <SelectValue placeholder={modelsBusy ? "加载模型…" : "无可用模型"} />
              </SelectTrigger>
              <SelectContent>
                {models.length === 0 && model && <SelectItem value={model}>{model}</SelectItem>}
                {models.map((m) => (
                  <SelectItem key={m.id} value={m.id}>{m.name || m.id}</SelectItem>
                ))}
                <SelectItem value={CUSTOM_MODEL_VALUE} className="text-[var(--color-ink-2)]">＋ 自定义模型…</SelectItem>
              </SelectContent>
            </Select>
          </Tip>
        </div>
        <div className="ml-auto flex items-center gap-4 text-[11.5px] text-[var(--color-ink-3)]">
          <Tip label={leftCollapsed ? "展开左侧会话栏" : "收起左侧会话栏（给对话与图腾宽）"}>
            <Button variant="ghost" size="icon" className="no-drag" onClick={() => setLeftCollapsed((v) => !v)} aria-label="切换左侧栏">
              <PanelLeft size={14} />
            </Button>
          </Tip>
          <Tip label={rightCollapsed ? "展开右侧材料面板" : "收起右侧材料面板（给对话腾宽）"}>
            <Button variant="ghost" size="icon" className="no-drag" onClick={() => setRightCollapsed((v) => !v)} aria-label="切换右侧面板">
              <PanelRight size={14} />
            </Button>
          </Tip>
        </div>
        <WindowControls />
      </header>
      {!statusReady && (
        <div className="flex shrink-0 items-center gap-3 border-b border-[#fecaca] bg-[var(--color-danger-soft)] px-5 py-2 text-[12.5px] text-[var(--color-danger)]" role="alert">
          <span>后端状态读取失败：本地服务可能未启动或已退出。</span>
          <Button variant="secondary" size="sm" onClick={() => { api.status().then(setStatus).catch((e) => showToast(`重试失败：${String(e?.message || e)}`, "error")); }}>重试</Button>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* left rail：收起时为窄轨（展开按钮 + 新建 + 会话首字），给对话与图腾宽 */}
        {leftCollapsed ? (
          <div className="flex w-[52px] shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-[var(--color-line)] bg-white py-2">
            <Tip label="展开左侧会话栏">
              <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setLeftCollapsed(false)} aria-label="展开左侧栏">
                <PanelLeft size={15} />
              </Button>
            </Tip>
            <Tip label="新建对话">
              <Button variant="primary" size="icon" className="h-8 w-8" onClick={newSession} aria-label="新建对话">
                <MessageSquarePlus size={14} />
              </Button>
            </Tip>
            <div className="my-1.5 h-px w-6 bg-[var(--color-line)]" />
            {visibleSessions.map((s) => (
              <Tip key={s.id} label={s.title || "新对话"}>
                <Button variant={s.id === activeId ? "accent" : "ghost"} size="icon" className="h-8 w-8 text-[12px]"
                  onClick={() => { setActiveId(s.id); setLastTurn(s.turns[s.turns.length - 1] ?? null); }}
                  aria-label={s.title || "新对话"}>
                  {(s.title || "新").slice(0, 1)}
                </Button>
              </Tip>
            ))}
          </div>
        ) : (
        <aside className="flex w-[228px] shrink-0 flex-col border-r border-[var(--color-line)] bg-white">
          <div className="p-3">
            <Button variant="primary" size="lg" className="w-full rounded-[10px]" onClick={newSession}>
              <MessageSquarePlus size={14} /> 新建对话
            </Button>
          </div>
          <div className="px-3 pb-2">
            <div className="relative">
              <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-ink-3)]" />
              <Input value={sessionQuery} onChange={(e) => setSessionQuery(e.target.value)}
                placeholder="搜索会话" aria-label="搜索会话" className="py-1.5 pl-8" />
            </div>
          </div>
          <div className="px-4 pb-1 text-[11.5px] font-medium tracking-[0.06em] text-[var(--color-ink-3)]">会话</div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {visibleSessions.length === 0 && (
              <div className="px-2.5 py-3 text-[12px] leading-relaxed text-[var(--color-ink-3)]">
                {sessionQuery.trim() ? "没有匹配的会话" : "还没有对话"}
              </div>
            )}
            {visibleSessions.map((s) => (
              <div key={s.id}
                className={`group mb-0.5 flex cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-[7px] text-[12.5px] transition-colors ${s.id === activeId ? "bg-[var(--color-teal-soft)] text-[var(--color-ink)]" : "text-[var(--color-ink-2)] hover:bg-[#f4f4f5]"}`}
                onClick={() => { setActiveId(s.id); setLastTurn(s.turns[s.turns.length - 1] ?? null); }}>
                <span className="min-w-0 flex-1 truncate" title={s.title && s.title !== "新对话" ? s.title : (s.turns[0]?.question || "新对话")}>
                  {s.title && s.title !== "新对话" ? s.title : (s.turns[0]?.question?.slice(0, 22) || "新对话")}
                </span>
                <Button variant="danger" size="icon-sm" className="hidden group-hover:inline-flex"
                  onClick={(e) => { e.stopPropagation(); deleteSession(s.id); }} aria-label="删除会话"><X size={12} /></Button>
              </div>
            ))}
          </div>

        </aside>
        )}

        {/* center */}
        <main className="relative flex min-w-0 flex-1 flex-col bg-white">
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-6"
            onScroll={(e) => { const el = e.currentTarget; setShowDown(el.scrollHeight - el.scrollTop - el.clientHeight > 240); }}>
            {(!active || active.turns.length === 0) && !pending ? (
              <Welcome onPick={(q) => ask(q)} disabled={busy} />
            ) : (
              <div className="mx-auto max-w-[880px] space-y-7 pb-4">
                {(active?.turns || []).map((t) => <TurnView key={t.id} turn={t} onPick={(v) => ask(v)} onOpenPanel={openPanel} onSelect={(tt) => setLastTurn(tt)} onPickFile={handleTaskFile} />)}
                {pending && <PendingTurn text={pending.text} tools={pendingTools} think={pendingThink || undefined} />}
              </div>
            )}
          </div>

          {showDown && (
            <Button variant="secondary" size="icon" onClick={() => { const el = scrollRef.current; el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); }}
              aria-label="回到底部" title="回到底部"
              className="absolute bottom-[132px] right-5 z-10 h-8 w-8 rounded-full shadow-[0_2px_10px_rgba(24,24,27,0.1)] hover:text-[var(--color-teal)]">
              <ArrowDown size={14} />
            </Button>
          )}

          {/* composer */}
          <div className="shrink-0 px-6 pb-4 pt-1">
            <div className="mx-auto max-w-[880px]">
              {stagedFile && (
                <div className="mb-2 flex items-center gap-2 rounded-[10px] border border-[var(--color-teal-line)] bg-[var(--color-teal-soft)] px-3 py-2 text-[12.5px] text-[var(--color-ink)]">
                  <Paperclip size={13} className="shrink-0 text-[var(--color-teal)]" />
                  <span className="min-w-0 flex-1 truncate" title={stagedFile.name}>{stagedFile.name}（已暂存，未执行）</span>
                  <Button variant="primary" size="sm" onClick={() => void confirmStaged()}>
                    {stagedFile.name.toLowerCase().endsWith(".pdf") ? "抽取并入库" : "上传并填入路径"}
                  </Button>
                  <Button variant="ghost" size="icon-sm" onClick={() => setStagedFile(null)} aria-label="取消暂存文件"><X size={13} /></Button>
                </div>
              )}
              <div className="flex items-end gap-2 rounded-[16px] border border-[var(--color-line-strong)] bg-white p-2 shadow-[0_2px_10px_rgba(24,24,27,0.04)] transition-shadow focus-within:border-[var(--color-teal-line)] focus-within:shadow-[0_2px_14px_rgba(79,70,229,0.08)]">
                <input ref={fileInputRef} type="file" accept=".pdf,.csv,.txt,.xlsx" className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) stageFile(f); }} />
                <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0 rounded-[10px]" onClick={() => fileInputRef.current?.click()} aria-label="附加文件（先暂存，确认后再执行）" title="附加文件：先暂存，点确认后 PDF 才抽取入库、表格才上传（也可直接拖入窗口）">
                  <Paperclip size={15} />
                </Button>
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
                  className="field-sizing-content min-h-[36px] max-h-40 flex-1 resize-none bg-transparent px-2 py-2 text-[13.5px] leading-[1.5] outline-none placeholder:text-[var(--color-ink-3)]" />
                {busy ? (
                  <Button variant="primary" size="icon" className="h-9 w-9 shrink-0 rounded-[10px]" onClick={stopAsk} aria-label="停止生成" title="停止生成（Enter 可排队下一问）">
                    <Square size={13} fill="currentColor" />
                  </Button>
                ) : (
                  <Button variant="primary" size="icon" className="h-9 w-9 shrink-0 rounded-[10px]" onClick={() => ask()} disabled={!question.trim()} aria-label="发送">
                    <ArrowUp size={15} strokeWidth={2.2} />
                  </Button>
                )}
              </div>
              {llmInfo && !llmInfo.configured && (
                <div className="mt-2 flex items-center justify-end gap-2 px-1 text-[11.5px] text-[var(--color-ink-3)]">
                  <span>模型未配置</span>
                  <Button variant="secondary" size="xs" onClick={() => void askLocal()} disabled={busy || !question.trim()}>
                    改用本地工具回答
                  </Button>
                </div>
              )}
            </div>
          </div>
        </main>

        {/* right panel resize handle：拖拽调宽（双击复位自动模式），键盘 ←/→，Home 复位 */}
        {!rightCollapsed && (
          <div role="separator" aria-orientation="vertical" aria-label="调整右侧面板宽度" aria-valuemin={RIGHT_W_MIN}
            aria-valuemax={rightWidthMax()} aria-valuenow={rightW} tabIndex={0}
            title="拖拽调整右侧面板宽度（双击或 Home 复位到当前页签建议宽）"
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
              <Button variant="ghost" size="icon" onClick={() => setRightCollapsed(false)} aria-label="展开右侧面板">
                <PanelRight size={14} />
              </Button>
            </Tip>
          </div>
        ) : (
        <aside style={{ width: rightW }} className="flex shrink-0 flex-col bg-white">
          <Tabs value={panel} onValueChange={(v) => openPanel(v as PanelId)} className="flex min-h-0 flex-1 flex-col">
            <TabsList className="h-12 shrink-0 flex-nowrap items-end overflow-x-auto pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="材料面板页签">
              {PANEL_TABS_PRIMARY.map(([id, label]) => (
                <TabsTrigger key={id} value={id}>{label}</TabsTrigger>
              ))}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button aria-label={`更多面板（${PANEL_TABS_SECONDARY.map(([, l]) => l).join("/")}）`}
                    className={`relative inline-flex shrink-0 items-center gap-1 px-2.5 pb-2.5 pt-3 text-[12px] transition-colors ${
                      SECONDARY_LABEL[panel] ? "font-medium text-[var(--color-ink)] after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full after:bg-[var(--color-teal)]"
                        : "text-[var(--color-ink-3)] hover:text-[var(--color-ink-2)]"}`}>
                    {SECONDARY_LABEL[panel] ?? "更多"} <ChevronDown size={11} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" aria-label="更多面板">
                  {PANEL_TABS_SECONDARY.map(([id, label]) => (
                    <DropdownMenuItem key={id} onSelect={() => openPanel(id)}
                      className={panel === id ? "font-semibold text-[var(--color-ink)]" : ""}>
                      {label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </TabsList>
            <TabsContent value="results"><ResultsPanel turn={lastTurn} onOpenPanel={openPanel} onLocate={(tt) => { setLastTurn(tt); document.getElementById(`turn-${tt.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); }} /></TabsContent>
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
            <TabsContent value="elements">
              <ElementsPanel showToast={showToast} onOpenLigand={(name) => { setLigandPreset(name); openPanel("structure"); }} />
            </TabsContent>
            <TabsContent value="structure"><StructurePanel showToast={showToast} preset={ligandPreset} /></TabsContent>
            <TabsContent value="spectra"><SpectraPanel files={files} showToast={showToast} /></TabsContent>
            <TabsContent value="literature"><LiteraturePanel files={files} plugins={plugins} showToast={showToast} /></TabsContent>
            <TabsContent value="notebook"><NotebookPanel showToast={showToast} /></TabsContent>
            <TabsContent value="plugins"><PluginsPanel plugins={plugins} status={status} /></TabsContent>
          </Tabs>
        </aside>
        )}
      </div>
      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent title="自定义模型" description="填写精确的模型 ID 后保存到本机（按当前插件分开存放），并立即出现在模型下拉中；不会修改插件清单文件。">
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-[var(--color-ink-2)]">模型 ID（精确，如 deepseek-v4-pro）</span>
              <Input value={customId} onChange={(e) => setCustomId(e.target.value)} placeholder="模型 ID" aria-label="自定义模型 ID" />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11.5px] font-medium text-[var(--color-ink-2)]">显示名称（可选）</span>
              <Input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="留空则显示 ID 本身" aria-label="自定义模型显示名称" />
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="md" onClick={() => setCustomOpen(false)}>取消</Button>
              <Button variant="primary" size="md" onClick={saveCustomModel} disabled={!customId.trim()}>添加并选中</Button>
            </div>
            {customModels.length > 0 && (
              <div className="border-t border-[var(--color-line)] pt-3">
                <div className="mb-1.5 text-[11.5px] font-medium text-[var(--color-ink-2)]">已保存的自定义模型（当前插件）</div>
                <div className="space-y-1">
                  {customModels.map((c) => (
                    <div key={c.id} className="flex items-center gap-2 rounded-[8px] border border-[var(--color-line)] px-2.5 py-1.5 text-[12px]">
                      <span className="min-w-0 flex-1 truncate font-medium text-[var(--color-ink)]">{c.name}</span>
                      <span className="mono min-w-0 flex-1 truncate text-right text-[11px] text-[var(--color-ink-3)]" title={c.id}>{c.id}</span>
                      <Button variant="danger" size="icon-sm" onClick={() => deleteCustomModel(c.id)} aria-label={`删除自定义模型 ${c.id}`} title="删除"><Trash2 size={12} /></Button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <Toaster />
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
    <div className="no-drag ml-1 flex items-stretch self-stretch border-l border-[var(--color-line)]">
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
