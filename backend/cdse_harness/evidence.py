# -*- coding: utf-8 -*-
"""文献证据检索(RAG-lite, 离线关键词打分)。

设计约束(项目红线)：只返回标题+摘要中真实命中的记录与上下文片段，
不生成摘要、不补数字。每条证据必须能回到 DOI / paper_id 复核。
默认数据源：知识库（kb.py BM25 层 + paper_kb FTS5 全文层，与对话 RAG 同源）。
仅当显式传入 evidence_path/rows 或设置 QD_EVIDENCE_CSV 时，才走旧 CSV 索引
（单测与显式导入用）；data/sample_evidence.csv 的 12 篇演示子集不再默认。
"""
import csv
import os
import pathlib
import re


def default_evidence_paths():
    here = pathlib.Path(__file__).resolve()
    repo = here.parents[2]
    cands = []
    if os.environ.get("QD_EVIDENCE_CSV"):
        cands.append(pathlib.Path(os.environ["QD_EVIDENCE_CSV"]))
    cands.append(repo / "data" / "sample_evidence.csv")
    cands.append(repo.parent / "CdSe_QD_KG_Project" / "02_文献数据库" / "broad_corpus_ta-cdse-qd_2010-2026.csv")
    return cands


def load_evidence_rows(path=None):
    if path is None:
        for c in default_evidence_paths():
            if c.exists():
                path = c
                break
    if path is None or not pathlib.Path(path).exists():
        return [], None
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    return rows, str(path)


def _snippet(text, term, width=90):
    m = re.search(re.escape(term), text, re.I)
    if not m:
        return ""
    s = max(0, m.start() - width)
    return text[s:m.end() + width].replace("\n", " ").strip()


def search_evidence_kb(query, limit=5):
    """默认证据检索：知识库合并层（BM25 摘要层 + 本地论文全文 FTS5，与 service._kb_search 同源）。"""
    q = query if isinstance(query, str) else " ".join(str(x) for x in (query_terms_to_str(query) or []))
    try:
        from .kb import get_kb
        from . import paper_kb
        kb = get_kb()
        bm = kb.search(q, limit=max(int(limit) * 2, int(limit))).get("results", [])
        try:
            pk = paper_kb.search(q, limit=max(int(limit) * 2, int(limit)))
        except Exception:  # noqa: BLE001  全文库未建时只走 BM25 层
            pk = []
    except Exception:  # noqa: BLE001
        return {"source_csv": "knowledge_base", "n_rows_loaded": 0, "results": []}
    seen_ids = set()
    per_paper: dict[str, int] = {}
    out = []
    for hit in list(bm) + list(pk):
        hid = hit.get("id")
        if hid in seen_ids:
            continue
        seen_ids.add(hid)
        if hit.get("source_type") == "local_paper":
            key = str(hit.get("doi") or hit.get("title") or hid).strip().lower()
            if per_paper.get(key, 0) >= 2:
                continue
            per_paper[key] = per_paper.get(key, 0) + 1
        out.append({
            "score": hit.get("score", 0), "matched_terms": [],
            "paper_id": hit.get("id", ""), "doi": hit.get("doi") or "",
            "title": hit.get("title") or "", "year": hit.get("year") or "",
            "venue": hit.get("venue") or "", "type": hit.get("source_type") or "",
            "snippet": hit.get("snippet") or "",
            "source_type": hit.get("source_type") or "literature_evidence",
        })
        if len(out) >= int(limit):
            break
    return {"source_csv": "knowledge_base", "n_rows_loaded": getattr(kb, "n", len(bm)), "results": out}


def query_terms_to_str(terms):
    return [str(t) for t in terms] if isinstance(terms, (list, tuple)) else []


def search_evidence(query_terms, rows=None, limit=5, evidence_path=None):
    """query_terms: 字符串(空格分隔)或词列表。默认走知识库；显式 rows/path/环境变量才走 CSV 索引。"""
    if rows is None and evidence_path is None and not os.environ.get("QD_EVIDENCE_CSV"):
        return search_evidence_kb(query_terms, limit=limit)
    if rows is None:
        rows, src = load_evidence_rows(evidence_path)
    else:
        src = evidence_path or "(in-memory)"
    if isinstance(query_terms, str):
        terms = [t for t in re.split(r"\s+", query_terms) if len(t) >= 3]
    else:
        terms = list(query_terms)
    scored = []
    for r in rows:
        title = r.get("title") or ""
        abstract = r.get("abstract") or ""
        text_low = (title + " " + abstract).lower()
        hits, score = [], 0
        for t in terms:
            tl = t.lower()
            in_title = tl in title.lower()
            in_abs = tl in abstract.lower()
            if in_title:
                score += 3
                hits.append(t)
            elif in_abs:
                score += 1
                hits.append(t)
        if score:
            snip = ""
            for t in hits:
                snip = _snippet(title + " " + abstract, t)
                if snip:
                    break
            scored.append({
                "score": score, "matched_terms": hits,
                "paper_id": r.get("paper_id", ""), "doi": r.get("doi", ""),
                "title": title, "year": r.get("year", ""), "venue": r.get("venue", ""),
                "type": r.get("type", ""), "snippet": snip,
                "source_type": "literature_evidence",
            })
    scored.sort(key=lambda x: (-x["score"], -(int(x["year"]) if str(x["year"]).isdigit() else 0)))
    return {"source_csv": src, "n_rows_loaded": len(rows), "results": scored[:limit]}
