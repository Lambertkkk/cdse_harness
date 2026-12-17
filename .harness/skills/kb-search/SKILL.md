---
name: kb-search
description: 材料学知识库（BM25）检索：curated CdSe 前沿知识 + 本地 8215 条语料摘要 + 用户笔记/PDF。
---

# 知识库检索流程

触发：概念/原理/前沿问题（如"配体交换是什么""Brus 方程参数""COC 界面怎么适配"），或对话开始需要背景知识。

步骤：
1. 先 `kb_search`（对话中也会自动注入 top-6 片段做 RAG 上下文）。
2. 返回片段标注 `source_type`（curated_knowledge / literature_evidence / user_note）与 `doi`。
3. 回答时注明来源类型；涉及数值仍以工具结果或原文为准，知识库片段只作解释与线索。
4. 用户新发现的经验可用 `kb_add_note` 入库；PDF 用 `literature_extract` + `/api/kb/add_pdf` 切片入库。

红线：curated 条目是整理归纳不是实测；宽层语料只有标题+摘要，禁止据此编造具体数值。
