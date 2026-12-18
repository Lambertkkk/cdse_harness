# -*- coding: utf-8 -*-
"""本地论文全文知识库（SQLite FTS5，与 kb.py 的 BM25 层并行）。

为什么不用 kb.add_pdf 塞进 BM25：947 篇全量切片会让启动索引与内存暴涨（见审查记录）。
本层只管「本地下载的 PDF 原文」：按 sha256 去重、断点续跑、元数据从 catalog/下载日志补齐，
检索走 FTS5（中文单字空格化 + 双字短语，英文词加前缀），结果在 service._kb_search 与 BM25 合并。

红线：切片是原文片段（kind 仍为文献证据），数值结论须回原文核对；扫描版无文本层直接跳过并计数。
"""
from __future__ import annotations

import csv
import hashlib
import pathlib
import re
import sqlite3
import threading
import time

from . import literature
from .kb import SYNONYMS

REPO = pathlib.Path(__file__).resolve().parents[2]
DB_PATH = REPO / "data" / "paper_kb.sqlite3"
DEFAULT_ROOT = REPO.parent / "CdSe文献2016-2026" / "文献PDF_2016-2026_OA"

CHUNK_SIZE = 1800
CHUNK_OVERLAP = 200
MIN_CHUNK_CHARS = 120

_HAN = chr(0x4E00) + chr(45) + chr(0x9FFF)
_HAN_RUN = re.compile(rf"[{_HAN}]+")
_WORD_RE = re.compile(r"[a-z0-9]+")
_HAN_SEQ = re.compile(rf"[{_HAN}]+")


# ---------------- 文本处理（纯函数，可测） ----------------
def fts_index_text(text: str) -> str:
    """把连续汉字逐字空格化（运行两端补空格，防与英文粘成一个 token），使 FTS5 能按双字短语命中中文。"""
    spaced = _HAN_RUN.sub(lambda m: " " + " ".join(m.group(0)) + " ", text or "")
    return re.sub(r" {2,}", " ", spaced).strip()


def build_fts_query(query: str) -> str:
    """把混合查询转成 FTS5 MATCH 表达式：英文词前缀匹配 + 汉字双字短语，整体 OR 交 bm25() 排序。

    用 OR 而非 AND：真实提问（「油酸对 COC 相容性怎么样」）几乎不会每词都出现在同一切片里，
    AND 会大面积漏检；相关性由 FTS5 bm25 排名承担。
    """
    q = (query or "").lower()
    parts: list[str] = []
    for w in _WORD_RE.findall(q):
        if len(w) >= 2:
            parts.append(f"{w}*")
    for seq in _HAN_SEQ.findall(q):
        if len(seq) == 1:
            parts.append(f'"{seq}"')
        else:
            parts.extend(f'"{seq[i]} {seq[i + 1]}"' for i in range(len(seq) - 1))
    # 领域同义词：中文词命中时补英文同义词（全文以英文居多）
    for zh, words in SYNONYMS.items():
        if zh in q:
            parts.extend(f"{w}*" for w in words if w.isalnum())
    return " OR ".join(dict.fromkeys(parts))


