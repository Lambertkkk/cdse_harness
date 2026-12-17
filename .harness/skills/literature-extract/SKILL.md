---
name: literature-extract
description: 从 PDF 抽取配方/性能字段，逐条给原文页码定位，默认 pending 待人工确认。
---

# 文献抽取流程

触发：用户给出 PDF 路径或拖入 PDF，要求"抽取配方/性能/做表"。

步骤：
1. 规则抽取：`literature_extract`（pypdf 文本 → 正则字段 + 原文句子 + 页码）。
2. LLM 抽取（可选）：需已配置插件（Trae/DeepSeek…），走 /api/literature/run_llm。
3. 抽不到的字段保持 null；置信度 <0.5 的条目高亮。
4. 用户确认后才 `literature_approve`，状态改 approved。

红线：不得补全缺失数值；不得删除"未验证"标记；引用的数值必须给出 p.页码与原文句。
