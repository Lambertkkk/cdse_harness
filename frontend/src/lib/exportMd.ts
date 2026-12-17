import type { Deliverable } from "./types";

/** 把任务实验单导出为 Markdown（组会/SI 可直接引用），纯函数便于测试。 */
export function deliverableToMarkdown(d: Deliverable, taskName?: string): string {
  const esc = (v: unknown) => String(v ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
  const out: string[] = [`# ${d.title}`, ""];
  if (taskName) out.push(`任务：${taskName}`, "");
  for (const s of d.sections || []) {
    out.push(`## ${s.title}`, "");
    if (s.type === "kv") {
      out.push("| 项 | 值 |", "| --- | --- |");
      for (const it of s.items || []) out.push(`| ${esc(it[0])} | ${esc(it[1])} |`);
      out.push("");
    } else if (s.type === "table") {
      const cols = s.columns || [];
      out.push(`| ${cols.map(esc).join(" | ")} |`, `| ${cols.map(() => "---").join(" | ")} |`);
      for (const row of s.rows || []) out.push(`| ${row.map(esc).join(" | ")} |`);
      out.push("");
      if (s.note) out.push(`> ${s.note}`, "");
    } else if (s.type === "list") {
      for (const it of s.items || []) out.push(`- ${String(it).replace(/^\d+\.\s*/, "")}`);
      out.push("");
    } else if (s.type === "image") {
      out.push(`![${esc(s.title)}](${esc(s.png || s.svg || s.overlay || "")})`, "");
      if (s.caption) out.push(s.caption, "");
    } else if (s.text) {
      out.push(s.text, "");
    }
  }
  if ((d.caveats || []).length) {
    out.push("## 注意事项", "");
    for (const c of d.caveats!) out.push(`- ${c}`);
    out.push("");
  }
  if ((d.sources || []).length) {
    out.push("## 来源", "", (d.sources || []).map((s) => s.type).join(" · "), "");
  }
  return out.join("\n");
}

export function downloadMarkdown(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[\\/:*?"<>|]/g, "_") || "deliverable.md";
  a.click();
  URL.revokeObjectURL(url);
}