def chunk_text(text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    """按页文本滑窗切片：优先在句末/换行处断开，太短的尾片丢弃。"""
    t = re.sub(r"[ \t]+", " ", text or "").strip()
    if len(t) < MIN_CHUNK_CHARS:
        return []
    out = []
    start = 0
    while start < len(t):
        end = min(len(t), start + size)
        if end < len(t):
            cut = max(t.rfind("\n", start + int(size * 0.6), end), t.rfind(". ", start + int(size * 0.6), end))
            if cut > start:
                end = cut + 1
        chunk = t[start:end].strip()
        if len(chunk) >= MIN_CHUNK_CHARS:
            out.append(chunk)
        if end >= len(t):
            break
        start = max(start + 1, end - overlap)
    return out


# ---------------- 存储 ----------------
def _connect(db_path=None):
    p = pathlib.Path(db_path) if db_path else DB_PATH
    p.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(str(p), timeout=30)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    return con


def _ensure_schema(con):
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS papers (
            paper_id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, filename TEXT,
            title TEXT, doi TEXT, year INTEGER, venue TEXT,
            pages INTEGER, chars INTEGER, n_chunks INTEGER,
            size INTEGER, mtime REAL, status TEXT, imported_at REAL);
        CREATE TABLE IF NOT EXISTS chunks (
            chunk_id TEXT PRIMARY KEY, paper_id TEXT NOT NULL, page INTEGER, idx INTEGER, text TEXT);
        CREATE INDEX IF NOT EXISTS idx_chunks_paper ON chunks(paper_id);
        CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(chunk_id UNINDEXED, text, title);
        """
    )
    con.commit()


def _sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


# ---------------- 元数据 ----------------
def _catalog_maps():
    """catalog.sqlite3 的 papers 表 → sha / path 索引（只读）。"""
    by_sha, by_path = {}, {}
    db = REPO / "data" / "catalog.sqlite3"
    if not db.exists():
        return by_sha, by_path
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
        for doi, title, year, venue, sha, path in con.execute(
                "SELECT doi,title,year,venue,sha256,path FROM papers"):
            row = {"doi": doi or "", "title": title or "", "year": year, "venue": venue or ""}
            if sha:
                by_sha[sha] = row
            if path:
                by_path[str(pathlib.Path(path)).lower()] = row
        con.close()
    except sqlite3.Error:
        pass
    return by_sha, by_path


def _download_log_maps(pdf_root: pathlib.Path):
    """download_log.csv（成功行）→ sha / 文件名索引。"""
    by_sha, by_name = {}, {}
    log = pdf_root / "download_log.csv"
    if log.exists():
        try:
            with open(log, encoding="utf-8-sig", newline="") as f:
                for r in csv.DictReader(f):
                    if (r.get("status") or "") != "成功":
                        continue
                    row = {"doi": (r.get("doi") or "").strip(),
                           "year": _to_year(r.get("year")), "title": "", "venue": ""}
                    if r.get("sha256"):
                        by_sha[r["sha256"]] = row
                    if r.get("file"):
                        by_name[pathlib.Path(r["file"]).name.lower()] = row
        except Exception:  # noqa: BLE001  日志损坏不阻断导入
            pass
    return by_sha, by_name


def _to_year(v):
    try:
        y = int(str(v or "")[:4])
        return y if 1900 <= y <= 2100 else None
    except (TypeError, ValueError):
        return None


_REF_HEADING = re.compile(r"(?im)^\s*(references|bibliography|参考文献)\s*[:：]?\s*$")


def _before_references(text: str) -> str:
    """截掉页内 References 段之后的内容再切片：参考文献条目不是论据，入库只会稀释检索。"""
    m = _REF_HEADING.search(text or "")
    if m and m.start() > 200:
        return text[:m.start()]
    return text or ""


def _is_reference_chunk(text: str) -> bool:
    head = (text or "")[:400]
    if _REF_HEADING.search(head):
        return True
    return head.lstrip().lower().startswith(("references", "bibliography"))


def _guess_title(path: pathlib.Path) -> str:
    stem = re.sub(r"^\d{4}-\d{2}-\d{2}_", "", path.stem)
    return stem.replace("_", " ").strip() or path.stem


# ---------------- 导入 ----------------
def resolve_pdf_root(root=None) -> pathlib.Path:
    r = pathlib.Path(root) if root else DEFAULT_ROOT
    if not r.exists() and (r.parent / "文献PDF_2016-2026_OA").exists():
        r = r.parent / "文献PDF_2016-2026_OA"
    return r


def import_papers(root=None, limit=None, db_path=None, on_progress=None):
    """同步导入（可续跑）：已入库（同 sha，或同路径+size+mtime）跳过。返回统计 dict。"""
    pdf_root = resolve_pdf_root(root)
    if not pdf_root.exists():
        raise ValueError(f"论文目录不存在：{pdf_root}")
    files = sorted(pdf_root.rglob("*.pdf"))
    by_sha_cat, by_path_cat = _catalog_maps()
    by_sha_log, by_name_log = _download_log_maps(pdf_root)
    con = _connect(db_path)
    _ensure_schema(con)
    existing_sha = {r[0] for r in con.execute("SELECT paper_id FROM papers")}
    existing_path = {r[0]: (r[1], r[2]) for r in con.execute("SELECT path,size,mtime FROM papers")}
    stats = {"ok": True, "root": str(pdf_root), "scanned": 0, "imported": 0,
             "skipped_existing": 0, "skipped_no_text": 0, "errors": 0, "chunks": 0}
    try:
        for path in files:
            if limit is not None and stats["scanned"] >= int(limit):
                break
            stats["scanned"] += 1
            st = path.stat()
            prev = existing_path.get(str(path))
            if prev and prev[0] == st.st_size and prev[1] is not None and abs(prev[1] - st.st_mtime) < 1:
                stats["skipped_existing"] += 1
                if on_progress:
                    on_progress(stats, path.name)
                continue
            sha = _sha256_file(path)
            if sha in existing_sha:
                stats["skipped_existing"] += 1
                if on_progress:
                    on_progress(stats, path.name)
                continue
            meta = by_sha_cat.get(sha) or by_sha_log.get(sha) or by_path_cat.get(str(path).lower()) \
                or by_name_log.get(path.name.lower()) or {}
            try:
                pages = literature.pdf_text(str(path))
            except Exception:  # noqa: BLE001  单篇失败不中断整批
                stats["errors"] += 1
                if on_progress:
                    on_progress(stats, path.name)
                continue
            all_text_len = sum(len(p.get("text") or "") for p in pages)
            title = (meta.get("title") or "").strip() or _guess_title(path)
            chunks_idx = 0
            with con:  # 每篇一事务：中途断也没半篇数据
                con.execute(
                    "INSERT OR REPLACE INTO papers(paper_id,path,filename,title,doi,year,venue,"
                    "pages,chars,n_chunks,size,mtime,status,imported_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (sha, str(path), path.name, title, meta.get("doi") or "",
                     meta.get("year"), meta.get("venue") or "", len(pages), all_text_len, 0,
                     st.st_size, st.st_mtime, "ok" if all_text_len >= 500 else "no_text", time.time()))
                if all_text_len >= 500:
                    rows = []
                    for p in pages:
                        for piece in chunk_text(_before_references(p.get("text") or "")):
                            cid = f"{sha[:16]}:p{p['page']}:c{chunks_idx}"
                            rows.append((cid, sha, p["page"], chunks_idx, piece))
                            chunks_idx += 1
                    con.executemany("INSERT OR IGNORE INTO chunks VALUES(?,?,?,?,?)", rows)
                    con.executemany(
                        "INSERT OR IGNORE INTO chunks_fts(chunk_id,text,title) VALUES(?,?,?)",
                        [(cid, fts_index_text(txt), title) for cid, _, _, _, txt in rows])
                    con.execute("UPDATE papers SET n_chunks=? WHERE paper_id=?", (chunks_idx, sha))
            existing_sha.add(sha)
            existing_path[str(path)] = (st.st_size, st.st_mtime)
            if all_text_len >= 500:
                stats["imported"] += 1
                stats["chunks"] += chunks_idx
            else:
                stats["skipped_no_text"] += 1
            if on_progress:
                on_progress(stats, path.name)
    finally:
        con.close()
    stats["total_in_db"] = stats_count(db_path)["n_papers"]
    return stats


def stats_count(db_path=None):
    p = pathlib.Path(db_path) if db_path else DB_PATH
    if not p.exists():
        return {"n_papers": 0, "n_chunks": 0, "n_with_text": 0}
    con = _connect(db_path)
    try:
        _ensure_schema(con)
        n, nc, nw = con.execute(
            "SELECT (SELECT COUNT(*) FROM papers), (SELECT COUNT(*) FROM chunks), "
            "(SELECT COUNT(*) FROM papers WHERE status='ok')").fetchone()
        return {"n_papers": int(n or 0), "n_chunks": int(nc or 0), "n_with_text": int(nw or 0)}
    finally:
        con.close()


# ---------------- 检索 / 列表 / 删除 ----------------
def _fetch_rows(query, limit, db_path=None):
    p = pathlib.Path(db_path) if db_path else DB_PATH
    if not p.exists():
        return []
    match = build_fts_query(query)
    if not match:
        return []
    con = _connect(db_path)
    try:
        _ensure_schema(con)
        return con.execute(
            "SELECT c.chunk_id, c.page, c.text, pa.title, pa.doi, pa.year, pa.venue, pa.path, "
            "bm25(chunks_fts) AS score FROM chunks_fts "
            "JOIN chunks c ON c.chunk_id = chunks_fts.chunk_id "
            "JOIN papers pa ON pa.paper_id = c.paper_id "
            "WHERE chunks_fts MATCH ? ORDER BY score LIMIT ?",
            (match, max(1, int(limit)))).fetchall()
    except sqlite3.Error:
        return []
    finally:
        con.close()


def search(query, limit=8, db_path=None, include_text=False):
    """FTS 检索；参考文献切片降权（排到正文切片之后）。include_text 时附全文（供数值抽取内部用）。"""
    from .kb import _snippet, tokenize
    rows = _fetch_rows(query, max(int(limit) * 3, int(limit)), db_path)
    if not rows:
        return []
    # 参考文献切片（存量库里可能已有）统一排后：正文优先，参考文献只在正文不足时补位
    rows = sorted(rows, key=lambda r: (1 if _is_reference_chunk(r[2]) else 0,))
    q_toks = tokenize(query)
    out = []
    for cid, page, text, title, doi, year, venue, path, score in rows:
        item = {"id": f"paper:{cid}", "title": f"{title} (p.{page})",
                "snippet": _snippet(text, q_toks), "source": path,
                "source_type": "local_paper", "doi": doi or "", "year": year or "",
                "venue": venue or "", "page": page, "score": round(-float(score or 0), 3)}
        if include_text:
            item["text"] = text
        out.append(item)
    return out[:int(limit)]


# ---------------- 按需数值抽取（点名体系后现查现抽，带页码定位） ----------------
_VALUE_PATTERNS: dict[str, list[tuple[str, str]]] = {
    "plqy": [(r"(?:quantum yield|plqy|photoluminescence quantum efficiency)[^.\n]{0,60}?(\d+(?:\.\d+)?)\s*%", "%"),
             (r"(\d+(?:\.\d+)?)\s*%[^.\n]{0,40}?(?:quantum yield|plqy)", "%")],
    "retention": [(r"(?:retention|retained|remaining)[^.\n]{0,60}?(\d+(?:\.\d+)?)\s*%", "%"),
                  (r"(\d+(?:\.\d+)?)\s*%[^.\n]{0,40}?(?:retention|retained)", "%")],
    "peak": [(r"(?:emission peak|peak wavelength|emission maximum|photoluminescence peak)[^.\n]{0,60}?(\d{3}(?:\.\d+)?)\s*nm", "nm"),
             (r"(\d{3}(?:\.\d+)?)\s*nm[^.\n]{0,40}?(?:emission|peak wavelength)", "nm")],
    "fwhm": [(r"(?:fwhm|full width at half.maximum)[^.\n]{0,60}?(\d+(?:\.\d+)?)\s*nm", "nm"),
             (r"(\d+(?:\.\d+)?)\s*nm[^.\n]{0,40}?(?:fwhm|full width)", "nm")],
}


def extract_values(query, metric=None, limit=20, db_path=None):
    """从全文切片里按需抽取报告数值（PLQY/保持率/峰位/FWHM），每条带页码与原文句。

    只做「检索 + 正则定位」，数值为原文报告值（kind=reported），不跨论文拼接、不做换算。
    """
    wanted = [metric] if metric in _VALUE_PATTERNS else list(_VALUE_PATTERNS)
    hits = search(query, limit=40, db_path=db_path, include_text=True)
    records, seen = [], set()
    for hit in hits:
        text = hit.get("text") or ""
        if _is_reference_chunk(text):
            continue
        sentences = [s.strip() for s in re.split(r"(?<=[.!?。])\s+|\n+", text) if s.strip()]
        title = re.sub(r"\s*\(p\.\d+\)\s*$", "", hit.get("title") or "")
        for sent in sentences:
            low = sent.lower()
            for mname in wanted:
                for pat, unit in _VALUE_PATTERNS[mname]:
                    m = re.search(pat, low)
                    if not m:
                        continue
                    value = float(m.group(1))
                    key = (hit.get("doi") or title, mname, value, sent[:60])
                    if key in seen:
                        continue
                    seen.add(key)
                    records.append({
                        "metric": mname, "value": value, "unit": unit,
                        "title": title, "doi": hit.get("doi") or "", "year": hit.get("year") or "",
                        "page": hit.get("page"), "snippet": sent[:220],
                        "kind": "reported", "source_type": "literature_extraction",
                    })
                    break
            if len(records) >= int(limit):
                break
        if len(records) >= int(limit):
            break
    return {"ok": True, "query": query, "metric": metric, "n": len(records), "records": records,
            "source_type": "literature_extraction",
            "note": "数值为原文报告值（reported），须回原文页码核对；不跨论文拼接计算。"}


def list_papers(query="", limit=100, offset=0, db_path=None):
    p = pathlib.Path(db_path) if db_path else DB_PATH
    if not p.exists():
        return {"papers": [], "total": 0}
    con = _connect(db_path)
    try:
        _ensure_schema(con)
        where, args = "", []
        if query:
            where = "WHERE (title LIKE ? OR doi LIKE ? OR filename LIKE ?)"
            args = [f"%{query}%"] * 3
        total = con.execute(f"SELECT COUNT(*) FROM papers {where}", args).fetchone()[0]
        rows = con.execute(
            f"SELECT paper_id,filename,title,doi,year,venue,pages,n_chunks,status,path FROM papers {where} "
            "ORDER BY imported_at DESC LIMIT ? OFFSET ?", args + [int(limit), int(offset)]).fetchall()
    finally:
        con.close()
    keys = ("id", "filename", "title", "doi", "year", "venue", "pages", "n_chunks", "status", "path")
    return {"papers": [dict(zip(keys, r)) for r in rows], "total": int(total)}


def delete_paper(paper_id, db_path=None):
    con = _connect(db_path)
    try:
        _ensure_schema(con)
        with con:
            cur = con.execute("DELETE FROM papers WHERE paper_id=?", (paper_id,))
            con.execute("DELETE FROM chunks WHERE paper_id=?", (paper_id,))
            con.execute("DELETE FROM chunks_fts WHERE chunk_id LIKE ?", (f"{paper_id[:16]}:%",))
        return {"ok": cur.rowcount > 0}
    finally:
        con.close()


# ---------------- 后台任务 ----------------
_JOB = {"running": False, "total": 0, "done": 0, "imported": 0, "skipped": 0,
        "errors": 0, "chunks": 0, "current": "", "started_at": None, "finished_at": None, "error": ""}
_JOB_LOCK = threading.Lock()


def job_status():
    with _JOB_LOCK:
        return dict(_JOB)


def start_import(root=None, limit=None, db_path=None):
    with _JOB_LOCK:
        if _JOB["running"]:
            return dict(_JOB)
        _JOB.update({"running": True, "total": 0, "done": 0, "imported": 0, "skipped": 0,
                     "errors": 0, "chunks": 0, "current": "", "started_at": time.time(),
                     "finished_at": None, "error": ""})

    def _progress(stats, current):
        with _JOB_LOCK:
            _JOB["done"] = stats["scanned"]
            _JOB["imported"] = stats["imported"]
            _JOB["skipped"] = stats["skipped_existing"] + stats["skipped_no_text"]
            _JOB["errors"] = stats["errors"]
            _JOB["chunks"] = stats["chunks"]
            _JOB["current"] = current

    def _run():
        try:
            with _JOB_LOCK:
                _JOB["total"] = len(list(resolve_pdf_root(root).rglob("*.pdf")))
            import_papers(root=root, limit=limit, db_path=db_path, on_progress=_progress)
        except Exception as exc:  # noqa: BLE001
            with _JOB_LOCK:
                _JOB["error"] = f"{type(exc).__name__}: {exc}"
        finally:
            with _JOB_LOCK:
                _JOB["running"] = False
                _JOB["finished_at"] = time.time()

    threading.Thread(target=_run, daemon=True, name="paper-kb-import").start()
    return job_status()
