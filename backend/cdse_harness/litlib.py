# -*- coding: utf-8 -*-
"""本地文献库（手册 v2 §4 / §6 / §27）。

三件事：
1. 清点：扫描本地 PDF 目录，算 sha256，抽 DOI / 标题 / 年份（只看首页前 3 页文本）；
2. 入库：写入 catalog.papers（DOI 小写去前缀，无 DOI 用标题哈希），可同时入知识库（kb.add_pdf）；
3. RIS 导入：Zotero/教学包导出的 RIS → papers 表，DOI 去重，状态机
   candidate（新）/ duplicate（DOI 已存在）/ review（缺题名或非 10.x DOI）。

边界（按手册）：
- 只扫指定目录，不扫整个磁盘；LYSO、医疗器械等无关 PDF 不进来；
- 未做 OCR：文本层为空的扫描版只登记题录，不伪造正文；
- 不删除原始 PDF，只在库中登记路径与哈希；
- 论文全文只用于本地检索，不随仓库分发（PDF 本身不复制）。
"""
from __future__ import annotations

import csv
import hashlib
import json
import pathlib
import re
import time

from . import catalog

# 默认扫描目录（= 本地 CdSe 文献目录）。可在调用时覆盖。
DEFAULT_PDF_ROOTS = [
    pathlib.Path(__file__).resolve().parents[3] / "CdSe_QD_KG_Project" / "09_入门与综述文献",
]
# OA 批量下载目录（download_log.csv + 分年 PDF）。用日志直接入库，避免逐篇解析 900+ PDF。
DEFAULT_OA_DIR = pathlib.Path(__file__).resolve().parents[3] / "CdSe文献2016-2026"

_DOI_RE = re.compile(r"\b10\.\d{4,9}/[^\s\"'<>\]\)]+", re.I)


def _doi_from_text(text):
    m = _DOI_RE.search(text or "")
    if not m:
        return ""
    return m.group(0).rstrip(".,;：:）)]").lower()


def _title_from_text(text):
    """从首页文本选标题。

   PDF 首页往往还有期刊名、版权行、引用提示（"Please cite this..."）、作者行，
   "取最长一行"会把引用提示选成标题（已实测）。这里按行打分：
   - 命中水印/期刊/版权/收稿等关键词 → 重罚；
   - 以 "Please cite"、"Cite this"、"Journal" 开头 → 直接排除；
   - 带作者分隔符（逗号/and/& 多、含数字上标）→ 降分；
   - 行越靠上（首页前 5 行之后到 20 行）且词数中等（5–20 词）→ 加分。
  返回 "" 表示无法判断，调用方会退回文件名。
  """
    lines = [l.strip() for l in (text or "").splitlines() if l.strip()]
    bad_head = re.compile(r"^(please cite|cite this|to cite|open access|article|research article|review|"
                          r"journal impact|volume|vol\.|issue|www\.|https?://|©|copyright|"
                          r"received|accepted|published|available online)", re.I)
    bad_any = re.compile(r"(doi|©|copyright|creative commons|elsevier|springer|wiley|nature|"
                         r"american chemical society|acs publications|royal society of chemistry|"
                         r"received|accepted|published online|download|page \d+|"
                         r"supported by|基金|收稿)", re.I)
    best, best_score = "", -1e9
    for i, l in enumerate(lines[:22]):
        if bad_head.search(l) or bad_any.search(l):
            continue
        if len(l) < 20 or len(l) > 220:
            continue
        words = len(re.findall(r"[A-Za-z0-9]+", l))
        score = 0.0
        score += max(0, 12 - i) * 0.4          # 靠前加分
        if 6 <= words <= 22:
            score += 4.0                       # 标题词数
        elif words < 4:
            score -= 6.0                       # 多半是作者行/页眉
        if re.search(r"\b(and|with|for|of|in|by|via|from|to|under)\b", l, re.I):
            score += 2.0
        if re.search(r"[,;]| et al\.|&\s*\w|^[A-Z][a-z]+ [A-Z]\.", l):
            score -= 3.0                       # 作者行特征
        if re.search(r"\d", l) and not re.search(r"\b(2|3|CdSe|ZnS|InP|Pb|CH3|COC)\b", l):
            score -= 1.5
        if score > best_score:
            best_score, best = score, l
    return best.strip()

