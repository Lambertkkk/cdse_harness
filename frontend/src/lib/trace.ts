/** 查询与思考时间线：把后端事件流（tool_call_start/end、message/reasoning_delta、rag_context）
 *  按时间拼成可读条目。纯函数，前端组件与测试共用。 */

export type TraceEntry =
  | { kind: "think"; text: string }
  | { kind: "tool"; callId: string; name: string; args?: string; ok?: boolean; summary?: string; durationMs?: number }
  | { kind: "rag"; count: number };

export function buildTimeline(events: any[] | undefined, finalAnswer?: string): TraceEntry[] {
  const out: TraceEntry[] = [];
  const tools = new Map<string, Extract<TraceEntry, { kind: "tool" }>>();
  const pushThink = (text: string) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last?.kind === "think") last.text += text;
    else out.push({ kind: "think", text });
  };
  for (const ev of events || []) {
    if (ev.type === "reasoning_delta" || ev.type === "message_delta") {
      pushThink(String(ev.delta || ""));
    } else if (ev.type === "rag_context") {
      out.push({ kind: "rag", count: (ev.hits || []).length });
    } else if (ev.type === "tool_call_start") {
      const entry: Extract<TraceEntry, { kind: "tool" }> = {
        kind: "tool", callId: ev.callId || ev.name, name: ev.name, args: ev.args,
      };
      tools.set(entry.callId, entry);
      out.push(entry);
    } else if (ev.type === "tool_call_end") {
      const entry = tools.get(ev.callId);
      if (entry) {
        entry.ok = ev.ok !== false;
        entry.summary = ev.summary;
        entry.durationMs = ev.durationMs;
      } else {
        out.push({
          kind: "tool", callId: ev.callId || "", name: ev.name || "工具",
          ok: ev.ok !== false, summary: ev.summary, durationMs: ev.durationMs,
        });
      }
    }
  }
  // 最终答案本身已是正文，时间线里删掉与答案完全重复的那条思考文本
  const ans = (finalAnswer || "").trim();
  return out.filter((e) => !(e.kind === "think" && ans && e.text.trim() === ans));
}

export function hasTrace(events: any[] | undefined, kbHits: any[] | undefined, answer?: string): boolean {
  if ((kbHits || []).length > 0) return true;
  return buildTimeline(events, answer).length > 0;
}
