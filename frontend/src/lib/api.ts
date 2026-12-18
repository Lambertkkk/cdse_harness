export type Json = Record<string, any>;

async function request<T = Json>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init);
  const text = await r.text();
  let data: any;
  try { data = text ? JSON.parse(text) : {}; } catch { throw new Error(`非 JSON 响应 (${r.status}): ${text.slice(0, 200)}`); }
  if (!r.ok || data?.error) throw new Error(data?.error || `HTTP ${r.status}`);
  return data as T;
}

export const api = {
  health: () => request("/api/health"),
  status: () => request("/api/status"),
  sessionsGet: () => request("/api/sessions"),
  sessionsSave: (sessions: Json[]) =>
    request("/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessions }) }),
  plugins: () => request("/api/plugins"),
  skills: () => request("/api/skills"),
  skill: (name: string) => request(`/api/skill?name=${encodeURIComponent(name)}`),
        chat: (question: string, plugin?: string, model?: string, sessionId?: string) =>
          request("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question, plugin, model, session_id: sessionId }) }),
        /** 流式对话（SSE）：onEvent 逐帧回调工具事件，resolve 为与 /api/chat 相同的完整响应。signal 可中断（停止按钮）。 */
        chatStream: async (question: string, plugin: string | undefined, model: string | undefined,
          sessionId: string | undefined, onEvent: (ev: any) => void, signal?: AbortSignal): Promise<Json> => {
          const r = await fetch("/api/chat/stream", {
            method: "POST", headers: { "Content-Type": "application/json" }, signal,
            body: JSON.stringify({ question, plugin, model, session_id: sessionId }),
          });
          if (!r.ok || !r.body) {
            const text = await r.text().catch(() => "");
            throw new Error(text ? `流式请求失败 (${r.status}): ${text.slice(0, 200)}` : `流式请求失败 (${r.status})`);
          }
          const reader = r.body.getReader();
          const decoder = new TextDecoder();
          let buf = "";
          let result: Json | null = null;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            let idx: number;
            while ((idx = buf.indexOf("\n\n")) >= 0) {
              const frame = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              for (const line of frame.split("\n")) {
                if (!line.startsWith("data:")) continue;
                const ev = JSON.parse(line.slice(5).trim());
                if (ev.type === "done") result = ev.result;
                else if (ev.type === "__error") throw new Error(ev.error || "流式请求失败");
                else onEvent(ev);
              }
            }
          }
          if (!result) throw new Error("流式响应中断：未收到最终结果");
          return result;
        },
        resetSession: (sessionId: string) =>
          request("/api/session/reset", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ session_id: sessionId }) }),
  local: (question: string) =>
    request("/api/local", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }) }),
  models: (plugin?: string) => request(`/api/models${plugin ? `?plugin=${encodeURIComponent(plugin)}` : ""}`),
  kbStats: () => request("/api/kb/stats"),
  kbList: (opts?: { source_type?: string; q?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (opts?.source_type) qs.set("source_type", opts.source_type);
    if (opts?.q) qs.set("q", opts.q);
    if (opts?.limit) qs.set("limit", String(opts.limit));
    if (opts?.offset) qs.set("offset", String(opts.offset));
    const s = qs.toString();
    return request(`/api/kb/list${s ? `?${s}` : ""}`);
  },
  kbUpdate: (doc: Json) =>
    request("/api/kb/update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(doc) }),
  kbDelete: (id: string) =>
    request("/api/kb/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }),
  kbDeletePdf: (file: string) =>
    request("/api/kb/delete_pdf", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file }) }),
  kbReindex: () =>
    request("/api/kb/reindex", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
  kbSearch: (query: string, limit = 6, sourceType?: string) =>
    request("/api/kb/search", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, limit, source_type: sourceType || undefined }) }),
  kbAddNote: (title: string, text: string, tags?: string[], doi?: string) =>
    request("/api/kb/add_note", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, text, tags, doi }) }),
  kbAddPdf: (path: string) =>
    request("/api/kb/add_pdf", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }) }),
  kbPapersList: (opts?: { q?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (opts?.q) qs.set("q", opts.q);
    if (opts?.limit) qs.set("limit", String(opts.limit));
    if (opts?.offset) qs.set("offset", String(opts.offset));
    const s = qs.toString();
    return request(`/api/kb/papers/list${s ? `?${s}` : ""}`);
  },
  kbImportLibrary: () =>
    request("/api/kb/import_library", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }),
  kbImportStatus: () => request("/api/kb/import_status"),
  kbPaperDelete: (id: string) =>
    request("/api/kb/papers/delete", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }) }),
  litSave: (data: Json) =>
    request("/api/literature/save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  uploadSpectrum: (name: string, dataBase64: string) =>
    request("/api/upload/spectrum", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, data: dataBase64 }) }),
  tool: (name: string, args: Json) =>
    request("/api/tool", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, arguments: args }) }),
  inverse: (target_nm: number, limit = 5) =>
    request("/api/inverse", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target_nm, limit }) }),
  spectraFit: (path: string) =>
    request("/api/spectra/fit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) }),
  spectraBatch: (directory: string) =>
    request("/api/spectra/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ directory }) }),
  litExtract: (path: string) =>
    request("/api/literature/extract", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) }),
  litList: () => request("/api/literature/list"),
  litApprove: (target: number | { sha256?: string | null; file?: string }) =>
    request("/api/literature/approve", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(typeof target === "number" ? { index: target } : target) }),
  litRunLlm: (path: string, plugin?: string) =>
    request("/api/literature/run_llm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path, plugin }) }),
  notebookList: () => request("/api/notebook/list"),
  notebookAdd: (data: Json) =>
    request("/api/notebook/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  notebookQuery: (question: string) =>
    request("/api/notebook/query", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) }),
  files: (dir?: string) => request(`/api/files${dir ? `?dir=${encodeURIComponent(dir)}` : ""}`),
  uploadPdf: (name: string, dataBase64: string) =>
    request("/api/upload/pdf", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, data: dataBase64 }) }),
  discoveryRun: (matrix: string, max_iters: number, evals_cap: number, mode: "offline" | "llm") =>
    request("/api/discovery/run", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ matrix, max_iters, evals_cap, mode }) }),

  // ---- 数据与建模 ----
  dataFiles: () => request("/api/data/files"),
  dataDescribe: (path: string) =>
    request(`/api/data/describe?path=${encodeURIComponent(path)}`),
  mlModels: () => request("/api/ml/models"),
  mlMeta: (id: string) => request(`/api/ml/meta?id=${encodeURIComponent(id)}`),
  mlTrain: (data: { path: string; target?: string; features?: string[]; model_type?: string; name?: string }) =>
    request("/api/ml/train", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  mlAuto: (data: { path: string; target?: string; features?: string[] }) =>
    request("/api/ml/auto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  mlPredict: (model_id: string, inputs: Json) =>
    request("/api/ml/predict", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model_id, inputs }) }),
  mlSuggest: (model_id: string, opts?: { batch_size?: number; strategy?: string; goal?: string }) =>
    request("/api/ml/suggest", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model_id, ...(opts || {}) }) }),
  mlDelete: (model_id: string) =>
    request("/api/ml/delete", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model_id }) }),
  uploadData: (name: string, dataBase64: string) =>
    request("/api/upload/data", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, data: dataBase64 }) }),

  // ---- 绘图（Manual v2 §8）----
  plots: () => request("/api/plots"),
  plotGenerate: (args: { kind: string; path?: string; peak_nm?: number; title?: string }) =>
    request("/api/plots/generate", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args) }),

  // ---- 样品谱系库（Manual v2 §4/§5）----
  catalogOverview: () => request("/api/catalog/overview"),
  catalogFilms: () => request("/api/catalog/films"),
  catalogSamples: () => request("/api/catalog/samples"),
  catalogStats: () => request("/api/catalog/stats"),
  catalogImport: (dir_path?: string) =>
    request("/api/catalog/import", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir_path }) }),

  // ---- 本地文献库（Manual v2 §4/§27）----
  litlibPapers: () => request("/api/litlib/papers"),
  litlibCoverage: () => request("/api/litlib/coverage"),
  litlibScan: () => request("/api/litlib/scan"),
  litlibImport: (into_kb = false) =>
    request("/api/litlib/import", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ into_kb }) }),
  litlibImportRis: (path: string) =>
    request("/api/litlib/import_ris", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }) }),
  litlibImportOa: (oa_dir?: string) =>
    request("/api/litlib/import_oa", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ oa_dir }) }),

  // ---- 读图 / 色域 / 机理图 / xTB ----
  digitize: (path: string, calibration?: any, calibrationFile?: string) =>
    request("/api/digitize", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, calibration, calibration_file: calibrationFile }) }),
  gamut: (data: any) =>
    request("/api/gamut", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data) }),
  gamutSelfcheck: () =>
    request("/api/gamut/selfcheck", { method: "POST", headers: { "Content-Type": "application/json" },
      body: "{}" }),
  mechanism: (observation: any, hypotheses?: any[], title?: string) =>
    request("/api/mechanism", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ observation, hypotheses, title }) }),
  xtbDoctor: () =>
    request("/api/xtb/doctor", { method: "POST", headers: { "Content-Type": "application/json" },
      body: "{}" }),
  xtbRun: (xyz: string, operation: string, method: string, approve: boolean) =>
    request("/api/xtb/run", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ xyz, operation, method, approve }) }),
};
