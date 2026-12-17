import { describe, expect, it } from "vitest";
import { buildTimeline, hasTrace } from "./trace";

describe("buildTimeline", () => {
  it("interleaves thinking, rag and tool calls in order", () => {
    const tl = buildTimeline([
      { type: "turn_start", prompt: "q" },
      { type: "rag_context", hits: [{}, {}] },
      { type: "reasoning_delta", delta: "先查文献" },
      { type: "message_delta", delta: "，再看配体" },
      { type: "tool_call_start", callId: "c1", name: "kb_search", args: '{"query":"CdSe"}' },
      { type: "tool_call_end", callId: "c1", ok: true, summary: "命中 3 条", durationMs: 120 },
      { type: "message_delta", delta: "最终答案" },
    ], "最终答案");
    expect(tl.map((e) => e.kind)).toEqual(["rag", "think", "tool"]);
    expect(tl[1]).toMatchObject({ kind: "think", text: "先查文献，再看配体" });
    expect(tl[2]).toMatchObject({ kind: "tool", name: "kb_search", ok: true, summary: "命中 3 条", durationMs: 120 });
  });

  it("drops the final-answer duplicate think entry but keeps intermediate text", () => {
    const tl = buildTimeline([
      { type: "message_delta", delta: "中间判断" },
      { type: "tool_call_start", callId: "c1", name: "spectra_fit", args: "{}" },
      { type: "message_delta", delta: "最终答案" },
    ], "最终答案");
    expect(tl.map((e) => e.kind)).toEqual(["think", "tool"]);
    expect((tl[0] as any).text).toBe("中间判断");
  });

  it("handles missing events and unclosed tool calls", () => {
    expect(buildTimeline(undefined)).toEqual([]);
    const tl = buildTimeline([{ type: "tool_call_start", callId: "c9", name: "comsol_study_solve" }]);
    expect(tl).toHaveLength(1);
    expect((tl[0] as any).ok).toBeUndefined();
  });

  it("hasTrace reflects kb hits even without events", () => {
    expect(hasTrace(undefined, [{ id: "x" }])).toBe(true);
    expect(hasTrace([], [])).toBe(false);
  });
});
