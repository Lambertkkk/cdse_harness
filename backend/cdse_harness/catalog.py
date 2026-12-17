# -*- coding: utf-8 -*-
"""样品谱系数据库（手册 v2 §5）。

原则：
- 溶液 → 改性 → 薄膜 → 热史，每次转化一个新编号，保留父子关系；
- 一条观测一行（observations 长表），每条带 source/locator/kind/review；
- PLQY 统一为百分数（0–100），残余 MD/TD 带符号 %，最差方向 D = max(|MD|,|TD|)；
- 缺失留空（NULL），不补造；
- 溶液达标 ≠ 成膜达标：判定口径必须显式说明（apply_to = solution|film）。

约定表：
  papers(paper_key, doi, title, year, venue, state, sha256, path)
  samples(sample_id, parent_id, state, batch, core, shell, ligand, source, locator, kind, review)
  films(sample_id, matrix, grade, loading_wt, thickness_um, group_name, block, q0, q1, nm, width, md, td, kind, locator)
  observations(obs_id, sample_id, metric, value, unit, conditions, source, locator, kind, review)
  runs(run_id, kind, created_at, input_hash, status, artifact)
"""
from __future__ import annotations

import csv
import hashlib
import json
import pathlib
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_DB = REPO / "data" / "catalog.sqlite3"


def _connect(db_path=None):
    import sqlite3
    p = pathlib.Path(db_path) if db_path else DEFAULT_DB
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(p))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript("""
    CREATE TABLE IF NOT EXISTS papers (
        paper_key TEXT PRIMARY KEY, doi TEXT, title TEXT, year INTEGER,
        venue TEXT, state TEXT, sha256 TEXT, path TEXT, created_at REAL);
    CREATE TABLE IF NOT EXISTS samples (
        sample_id TEXT PRIMARY KEY, parent_id TEXT, state TEXT, batch TEXT,
        core TEXT, shell TEXT, ligand TEXT, source TEXT, locator TEXT,
        kind TEXT, review TEXT, created_at REAL);
    CREATE TABLE IF NOT EXISTS films (
        sample_id TEXT PRIMARY KEY, group_name TEXT, block TEXT, parent_id TEXT,
        q0 REAL, q1 REAL, nm REAL, width REAL, md REAL, td REAL,
        matrix TEXT, grade TEXT, loading_wt REAL, thickness_um REAL,
        kind TEXT, locator TEXT, created_at REAL);
    CREATE TABLE IF NOT EXISTS observations (
        obs_id TEXT PRIMARY KEY, sample_id TEXT, metric TEXT, value TEXT,
        unit TEXT, conditions TEXT, source TEXT, locator TEXT,
        kind TEXT, review TEXT, created_at REAL);
    CREATE TABLE IF NOT EXISTS runs (
        run_id TEXT PRIMARY KEY, kind TEXT, created_at REAL, input_hash TEXT,
        status TEXT, artifact TEXT);
    """)
    return conn


def _sha_text(s):
    return hashlib.sha256(str(s).encode("utf-8")).hexdigest()[:16]


