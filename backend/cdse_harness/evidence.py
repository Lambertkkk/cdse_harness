# -*- coding: utf-8 -*-
"""文献证据检索(RAG-lite, 离线关键词打分)。

设计约束(项目红线)：只返回标题+摘要中真实命中的记录与上下文片段，
不生成摘要、不补数字。每条证据必须能回到 DOI / paper_id 复核。
默认数据源：环境变量 QD_EVIDENCE_CSV > 本仓库 data/sample_evidence.csv
> 邻近的 CdSe_QD_KG_Project 宽层语料(若存在)。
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


def search_evidence(query_terms, rows=None, limit=5, evidence_path=None):
    """query_terms: 字符串(空格分隔)或词列表。在 title+abstract 中打分检索。"""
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
