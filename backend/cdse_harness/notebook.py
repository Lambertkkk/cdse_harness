# -*- coding: utf-8 -*-
"""实验批次记录库（SQLite，本地优先）。

Batch / Characterization 两张表，最小可用 schema 对齐需求报告 §6.2。
支持结构化新建、自然语言简单过滤查询（OA/OAm 比、峰位阈值），以及导出。
"""
from __future__ import annotations

import json
import pathlib
import sqlite3
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_DB = REPO / "data" / "notebook.sqlite3"


def _connect(db_path=None):
    p = pathlib.Path(db_path) if db_path else DEFAULT_DB
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(p))
    conn.row_factory = sqlite3.Row
    conn.execute("""CREATE TABLE IF NOT EXISTS batches (
        batch_id TEXT PRIMARY KEY, created_at REAL, material TEXT, date TEXT,
        operator TEXT, precursors_json TEXT, ligands_json TEXT, solvent TEXT,
        temperature_c REAL, growth_time_s REAL, scale TEXT, notes TEXT, meta_json TEXT)""")
    conn.execute("""CREATE TABLE IF NOT EXISTS characterizations (
        id INTEGER PRIMARY KEY AUTOINCREMENT, batch_id TEXT, created_at REAL,
        uv_peak_nm REAL, pl_peak_nm REAL, fwhm_nm REAL, stokes_nm REAL,
        qy REAL, size_nm REAL, phase TEXT, file TEXT, method_json TEXT)""")
    return conn


def add_batch(data, db_path=None):
    conn = _connect(db_path)
    try:
        batch_id = data.get("batch_id") or ("B" + time.strftime("%Y%m%d-%H%M%S"))
        conn.execute("INSERT OR REPLACE INTO batches VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            batch_id, time.time(), data.get("material", "CdSe"), data.get("date", ""),
            data.get("operator", ""), json.dumps(data.get("precursors") or [], ensure_ascii=False),
            json.dumps(data.get("ligands") or [], ensure_ascii=False),
            data.get("solvent", ""), data.get("temperature_c"), data.get("growth_time_s"),
            data.get("scale", ""), data.get("notes", ""),
            json.dumps({k: v for k, v in data.items() if k not in {
                "batch_id", "material", "date", "operator", "precursors", "ligands",
                "solvent", "temperature_c", "growth_time_s", "scale", "notes"}}, ensure_ascii=False),
        ))
        conn.commit()
        return {"ok": True, "batch_id": batch_id, "source_type": "notebook_record"}
    finally:
        conn.close()


def add_characterization(batch_id, data, db_path=None):
    conn = _connect(db_path)
    try:
        conn.execute("INSERT INTO characterizations (batch_id, created_at, uv_peak_nm, pl_peak_nm, "
                     "fwhm_nm, stokes_nm, qy, size_nm, phase, file, method_json) "
                     "VALUES (?,?,?,?,?,?,?,?,?,?,?)", (
                         batch_id, time.time(), data.get("uv_peak_nm"), data.get("pl_peak_nm"),
                         data.get("fwhm_nm"), data.get("stokes_nm"), data.get("qy"),
                         data.get("size_nm"), data.get("phase"), data.get("file"),
                         json.dumps(data.get("methods") or {}, ensure_ascii=False)))
        conn.commit()
        return {"ok": True, "batch_id": batch_id, "source_type": "notebook_record"}
    finally:
        conn.close()


def list_batches(db_path=None):
    conn = _connect(db_path)
    try:
        rows = [dict(r) for r in conn.execute("SELECT * FROM batches ORDER BY created_at DESC").fetchall()]
        for r in rows:
            r["precursors"] = json.loads(r.pop("precursors_json") or "[]")
            r["ligands"] = json.loads(r.pop("ligands_json") or "[]")
            r["meta"] = json.loads(r.pop("meta_json") or "{}")
        return {"batches": rows, "n": len(rows), "source_type": "notebook_record"}
    finally:
        conn.close()


def _ratio_of(ligands, a, b):
    vals = {}
    for lg in ligands or []:
        name = str(lg.get("name") or "").upper()
        if isinstance(lg.get("mmol"), (int, float)):
            vals[name] = float(lg["mmol"])
    if b.upper() in vals and a.upper() in vals and vals[b.upper()] > 0:
        return vals[a.upper()] / vals[b.upper()]
    return None


def query_batches(question, db_path=None):
    """自然语言简单过滤：识别配体比(>x/<x)与峰位阈值(nm)。返回命中的批次与解释。"""
    import re
    q = str(question or "")
    conn = _connect(db_path)
    try:
        rows = [dict(r) for r in conn.execute("SELECT * FROM batches ORDER BY created_at DESC").fetchall()]
        chars = {}
        for c in conn.execute("SELECT * FROM characterizations").fetchall():
            chars.setdefault(c["batch_id"], []).append(dict(c))
        for r in rows:
            r["ligands"] = json.loads(r.pop("ligands_json") or "[]")
            r["precursors"] = json.loads(r.pop("precursors_json") or "[]")
            r["meta"] = json.loads(r.pop("meta_json") or "{}")
    finally:
        conn.close()

    filters = []
    m = re.search(r"(OA|OAm|OLA|DDT|TOP)\s*[/／]\s*(OA|OAm|OLA|DDT|TOP)\s*(>=|>|<=|<|≥|≤)\s*(\d+(?:\.\d+)?)", q, re.I)
    if m:
        a, b, op, v = m.group(1).upper(), m.group(2).upper(), m.group(3), float(m.group(4))
        filters.append(("ratio", a, b, op, v))
    m2 = re.search(r"(?:峰位|峰值|峰)\s*(<=|<|>=|>|≤|≥)\s*(\d+(?:\.\d+)?)\s*nm", q, re.I)
    if m2:
        filters.append(("peak", m2.group(1), float(m2.group(2))))
    out = []
    for r in rows:
        ok = True
        for f in filters:
            if f[0] == "ratio":
                _, a, b, op, v = f
                ratio = _ratio_of(r["ligands"], a, b)
                if ratio is None:
                    ok = False
                    continue
                ok = ok and ((op in (">", ">=", "≥") and ratio > v) or
                             (op in ("<", "<=", "≤") and ratio < v))
            elif f[0] == "peak":
                _, op, v = f
                peaks = [c.get("uv_peak_nm") for c in chars.get(r["batch_id"], []) if c.get("uv_peak_nm") is not None]
                peaks += [c.get("pl_peak_nm") for c in chars.get(r["batch_id"], []) if c.get("pl_peak_nm") is not None]
                if not peaks:
                    ok = False
                    continue
                ok = ok and any((p > v if op in (">", ">=", "≥") else p < v) for p in peaks)
        if ok:
            r["characterizations"] = chars.get(r["batch_id"], [])
            out.append(r)
    return {"question": q, "filters": [list(f) for f in filters],
            "batches": out, "n": len(out), "source_type": "notebook_record",
            "note": "自然语言→简化过滤；未识别的条件不参与过滤，返回结果可能偏宽"}