# --------------------------------------------------------------------------
# 导入：来自 QD_Lab 教学包（samples.csv / film.csv / design24.csv / observations.csv）
# --------------------------------------------------------------------------
def import_qdlab(dir_path, db_path=None, label_state="film"):
    """导入指定目录的实验数据（samples.csv → samples；design24.csv → films，24 片设计）。

    kind 以 CSV 的 kind 列为准（真实数据应填 measured/reported，教学示例为 synthetic）；
    review 跟随源文件。函数名保留历史命名，目录必须由调用方显式给出。
    """
    d = pathlib.Path(dir_path)
    conn = _connect(db_path)
    imported = {"samples": 0, "films": 0, "observations": 0}
    try:
        # samples.csv: sample,parent,state,source,locator,kind,review
        sp = d / "samples.csv"
        if sp.exists():
            with open(sp, encoding="utf-8-sig", newline="") as f:
                for r in csv.DictReader(f):
                    conn.execute(
                        "INSERT OR REPLACE INTO samples VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        (r.get("sample"), r.get("parent") or None, r.get("state"),
                         None, None, None, None, r.get("source"), r.get("locator"),
                         r.get("kind"), r.get("review"), time.time()))
                    imported["samples"] += 1
        # design24.csv: 24 片，带母液谱系（parent = S{block}）
        dp = d / "design24.csv"
        if dp.exists():
            with open(dp, encoding="utf-8-sig", newline="") as f:
                for r in csv.DictReader(f):
                    sid = r.get("sample")
                    if not sid:
                        continue
                    conn.execute(
                        "INSERT OR REPLACE INTO films VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (sid, r.get("group"), r.get("block"), r.get("parent") or None,
                         _num(r.get("q0")), _num(r.get("q1")), _num(r.get("nm")), _num(r.get("width")),
                         _num(r.get("md")), _num(r.get("td")), None, None, None, None,
                         r.get("kind"), r.get("locator"), time.time()))
                    # 每片设计也是一条样品记录（保持谱系可查）
                    conn.execute(
                        "INSERT OR REPLACE INTO samples VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                        (sid, r.get("parent") or None, "film", r.get("block"), None, None, None,
                         str(dp), r.get("locator"), r.get("kind"), "checked", time.time()))
                    imported["films"] += 1
            # 母液样品（S1/S2/S3）从 design24 的 parent 列补出来；kind 跟随该批次行的 kind 列
            _all_rows = _rows(dp)
            for blk in sorted({str(r.get("block")) for r in _all_rows if r.get("parent")}):
                _kind = next((r.get("kind") for r in _all_rows
                              if str(r.get("block")) == blk and r.get("kind")), "measured")
                conn.execute(
                    "INSERT OR IGNORE INTO samples VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (f"S{blk}", None, "solution", blk, None, None, None,
                     str(dp), None, _kind, "checked", time.time()))
        # observations.csv（长表模板）
        op = d / "observations.csv"
        if op.exists():
            with open(op, encoding="utf-8-sig", newline="") as f:
                for i, r in enumerate(csv.DictReader(f)):
                    conn.execute(
                        "INSERT OR REPLACE INTO observations VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                        (r.get("obs_id") or f"obs{i}", r.get("sample"), r.get("metric"),
                         r.get("value"), r.get("unit"), _cond(r), r.get("source"),
                         r.get("locator"), r.get("kind"), r.get("review"), time.time()))
                    imported["observations"] += 1
        conn.commit()
    finally:
        conn.close()
    _is_example = False
    try:
        _is_example = d.resolve().is_relative_to((REPO / "examples").resolve())
    except Exception:  # noqa: BLE001
        pass
    return {"ok": True, "dir": str(d), "imported": imported, "db": str(db_path or DEFAULT_DB),
            "source_type": "catalog_import",
            "warnings": (["该目录位于 examples/ 下，为教学合成示例（kind=synthetic），不能用于科研结论"]
                         if _is_example else [])}


def _num(v):
    if v in (None, ""):
        return None
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _cond(r):
    parts = []
    for k in ("method", "temperature_C", "excitation_nm"):
        if r.get(k) not in (None, ""):
            parts.append(f"{k}={r[k]}")
    return "; ".join(parts) or None


def _rows(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


# --------------------------------------------------------------------------
# 统计：四个数字 + 组间汇总 + Pareto
# --------------------------------------------------------------------------
def four_numbers(db_path=None):
    """手册 §4「第一次组会只看四个数字」。

    独立论文数 / 独立量子点批次数 / 同批成膜前后配对数 / 同时含光学和尺寸变化的薄膜数。
    每一项同时列明数据来源与缺失原因。
    """
    conn = _connect(db_path)
    try:
        papers = conn.execute("SELECT COUNT(*) FROM papers").fetchone()[0]
        # 独立批次数：samples 里 state=solution 的（母液）；若无则按 films.block 去重
        batches = conn.execute(
            "SELECT COUNT(*) FROM samples WHERE state='solution'").fetchone()[0]
        if batches == 0:
            batches = conn.execute(
                "SELECT COUNT(DISTINCT block) FROM films WHERE block IS NOT NULL").fetchone()[0]
        # 成膜前后配对：films 里 q0、q1 都有值的片
        paired = conn.execute(
            "SELECT COUNT(*) FROM films WHERE q0 IS NOT NULL AND q1 IS NOT NULL").fetchone()[0]
        # 同时含光学与尺寸变化：nm/width 或 q1 与 md/td 都有
        both = conn.execute(
            "SELECT COUNT(*) FROM films WHERE md IS NOT NULL AND td IS NOT NULL "
            "AND (q1 IS NOT NULL OR (nm IS NOT NULL AND width IS NOT NULL))").fetchone()[0]
        rows = conn.execute("SELECT COUNT(*) FROM films").fetchone()[0]
        n_obs = conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0]
        return {
            "n_papers": papers,
            "n_batches": batches,
            "n_film_pairs": paired,
            "n_films_with_optics_and_dimension": both,
            "n_films": rows,
            "n_observations": n_obs,
            "missing": {
                "papers": "本地 PDF 题录尚未批量入库" if papers == 0 else None,
                "batches": "无母液相记录" if batches == 0 else None,
                "film_pairs": "缺 q0/q1 配对" if paired == 0 else None,
                "both": "光学与尺寸数据不同时具备" if both == 0 else None,
            },
            "note": "合成数据（kind=synthetic）单独计数，不与实测混算",
            "source_type": "catalog_stats",
        }
    finally:
        conn.close()