def _year_from_text(text):
    m = re.search(r"\b(19[89]\d|20[0-4]\d)\b", text or "")
    return int(m.group(1)) if m else None


def _year_from_name(name):
    m = re.search(r"^(20[0-4]\d)[_-]", name or "")
    return int(m.group(1)) if m else None


def _title_from_name(name):
    """从文件名还原标题（本地库文件名多为「日期_标题」或「年份_DOI_标题」）。

    只在前置 token 是日期 / DOI 片段 / arxiv 编号时剥掉，剩余部分下划线转空格。
    通用下载名（1-s2.0-...-main、uuid）返回 ""。
    """
    stem = re.sub(r"\.pdf$", "", name or "")
    if not stem or re.match(r"^[0-9a-f-]{16,}$", stem, re.I):
        return ""
    # 先按 _/空白 切；日期日期形如 2026-12-09 的整块再按 - 拆开
    raw_parts = re.split(r"[_\s]+", stem)
    parts = []
    for tok in raw_parts:
        if re.match(r"^\d{4}-\d{2}-\d{2}$", tok):
            parts.extend(tok.split("-"))
        else:
            parts.append(tok)
    keep = []
    started = False
    for tok in parts:
        low = tok.lower()
        if not started:
            is_num = bool(re.match(r"^\d{4}$", tok))
            is_date = bool(re.match(r"^\d{2}$", tok))
            is_doi = bool(re.match(r"^(10|arxiv)$", low)) or bool(re.match(r"^\d{4,9}$", tok))
            is_suffix = bool(re.match(r"^(x|v\d+)$", low))
            if is_num or is_date or is_doi or is_suffix or low in ("s", "main") or re.match(r"^s\d+$", low):
                continue
            started = True
        keep.append(tok)
    # DOI 片段（如 s40580 024 00412 x）可能在标题前：跳过纯数字/小写+数字 token
    while keep and (re.match(r"^[a-z]?[0-9]+$", keep[0]) or re.match(r"^[a-z]+$", keep[0]) and len(keep[0]) <= 3):
        keep.pop(0)
    title = " ".join(keep).replace("-", "-").strip()
    if len(keep) < 4 or len(title) < 25:
        return ""
    return title[0].upper() + title[1:]


def _best_title(head, name):
    """文本标题 vs 文件名标题：文本优先（多为原文标题），但若文本标题含明显
    版权/许可/作者行特征（"This article is licensed"、"Kyla C. Rutherford1" 等）
    则改用文件名还原的标题。"""
    t = _title_from_text(head)
    bad = re.search(r"(licensed under|this article|permits any|non-commercial|distribution and|"
                    r"creative commons|https?://|@|universit|department|institute|"
                    r"\b[A-Z][a-z]+ [A-Z]\.\s*[A-Z][a-z]+)", t or "", re.I)
    has_upper = bool(re.search(r"[A-Za-z]", t or ""))
    if t and not bad and len(t) >= 25:
        return t
    nt = _title_from_name(name)
    return nt or t or pathlib.Path(name).stem


def scan_pdfs(roots=None, max_files=2000):
    """扫描目录中的 PDF，返回清点结果（不写库）。"""
    roots = roots or DEFAULT_PDF_ROOTS
    out = []
    for root in roots:
        p = pathlib.Path(root)
        if not p.exists():
            continue
        for f in sorted(p.rglob("*.pdf")):
            if len(out) >= max_files:
                break
            try:
                data = f.read_bytes()
                sha = hashlib.sha256(data).hexdigest()
                from .literature import pdf_text
                pages = pdf_text(f, max_chars=20000)[:3]
                head = "\n".join(x.get("text") or "" for x in pages)
            except Exception as exc:  # noqa: BLE001
                out.append({"path": str(f), "name": f.name, "error": str(exc)})
                continue
            doi = _doi_from_text(head)
            out.append({
                "path": str(f), "name": f.name, "sha256": sha,
                "doi": doi,
                "title": _best_title(head, f.name),
                "year": _year_from_name(f.name) or _year_from_text(head),
                "n_pages": len(pages),
                "text_chars": len(head),
                "scanned_likely": len(head.strip()) < 200,
            })
    return {"ok": True, "n": len(out), "roots": [str(r) for r in roots], "items": out,
            "source_type": "pnpm" if False else "local_library_scan"}


