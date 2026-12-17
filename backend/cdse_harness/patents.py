# -*- coding: utf-8 -*-
"""专利样本检索(本项目 32 件定向核实样本)。

口径警告：这是**定向样本不是全量库**。本模块只做存在性检索与
风险旗标提示，禁止据此报申请量/趋势/排名，禁止作侵权结论。
"""
import csv
import pathlib
import re

DEFAULT_PATENT_CSV = pathlib.Path(__file__).resolve().parents[2] / "data" / "patents_curated_sample.csv"
COC_RE = re.compile(r"cyclo\s*olefin|环烯烃|降冰片烯|\bCOC\b|\bCOP\b|norbornene", re.I)


def load_patents(path=None):
    p = pathlib.Path(path) if path else DEFAULT_PATENT_CSV
    if not p.exists():
        return [], None
    with open(p, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f)), str(p)


def search_patents(keywords, rows=None, limit=5):
    if rows is None:
        rows, src = load_patents()
    else:
        src = "(in-memory)"
    if isinstance(keywords, str):
        terms = [t for t in re.split(r"\s+", keywords) if len(t) >= 2]
    else:
        terms = list(keywords)
    out = []
    for r in rows:
        text = ((r.get("title") or "") + " " + (r.get("snippet") or ""))
        hits = [t for t in terms if re.search(re.escape(t), text, re.I)]
        if hits:
            out.append({
                "publication_number": r.get("publication_number", ""),
                "title": r.get("title", ""), "assignee": r.get("assignee", ""),
                "priority_date": r.get("priority_date", ""),
                "matched_terms": hits,
                "coc_relevant": bool(COC_RE.search(text)),
                "snippet": (r.get("snippet") or "")[:240],
                "source_type": "patent_sample_evidence",
            })
    out.sort(key=lambda x: (not x["coc_relevant"], x["priority_date"]))
    return {"source_csv": src, "n_sample_loaded": len(rows),
            "results": out[:limit],
            "warning": "32件定向样本, 非全量; 仅作存在性证据, 不报总量/排名, 不作侵权判断"}