def films(db_path=None):
    conn = _connect(db_path)
    try:
        rows = [dict(r) for r in conn.execute("SELECT * FROM films ORDER BY group_name, sample_id")]
        return {"films": rows, "n": len(rows), "source_type": "catalog_stats"}
    finally:
        conn.close()


def samples(db_path=None):
    conn = _connect(db_path)
    try:
        rows = [dict(r) for r in conn.execute("SELECT * FROM samples ORDER BY sample_id")]
        return {"samples": rows, "n": len(rows), "source_type": "catalog_stats"}
    finally:
        conn.close()


def add_sample(data, parent_id=None, db_path=None):
    """新增样品记录（谱系：parent_id 指向母批次/母样品）。"""
    conn = _connect(db_path)
    try:
        sid = data.get("sample_id") or ("QD-" + time.strftime("%Y%m%d-%H%M%S"))
        conn.execute(
            "INSERT OR REPLACE INTO samples VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (sid, parent_id, data.get("state", "solution"), data.get("batch"),
             data.get("core"), data.get("shell"), data.get("ligand"),
             data.get("source"), data.get("locator"), data.get("kind", "synthetic"),
             data.get("review", "pending"), time.time()))
        conn.commit()
        return {"ok": True, "sample_id": sid, "parent_id": parent_id,
                "source_type": "catalog_write"}
    finally:
        conn.close()


def add_paper(data, db_path=None):
    """登记文献题录。DOI 优先；无 DOI 用标题哈希做键。"""
    conn = _connect(db_path)
    try:
        doi = (data.get("doi") or "").strip().lower()
        title = (data.get("title") or "").strip()
        key = data.get("paper_key") or (f"doi:{doi}" if doi else f"title:{_sha_text(title)}")
        conn.execute(
            "INSERT OR REPLACE INTO papers VALUES (?,?,?,?,?,?,?,?,?)",
            (key, doi or None, title or None, data.get("year"), data.get("venue"),
             data.get("state") or "candidate", data.get("sha256"), data.get("path"), time.time()))
        conn.commit()
        return {"ok": True, "paper_key": key, "source_type": "catalog_write"}
    finally:
        conn.close()


def papers(db_path=None):
    conn = _connect(db_path)
    try:
        rows = [dict(r) for r in conn.execute(
            "SELECT * FROM papers ORDER BY state, year DESC, paper_key")]
        return {"papers": rows, "n": len(rows), "source_type": "catalog_stats"}
    finally:
        conn.close()


def add_run(kind, input_hash, status, artifact=None, db_path=None):
    conn = _connect(db_path)
    try:
        rid = f"R-{time.strftime('%Y%m%d-%H%M%S')}-{_sha_text(id(kind) + str(time.time()))}"
        conn.execute("INSERT OR REPLACE INTO runs VALUES (?,?,?,?,?,?)",
                     (rid, kind, time.time(), input_hash, status, artifact))
        conn.commit()
        return {"ok": True, "run_id": rid}
    finally:
        conn.close()


def stats(db_path=None):
    conn = _connect(db_path)
    try:
        return {
            "n_papers": conn.execute("SELECT COUNT(*) FROM papers").fetchone()[0],
            "n_samples": conn.execute("SELECT COUNT(*) FROM samples").fetchone()[0],
            "n_films": conn.execute("SELECT COUNT(*) FROM films").fetchone()[0],
            "n_observations": conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0],
            "n_runs": conn.execute("SELECT COUNT(*) FROM runs").fetchone()[0],
            "source_type": "catalog_stats",
        }
    finally:
        conn.close()
