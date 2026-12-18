/* ---------------- tiny helpers ---------------- */
export type Ev = { type: string; [k: string]: any };
export type ToolRun = { id: string; name: string; args: string; ok?: boolean; summary?: string; durationMs?: number; result?: any };
export type Turn = {
  id: string; question: string; mode: string; answer: string; tools: ToolRun[];
  elapsedMs?: number; error?: string; at: number; model?: string; kbHits?: any[];
  task?: TaskResult;
  /** 流式事件（工具调用/思考增量/RAG），供「查询与思考」时间线渲染；只存轻量类型防存储膨胀。 */
  events?: any[];
};
export type TaskResult = {
  kind: string; task: string; task_name: string; status: "need_info" | "done" | "error";
  slots?: Record<string, any>; missing?: string[]; question?: string; hint?: string;
  unit?: string; options?: string[]; optional?: boolean; filled?: { key: string; label: string; value: any; unit: string }[];
  /** 追问槽位元数据：前端据此渲染卡内结构化输入（text/number/path），不必回聊天框手打 */
  slot_key?: string; slot_kind?: string; slot_label?: string;
  deliverable?: Deliverable; error?: string;
};
export type Deliverable = {
  kind: string; title: string; task: string; slots: Record<string, any>;
  sections: { type: string; title: string; columns?: string[]; rows?: string[][]; items?: any[];
              text?: string; note?: string; tone?: string;
              png?: string | null; svg?: string | null; csv?: string | null;
              overlay?: string | null; caption?: string | null }[];
  sources?: { type: string; detail: string }[]; caveats?: string[];
};
export type Session = { id: string; title: string; turns: Turn[]; at: number; pinned?: boolean };

/** 欢迎页按「用户想干什么」分组，避免八个按钮平铺成一堆看不出差别的选项。 */

export type PanelId = "results" | "evidence" | "plots" | "catalog" | "analysis" | "kb" | "models" | "data" | "elements" | "structure" | "spectra" | "literature" | "notebook" | "plugins";