def _norm_doi(doi):
    d = (doi or "").strip().lower()
    d = re.sub(r"^https?://(dx\.)?doi\.org/", "", d)
    d = re.sub(r"^doi:\s*", "", d)
    return d


def import_pdfs(roots=None, into_kb=False, db_path=None, max_files=2000):
    """把扫描到的 PDF 题录写入 catalog.papers（不复制 PDF，只登记路径与哈希）。"""
    res = scan_pdfs(roots, max_files=max_files)
    n_new = n_dup = 0
    for it in res["items"]:
        if it.get("error"):
            continue
        if it.get("doi"):
            key = "doi:" + it["doi"]
        else:
            key = "title:" + hashlib.sha256((it.get("title") or it["name"]).encode()).hexdigest()[:16]
        existing = catalog.papers(db_path)["papers"]
        dup = any(p["paper_key"] == key for p in existing) or any(
            p.get("sha256") == it["sha256"] for p in existing)
        if dup:
            n_dup += 1
            state = "duplicate"
        else:
            n_new += 1
            state = "candidate"
        catalog.add_paper({
            "paper_key": key, "doi": it.get("doi") or "",
            "title": it.get("title") or it["name"], "year": it.get("year"),
            "venue": "", "state": state, "sha256": it["sha256"], "path": it["path"],
        }, db_path=db_path)
        if into_kb:
            try:
                from .kb import get_kb
                get_kb().add_pdf(it["path"])
            except Exception:
                pass
    return {"ok": True, "n_scanned": res["n"], "n_new": n_new, "n_duplicate": n_dup,
            "into_kb": bool(into_kb), "source_type": "local_library_import",
            "note": "只登记题录与路径哈希；PDF 全文保留在本地，不进入仓库"}


def import_ris(path, db_path=None):
    """导入 RIS（Zotero 导出）。DOI 去重；缺题名或缺 10.x DOI 的标 review。"""
    p = pathlib.Path(path)
    text = p.read_text(encoding="utf-8-sig", errors="replace")
    records = []
    cur = {}
    for line in text.splitlines():
        if line.startswith("ER  -"):
            if cur:
                records.append(cur)
            cur = {}
            continue
        m = re.match(r"^([A-Z0-9]{2})  - (.*)$", line)
        if m:
            k, v = m.group(1), m.group(2).strip()
            cur.setdefault(k, []).append(v)
    if cur:
        records.append(cur)
    if not records:
        raise ValueError(f"{p.name}: 不是有效 RIS（没有 ER  - 记录）")
    seen = set()
    # 库内已有的 DOI（跨次导入去重）；与本次文件内重复一并算 duplicate
    from . import catalog as _catalog
    existing = {p["paper_key"] for p in _catalog.papers(db_path)["papers"]}
    papers = []
    for i, r in enumerate(records):
        title = " ".join(r.get("TI") or r.get("T1") or []).strip()
        doi = _norm_doi(" ".join(r.get("DO") or []))
        # 有些 RIS 把 DOI 只放在 UR 里
        if not doi:
            for u in r.get("UR") or []:
                m = _DOI_RE.search(u)
                if m:
                    doi = m.group(0).rstrip(".,;") .lower()
                    break
        year = None
        for key in ("PY", "Y1", "DA"):
            if r.get(key):
                m = re.search(r"(19|20)\d{2}", r[key][0])
                if m:
                    year = int(m.group(0))
                    break
        key = f"doi:{doi}" if doi.startswith("10.") else f"title:{hashlib.sha256((title or str(i)).encode()).hexdigest()[:16]}"
        state = "review" if (not title or not doi.startswith("10.")) else (
            "duplicate" if (doi in seen or key in existing) else "candidate")
        if state == "candidate":
            seen.add(doi)
        papers.append({
            "paper_key": key,
            "doi": doi, "title": title, "year": year,
            "venue": " ".join(r.get("JO") or r.get("JF") or r.get("T2") or []),
            "authors": "; ".join(r.get("AU") or r.get("A1") or []),
            "note": " ".join(r.get("N1") or []),
            "state": state, "sha256": None, "path": str(p),
        })
    for it in papers:
        catalog.add_paper(it, db_path=db_path)
    return {"ok": True, "file": p.name, "n_records": len(papers),
            "n_candidate": sum(1 for x in papers if x["state"] == "candidate"),
            "n_duplicate": sum(1 for x in papers if x["state"] == "duplicate"),
            "n_review": sum(1 for x in papers if x["state"] == "review"),
            "papers": [{k: x[k] for k in ("paper_key", "doi", "title", "year", "state")} for x in papers],
            "source_type": "ris_import"}


def coverage_report(db_path=None):
    """清点统计：按年份、有无 DOI、状态分组；标出缺项原因。"""
    ps = catalog.papers(db_path)["papers"]
    by_state = {}
    by_year = {}
    n_doi = 0
    for p in ps:
        by_state[p.get("state") or "unknown"] = by_state.get(p.get("state") or "unknown", 0) + 1
        y = str(p.get("year") or "未知")
        by_year[y] = by_year.get(y, 0) + 1
        if (p.get("doi") or "").startswith("10."):
            n_doi += 1
    return {
        "n": len(ps), "n_with_doi": n_doi, "n_without_doi": len(ps) - n_doi,
        "by_state": by_state, "by_year": dict(sorted(by_year.items())),
        "missing": {
            "doi": len(ps) - n_doi,
            "title": sum(1 for p in ps if not (p.get("title") or "").strip()),
            "year": sum(1 for p in ps if p.get("year") is None),
        },
        "source_type": "local_library_stats",
    }


def search_papers(query="", db_path=None, limit=30):
    """按标题/DOI 简单过滤（本地库题录，不查正文）。"""
    q = (query or "").strip().lower()
    ps = catalog.papers(db_path)["papers"]
    if q:
        ps = [p for p in ps if q in (p.get("title") or "").lower()
              or q in (p.get("doi") or "").lower()
              or q in (p.get("venue") or "").lower()]
    return {"query": query, "n": len(ps), "papers": ps[:limit],
            "source_type": "local_library_search"}


def import_oa_dir(oa_dir=None, db_path=None):
    """导入 OA 批量下载目录（D:\\CdSe\\CdSe文献2016-2026）。

    数据源：
    - 文献PDF_2016-2026_OA/download_log.csv（status=成功：doi/year/file/sha256）
    - merged_2016_2026.csv（标题/期刊/年份，可选）
    只登记题录与本地 PDF 路径，不复制文件，不解析正文。重复 DOI 标 duplicate。
    """
    root = pathlib.Path(oa_dir) if oa_dir else DEFAULT_OA_DIR
    pdf_root = root / "文献PDF_2016-2026_OA"
    log = pdf_root / "download_log.csv"
    if not log.exists():
        raise ValueError(f"找不到 download_log.csv：{log}")
    # 元数据：merged CSV 按 DOI 建索引
    meta = {}
    merged = root / "merged_2016_2026.csv"
    if merged.exists():
        with open(merged, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                d = (r.get("doi") or "").strip().lower()
                if d:
                    meta[d] = r
    from . import catalog as _catalog
    existing = {p["paper_key"] for p in _catalog.papers(db_path)["papers"]}
    seen = set()
    n_new = n_dup = n_missing = 0
    with open(log, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            if (r.get("status") or "") != "成功":
                continue
            doi = (r.get("doi") or "").strip().lower()
            rel = (r.get("file") or "").replace("\\", "/")
            if not doi or not rel:
                continue
            path = pdf_root / rel
            if not path.exists():
                n_missing += 1
                continue
            m = meta.get(doi, {})
            key = f"doi:{doi}"
            state = "duplicate" if (key in existing or doi in seen) else "candidate"
            if state == "candidate":
                seen.add(doi)
                n_new += 1
            else:
                n_dup += 1
            year = None
            try:
                year = int(m.get("year") or str(r.get("year") or "")[:4] or 0) or None
            except (TypeError, ValueError):
                year = None
            _catalog.add_paper({
                "paper_key": key, "doi": doi,
                "title": (m.get("title") or path.stem).strip(),
                "year": year, "venue": m.get("venue") or "",
                "state": state, "sha256": r.get("sha256") or None,
                "path": str(path),
            }, db_path=db_path)
    return {"ok": True, "dir": str(root), "n_new": n_new, "n_duplicate": n_dup,
            "n_missing_file": n_missing, "source_type": "local_library_import",
            "note": "OA 文献库按下载日志登记题录；PDF 不复制进仓库"}
