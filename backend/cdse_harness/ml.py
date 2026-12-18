# -*- coding: utf-8 -*-
"""自动建模：从 CSV/XLSX 数据训练回归代理模型、预测与主动学习推荐实验。

- 不需要 pandas：纯 numpy + sklearn。
- 支持数值特征与类别特征（one-hot）；缺失值中位数/众数填充。
- 模型：rf（随机森林，不确定性=各树预测 std）、gp（高斯过程，后验 std）。
- 保存于 data/models/<model_id>/（model.pkl + meta.json），只加载本工具自己保存的模型。
- 主动学习：EI / UCB，在训练数据范围内随机采样候选并按采集函数 + 多样性挑选下一批。
"""
from __future__ import annotations

import csv
import hashlib
import json
import math
import os
import pathlib
import pickle
import re
import shutil
import time
import uuid

import numpy as np

REPO = pathlib.Path(__file__).resolve().parents[2]
MODELS_DIR = REPO / "data" / "models"
ALLOWED_ROOTS = [
    REPO / "data", REPO / "examples",
    REPO.parent / "CdSe_QD_KG_Project", REPO.parent / "CdSe文献2016-2026",
    REPO.parent / "_lab_v2", REPO.parent / "文献",
    pathlib.Path.home() / "Downloads",
]
# 额外允许的数据目录（分号或逗号分隔）；给测试与自定义数据盘留口子。
_extra = os.environ.get("CDSE_HARNESS_DATA_ROOTS", "")
ALLOWED_ROOTS += [pathlib.Path(x.strip()) for x in re.split(r"[;,]", _extra) if x.strip()]
MAX_ROWS = 50000
GP_MAX_ROWS = 2500
CAT_CAP = 80


# ---------------- paths / io ----------------
def safe_path(raw):
    if not raw:
        raise ValueError("缺少文件路径")
    p = pathlib.Path(str(raw)).expanduser()
    if not p.is_absolute():
        p = REPO / p
    p = p.resolve()
    for root in ALLOWED_ROOTS:
        try:
            p.relative_to(root.resolve())
            return p
        except ValueError:
            continue
    raise ValueError(f"路径不在允许的数据目录内: {raw}（可用 data/、Downloads、桌面『文献』）")


def _sniff_number(v):
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float, np.integer, np.floating)):
        f = float(v)
        return None if math.isnan(f) else f
    s = str(v).strip()
    if not s:
        return None
    pct = s.endswith("%")
    if pct:
        s = s[:-1].strip()
    if re.fullmatch(r"-?\d{1,3}(,\d{3})+(\.\d+)?", s):
        s = s.replace(",", "")
    try:
        return float(s)
    except ValueError:
        return None


def _read_table(path, limit=MAX_ROWS):
    p = safe_path(path)
    if not p.exists() or not p.is_file():
        raise ValueError(f"文件不存在: {p}")
    suffix = p.suffix.lower()
    rows: list[dict] = []
    if suffix in (".xlsx", ".xls"):
        try:
            from openpyxl import load_workbook
        except Exception as exc:
            raise ValueError(f"读取 xlsx 需要 openpyxl: {exc}")
        wb = load_workbook(p, read_only=True, data_only=True)
        ws = wb.active
        header = None
        for row in ws.iter_rows(values_only=True):
            if row is None or all(c is None or str(c).strip() == "" for c in row):
                continue
            if header is None:
                header = [str(c).strip() if c is not None and str(c).strip() else f"col{i+1}" for i, c in enumerate(row)]
                continue
            rows.append(dict(zip(header, list(row) + [None] * max(0, len(header) - len(row)))))
            if len(rows) >= limit:
                break
        wb.close()
    elif suffix in (".csv", ".txt", ".tsv"):
        text = None
        for enc in ("utf-8-sig", "utf-8", "gbk"):
            try:
                text = p.read_text(encoding=enc)
                break
            except (UnicodeDecodeError, LookupError):
                continue
        if text is None:
            raise ValueError(f"无法按 utf-8/gbk 解码: {p.name}")
        delim = "\t" if (suffix == ".tsv" or "\t" in text.splitlines()[0]) else ","
        reader = csv.reader(text.splitlines(), delimiter=delim)
        header = None
        for row in reader:
            if not row or all(not str(c).strip() for c in row):
                continue
            if header is None:
                header = [str(c).strip() or f"col{i+1}" for i, c in enumerate(row)]
                continue
            rows.append(dict(zip(header, row)))
            if len(rows) >= limit:
                break
    else:
        raise ValueError(f"仅支持 CSV/XLSX/TXT: {p.name}")
    # 列名去重
    if rows:
        cols = list(rows[0].keys())
        rename = {}
        seen = {}
        for c in cols:
            if c in seen:
                seen[c] += 1
                rename[c] = f"{c}_{seen[c]}"
                rows = [{**{rename.get(k, k): v for k, v in r.items()}} for r in rows]
            else:
                seen[c] = 1
        cols = list(rows[0].keys())
        return p, cols, rows
    if header:
        return p, header, []
    raise ValueError(f"{p.name}: 没有表头/数据")


def _col_analysis(rows, cols):
    out = {}
    for c in cols:
        vals = [r.get(c) for r in rows]
        nonnull = [v for v in vals if v is not None and str(v).strip() != ""]
        nums = [_sniff_number(v) for v in nonnull]
        n_num = sum(1 for x in nums if x is not None)
        if nonnull and n_num / len(nonnull) >= 0.8:
            arr = np.array([x for x in nums if x is not None], dtype=float)
            out[c] = {"type": "numeric", "n_nonnull": len(nonnull), "n_missing": len(vals) - len(nonnull),
                      "min": round(float(arr.min()), 4), "max": round(float(arr.max()), 4),
                      "mean": round(float(arr.mean()), 4), "std": round(float(arr.std()), 4)}
        else:
            uniq = sorted({str(v).strip() for v in nonnull})
            out[c] = {"type": "categorical", "n_nonnull": len(nonnull), "n_missing": len(vals) - len(nonnull),
                      "n_unique": len(uniq), "categories": uniq[:40]}
    return out


def list_data_files():
    exts = {".csv", ".xlsx", ".xls", ".tsv", ".txt"}
    files = []
    # 知识库语料目录：文件极多且是图/统计产物，不是建模数据 → 排到最后并标记
    CORPUS_MARKERS = ("CdSe_QD_KG_Project", "CdSe文献2016-2026", "文献")
    for root in ALLOWED_ROOTS:
        try:
            root = root.resolve()
        except OSError:
            continue
        if not root.exists():
            continue
        is_corpus = any(m in str(root) for m in CORPUS_MARKERS)
        try:
            it = root.rglob("*")
        except OSError:
            continue
        for f in it:
            try:
                if not f.is_file() or f.suffix.lower() not in exts:
                    continue
                if f.stat().st_size > 50 * 1024 * 1024:
                    continue
                norm = str(f).replace("\\", "/")
                files.append({"path": str(f), "name": f.name, "size": f.stat().st_size,
                              "mtime": f.stat().st_mtime,
                              "role": "corpus" if is_corpus else "dataset",
                              "synthetic": "/examples/" in norm})
            except OSError:
                continue
            if len(files) >= 300:
                break
    # 项目内数据集优先（reference/ 的实验数据最先），语料垫底；同组按修改时间
    def rank(f):
        p = f["path"].replace("\\", "/")
        if "/reference/" in p:
            r = -1
        elif f.get("synthetic"):
            r = 1  # 教学示例排后，避免误选为建模数据
        else:
            r = 0 if f["role"] == "dataset" else 2
        return (r, -f["mtime"])
    files.sort(key=rank)
    return {"files": files[:150], "n_total": len(files),
            "note": "优先列出项目数据集（data/、examples/、Downloads）；桌面『文献』与知识库语料标为 corpus，"
                    "多为图/统计产物，一般不适合建模。也可直接拖入窗口上传。"}


def describe_data(path):
    p, cols, rows = _read_table(path)
    if not rows:
        raise ValueError(f"{p.name}: 没有数据行")
    analysis = _col_analysis(rows, cols)
    numeric_cols = [c for c in cols if analysis[c]["type"] == "numeric" and analysis[c]["n_nonnull"] >= 3]
    cat_cols = [c for c in cols if analysis[c]["type"] == "categorical"]
    # 建议目标列：优先物理量（峰位/FWHM/PLQY/粒径），避免默认落到仪器相关的
    # 原始强度（height/intensity）——它随激发功率、狭缝、样品浓度变化，跨批次不可比。
    TARGET_PREFERENCE = ["Peak_nm", "peak_nm", "PLQY", "plqy_pct", "quantum_yield",
                         "FWHM_nm", "fwhm_nm", "size_nm", "Peak_eV", "FWHM_eV"]
    INSTRUMENT_LIKE = {"height", "intensity", "counts", "cps", "absorbance", "abs"}
    suggested_target = None
    for want in TARGET_PREFERENCE:
        hit = next((c for c in numeric_cols if c == want), None)
        if hit:
            suggested_target = hit
            break
    if suggested_target is None:
        cands = [c for c in numeric_cols if c.strip().lower() not in INSTRUMENT_LIKE]
        suggested_target = cands[-1] if cands else (numeric_cols[-1] if numeric_cols else None)
    suggested_features = [c for c in cols if c != suggested_target]
    warnings = []
    if suggested_target and suggested_target.strip().lower() in INSTRUMENT_LIKE:
        warnings.append(f"目标列「{suggested_target}」是仪器原始读数，随激发功率/狭缝/浓度变化，"
                        "跨批次不可比；建模前建议改用峰位、FWHM 或 PLQY 等物理量")
    if len(rows) < 15:
        warnings.append(f"仅 {len(rows)} 行数据：可用于快速试探，但交叉验证不稳定，结论只作探索")
    for c in cols:
        a = analysis[c]
        if a["n_missing"] > 0:
            warnings.append(f"列「{c}」缺失 {a['n_missing']} 个值（训练时数值列用中位数、类别列用众数填充）")
        if a["type"] == "categorical" and a["n_unique"] > 20:
            warnings.append(f"类别列「{c}」有 {a['n_unique']} 个不同取值（训练时最多编码前 {CAT_CAP} 个高频类别）")
    preview = [{c: (str(r.get(c)) if r.get(c) is not None else None) for c in cols} for r in rows[:5]]
    return {"ok": True, "path": str(p), "n_rows": len(rows), "columns": cols, "analysis": analysis,
            "numeric_columns": numeric_cols, "categorical_columns": cat_cols,
            "suggested_target": suggested_target, "suggested_features": suggested_features,
            "preview": preview, "warnings": warnings, "source_type": "computed_from_data"}


# ---------------- preprocessing ----------------
class Preprocessor:
    """数值列中位数填充(+可选标准化)，类别列 one-hot（按频率取前 CAT_CAP 个类别）。"""

    def __init__(self, features, feature_types, scaling=False):
        self.features = list(features)
        self.feature_types = dict(feature_types)
        self.scaling = scaling
        self.medians: dict[int, float] = {}
        self.means: dict[int, float] = {}
        self.stds: dict[int, float] = {}
        self.categories: dict[int, list[str]] = {}
        self.col_owner: list[int] = []
        self.col_names: list[str] = []

    def fit(self, X):
        """X: list[list] — 每行按 self.features 排好；数值列是 float/nan，类别列是 str。"""
        n = len(X)
        self.col_owner, self.col_names = [], []
        for j, f in enumerate(self.features):
            col = [row[j] for row in X]
            if self.feature_types[f] == "numeric":
                arr = np.array([float(v) if isinstance(v, (int, float, np.floating)) and not (isinstance(v, float) and math.isnan(v)) else np.nan for v in col], dtype=float)
                med = float(np.nanmedian(arr)) if np.any(~np.isnan(arr)) else 0.0
                self.medians[j] = med
                filled = np.where(np.isnan(arr), med, arr)
                self.means[j] = float(filled.mean())
                s = float(filled.std())
                self.stds[j] = s if s > 1e-12 else 1.0
                self.col_owner.append(j)
                self.col_names.append(f)
            else:
                from collections import Counter
                cnt = Counter(str(v) for v in col if str(v).strip() != "")
                cats = [c for c, _ in cnt.most_common(CAT_CAP)]
                cats.sort()
                self.categories[j] = cats
                for c in cats:
                    self.col_owner.append(j)
                    self.col_names.append(f"{f}={c}")
        return self

    def transform(self, X):
        n = len(X)
        cols = []
        for j, f in enumerate(self.features):
            col = [row[j] for row in X]
            if self.feature_types[f] == "numeric":
                arr = np.array([float(v) if isinstance(v, (int, float, np.floating)) and not (isinstance(v, float) and math.isnan(v)) else np.nan for v in col], dtype=float)
                arr = np.where(np.isnan(arr), self.medians[j], arr)
                if self.scaling:
                    arr = (arr - self.means[j]) / self.stds[j]
                cols.append(arr.reshape(n, 1))
            else:
                for c in self.categories[j]:
                    cols.append(np.array([1.0 if str(v) == c else 0.0 for v in col], dtype=float).reshape(n, 1))
        if not cols:
            raise ValueError("没有可用的特征列（全部缺失或取值唯一）")
        return np.hstack(cols)

    def n_out(self):
        return len(self.col_owner)


RESPONSE_LIKE = {"Peak_nm", "FWHM_nm", "Peak_eV", "FWHM_eV", "height", "peak_nm", "fwhm_nm", "peak_eV", "fwhm_eV"}
ID_LIKE = {"Expt. No", "expt_no", "index", "col1", "id", "sample_id", "Unnamed: 0"}


def default_features(cols, target):
    """默认特征列：排除目标、同族响应列（FWHM/峰位 eV/高度互不可作输入）和标识列。"""
    fam = RESPONSE_LIKE - {target}
    out = []
    for c in cols:
        if c == target or c in fam or c in ID_LIKE or str(c).startswith("Unnamed"):
            continue
        if c.lower() in ("t_external",):
            continue
        out.append(c)
    return out


def _prepare(rows, features, target):
    """返回 (X, y, feature_types, warnings)。丢弃全缺失/空特征。"""
    warnings = []
    keep = []
    ftypes = {}
    for f in features:
        vals = [r.get(f) for r in rows]
        nonnull = [v for v in vals if v is not None and str(v).strip() != ""]
        if not nonnull:
            warnings.append(f"特征「{f}」全为空，已忽略")
            continue
        nums = [_sniff_number(v) for v in nonnull]
        n_num = sum(1 for x in nums if x is not None)
        if n_num / len(nonnull) >= 0.8:
            keep.append(f); ftypes[f] = "numeric"
        else:
            uniq = {str(v).strip() for v in nonnull}
            if len(uniq) < 2:
                warnings.append(f"特征「{f}」只有单一取值，已忽略")
                continue
            keep.append(f); ftypes[f] = "categorical"
    if not keep:
        raise ValueError("没有可用特征列")
    feat_types = [ftypes[f] for f in keep]
    X, y = [], []
    for r in rows:
        tv = _sniff_number(r.get(target))
        if tv is None:
            continue
        row = []
        for f in keep:
            if ftypes[f] == "numeric":
                v = _sniff_number(r.get(f))
                row.append(np.nan if v is None else v)
            else:
                v = r.get(f)
                row.append("" if v is None else str(v).strip())
        X.append(row); y.append(tv)
    return keep, ftypes, X, np.array(y, dtype=float), warnings


# ---------------- model fit / metrics ----------------
def _new_est(model_type, random_state):
    if model_type == "rf":
        from sklearn.ensemble import RandomForestRegressor
        return RandomForestRegressor(n_estimators=300, random_state=random_state, n_jobs=-1)
    if model_type == "gp":
        from sklearn.gaussian_process import GaussianProcessRegressor
        from sklearn.gaussian_process.kernels import ConstantKernel, RBF, WhiteKernel
        return GaussianProcessRegressor(kernel=ConstantKernel(1.0) * RBF(length_scale=1.0) + WhiteKernel(noise_level=1e-3),
                                        normalize_y=True, n_restarts_optimizer=0, random_state=random_state)
    raise ValueError(f"未知模型类型 {model_type}，可选 rf / gp")


def _predict(pre, est, model_type, Z):
    Z = np.asarray(Z, dtype=float)
    if Z.ndim == 1:
        Z = Z.reshape(1, -1)
    if model_type == "gp":
        if Z.shape[0] == 1:
            m, s = est.predict(Z, return_std=True)
        else:
            m, s = est.predict(Z, return_std=True)
        return np.atleast_1d(m).astype(float), np.atleast_1d(s).astype(float)
    preds = np.stack([t.predict(Z) for t in est.estimators_], axis=0)
    return preds.mean(axis=0).astype(float), preds.std(axis=0).astype(float)


def _metrics(y, pred):
    from sklearn.metrics import r2_score
    y = np.asarray(y, dtype=float); pred = np.asarray(pred, dtype=float)
    if len(y) < 2:
        return None
    try:
        r2 = float(r2_score(y, pred))
    except Exception:
        r2 = None
    return {"r2": round(r2, 4) if r2 is not None else None,
            "mae": round(float(np.mean(np.abs(y - pred))), 4),
            "rmse": round(float(np.sqrt(np.mean((y - pred) ** 2))), 4), "n": int(len(y))}


def _aggregate_importance(est, pre):
    try:
        imp = getattr(est, "feature_importances_", None)
        if imp is None:
            return None
        agg = {}
        for owner, w in zip(pre.col_owner, imp):
            f = pre.features[owner]
            agg[f] = agg.get(f, 0.0) + float(w)
        total = sum(agg.values()) or 1.0
        rows = [{"feature": k, "importance": round(v / total, 4)} for k, v in agg.items()]
        rows.sort(key=lambda x: -x["importance"])
        return rows[:25]
    except Exception:
        return None


def _fit_one(model_type, features, ftypes, X, y, random_state=42):
    pre = Preprocessor(features, ftypes, scaling=(model_type == "gp")).fit(X)
    Z = pre.transform(X)
    est = _new_est(model_type, random_state)
    est.fit(Z, y)
    return pre, est


def _feature_stats(X, features, ftypes):
    stats = {}
    for j, f in enumerate(features):
        col = [row[j] for row in X]
        if ftypes[f] == "numeric":
            arr = np.array([float(v) for v in col if isinstance(v, (int, float, np.floating)) and not (isinstance(v, float) and math.isnan(v))], dtype=float)
            if len(arr) == 0:
                arr = np.array([0.0])
            stats[f] = {"type": "numeric", "min": round(float(arr.min()), 4), "max": round(float(arr.max()), 4),
                        "mean": round(float(arr.mean()), 4), "std": round(float(arr.std()), 4)}
        else:
            from collections import Counter
            cnt = Counter(str(v) for v in col if str(v).strip() != "")
            stats[f] = {"type": "categorical", "categories": [c for c, _ in cnt.most_common(CAT_CAP)],
                        "counts": {k: int(v) for k, v in cnt.most_common(CAT_CAP)}}
    return stats



def _looks_like_repeated_measures(cols, rows):
    if "Expt. No" not in cols and "t_s" not in cols:
        return False
    if len(rows) < 30:
        return False
    keys = {"Expt. No", "t_s", "Peak_nm", "FWHM_nm", "Peak_eV", "FWHM_eV", "height"}
    if not ("Expt. No" in cols and "t_s" in cols):
        return False
    # 判断是否存在重复 Expt. No（逐帧记录）
    expts = {str(r.get("Expt. No")) for r in rows}
    return len(expts) * 3 < len(rows)


def _aggregate_last_frame(rows, cols, target):
    """按 Expt. No 取每实验 t_s 最大的那一行（保持列顺序，丢弃 '_' 辅助列与高度等辅助目标由用户选）。"""
    groups: dict[str, dict] = {}
    for r in rows:
        key = str(r.get("Expt. No"))
        try:
            t = _sniff_number(r.get("t_s"))
        except Exception:
            t = None
        prev = groups.get(key)
        if prev is None or (t is not None and t > prev[0]):
            groups[key] = (t if t is not None else -1, r)
    out_rows = []
    for key, (_, r) in groups.items():
        out_rows.append(dict(r))
    new_cols = [c for c in cols if not (c == "" or c.startswith("_"))]
    # 去掉空名列；保留全部其余列
    new_cols = [c for c in new_cols if any(c in r for r in out_rows)]
    if target and target not in new_cols:
        target = "Peak_nm" if "Peak_nm" in new_cols else ("FWHM_nm" if "FWHM_nm" in new_cols else None)
    return {"rows": out_rows, "cols": new_cols, "n_before": len(rows), "n_after": len(out_rows),
            "suggested_target": target, "aggregated": True}


def train_model(path, target, features=None, model_type="rf", test_size=0.2, cv_folds=5,
                random_state=42, save=True, name="", group_by=None):
    if model_type not in ("rf", "gp"):
        raise ValueError("model_type 可选 rf / gp")
    p, cols, rows = _read_table(path)
    if not rows:
        raise ValueError(f"{p.name}: 没有数据行")
    if target not in cols:
        raise ValueError(f"目标列 {target!r} 不在列中；可用列: {cols}")
    if features is None or len(features) == 0:
        features = default_features(cols, target)
    features = [f for f in features if f in cols and f != target]
    # 逐帧光谱记录防泄漏：含 Expt. No 且同一实验多帧时，默认按实验取最后时间点聚合成一行。
    agg_note = None
    if _looks_like_repeated_measures(cols, rows):
        agg = _aggregate_last_frame(rows, cols, target)
        if agg and agg["n_after"] >= 8:
            rows_before = len(rows)
            cols = agg["cols"]
            rows = agg["rows"]
            if target not in cols:
                target = agg["suggested_target"] or target
            if features is None or len(features) == 0:
                features = default_features(cols, target)
            else:
                features = [f for f in features if f in cols and f != target]
            agg_note = {"applied": True, "group": "Expt. No", "rows_before": rows_before,
                        "rows_after": agg["n_after"], "kept": "每个实验最后时间点 t_s",
                        "note": "逐帧记录已按实验聚合为一行（取最后 t_s），避免同实验多帧被随机切分造成信息泄漏；"
                                "若要逐帧建模，请显式传 features 并自行按实验分组切分。"}
    if not features:
        raise ValueError("没有特征列（features）")
    feats, ftypes, X, y, prep_warnings = _prepare(rows, features, target)
    n = len(X)
    # 分组信息（手册 v2 §13/§17）：按论文/批次/材料家族分组切分，防止同组样本泄漏。
    # group_by 指定某一列名（如 paper_id / batch / Expt. No）；缺失时保持原随机切分并提示。
    group_ids = None
    if group_by:
        if group_by not in cols:
            raise ValueError(f"group_by 列 {group_by!r} 不在数据中；可用列: {cols}")
        # 与 X/y 对齐：_prepare 会丢掉目标列非数值的行，这里按同样的顺序取组标签
        group_ids = []
        for r in rows:
            tv = _sniff_number(r.get(target))
            if tv is None:
                continue
            g = r.get(group_by)
            group_ids.append(str(g).strip() if g not in (None, "") else "__missing__")
        if len(group_ids) != n:
            raise ValueError("group_by 与有效样本数不一致（内部错误）")
        uniq_groups = len(set(group_ids))
        if uniq_groups < 2:
            raise ValueError(f"group_by={group_by!r} 只有 {uniq_groups} 个组，无法分组切分")
    if n < 8:
        raise ValueError(f"有效训练样本仅 {n} 行（需要目标列可解析为数值且 ≥8 行）")
    if model_type == "gp" and n > GP_MAX_ROWS:
        raise ValueError(f"GP 样本上限 {GP_MAX_ROWS} 行；当前 {n} 行，请改用 rf 或先抽样")
    warnings = list(prep_warnings)
    if group_ids is not None:
        warnings.append(f"按 {group_by} 分组切分（{len(set(group_ids))} 组，{n} 行）："
                        "同一组内的样本不会同时出现在训练集与测试集")
    if n < 40:
        warnings.append(f"样本数仅 {n}（<40）：指标仅作探索排序，必须报告不确定性并实验验证")
    if model_type == "gp" and n > 600:
        warnings.append("GP 在 >600 样本时拟合较慢；建议 rf")
    cv = None; holdout = None
    rng = np.random.default_rng(random_state)
    feature_names = feats  # 已选特征列名（与 X 列对齐）
    # holdout
    if n >= 12:
        if group_ids is not None:
            # 按组切：先打乱组，再按 test_size 的样本比例凑出测试组
            uniq = sorted(set(group_ids))
            rng.shuffle(uniq)
            target_test = max(2, int(round(n * float(test_size))))
            test_groups, cnt = set(), 0
            for g in uniq[:-1]:          # 至少留 1 组做训练
                test_groups.add(g)
                cnt += sum(1 for x in group_ids if x == g)
                if cnt >= target_test:
                    break
            test_idx = [i for i, g in enumerate(group_ids) if g in test_groups]
            train_idx = [i for i, g in enumerate(group_ids) if g not in test_groups]
        else:
            idx = rng.permutation(n)
            n_test = max(2, int(round(n * float(test_size))))
            n_test = min(n_test, n - 3)
            test_idx, train_idx = idx[:n_test], idx[n_test:]
        if len(train_idx) < 3 or len(test_idx) < 1:
            holdout = None
        else:
            pre_h, est_h = _fit_one(model_type, feats, ftypes, [X[i] for i in train_idx], y[train_idx], random_state)
            Zh = pre_h.transform([X[i] for i in test_idx])
            mh, _ = _predict(pre_h, est_h, model_type, Zh)
            holdout = _metrics(y[test_idx], mh)
    # cross-validation
    if n >= 15:
        k = max(3, min(int(cv_folds), n // 3))
        if model_type == "gp" and n > 600:
            k = 3
        if group_ids is not None:
            # 分组 K 折：每组整体进入某一折，折内同组不分裂
            uniq = sorted(set(group_ids))
            rng.shuffle(uniq)
            k = max(2, min(k, len(uniq)))
            folds = [set(uniq[f::k]) for f in range(k)]     # 轮转分配组
            folds = [[i for i, g in enumerate(group_ids) if g in fold] for fold in folds]
            folds = [np.asarray(ix, dtype=int) for ix in folds if len(ix) > 0]
        else:
            folds = np.array_split(rng.permutation(n), k)
        yt, yp = [], []
        for f in range(k):
            te = folds[f]; tr = np.concatenate([folds[i] for i in range(k) if i != f])
            if len(tr) < 3 or len(te) < 1:
                continue
            pre_c, est_c = _fit_one(model_type, feats, ftypes, [X[i] for i in tr], y[tr], random_state)
            Zc = pre_c.transform([X[i] for i in te])
            mc, _ = _predict(pre_c, est_c, model_type, Zc)
            yt.extend(y[te].tolist()); yp.extend(mc.tolist())
        if len(yt) >= 3:
            cv = _metrics(yt, yp)
    # final fit on all data
    pre, est = _fit_one(model_type, feats, ftypes, X, y, random_state)
    importance = _aggregate_importance(est, pre)
    if importance is None and model_type == "gp":
        warnings.append("GP 无内建特征重要性；可用 rf 查看重要性或另做敏感性扫描")
    fstats = _feature_stats(X, feats, ftypes)
    tstats = {"min": round(float(y.min()), 4), "max": round(float(y.max()), 4),
              "mean": round(float(y.mean()), 4), "std": round(float(y.std()), 4)}
    model_id = "M" + time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:4]
    meta = {
        "model_id": model_id, "created_at": time.time(), "name": name or "",
        "dataset": str(p), "dataset_name": p.name,
        "dataset_sha256": hashlib.sha256(p.read_bytes()).hexdigest(),
        "dataset_mtime": p.stat().st_mtime,
        "target": target, "features": feats, "feature_types": ftypes, "model_type": model_type,
        "n_rows_total": len(rows), "n_rows_used": n, "n_features": len(feats),
        "n_features_transformed": pre.n_out(),
        "metrics": {"cv": cv, "holdout": holdout},
        "feature_importance": importance,
        "target_stats": tstats, "feature_stats": fstats,
        "preprocessing": {"aggregation": agg_note or {"applied": False}}, "warnings": warnings, "source_type": "model_prediction",
        "model_kind": "random_forest" if model_type == "rf" else "gaussian_process",
    }
    if save:
        MODELS_DIR.mkdir(parents=True, exist_ok=True)
        d = MODELS_DIR / model_id
        d.mkdir(parents=True, exist_ok=True)
        with open(d / "model.pkl", "wb") as f:
            pickle.dump({"pre": pre, "model": est, "meta": meta}, f)
        (d / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, **meta, "model_id": model_id,
            "scope_note": "仅在训练数据覆盖的特征范围与体系内有效；外推需谨慎，指标引用 cv/holdout 与 n"}


# ---------------- model registry ----------------
_MODEL_ID_RE = re.compile(r"^M[0-9A-Za-z_-]+$")


def _model_dir(model_id):
    if not _MODEL_ID_RE.match(str(model_id)):
        raise ValueError("非法 model_id")
    d = (MODELS_DIR / model_id).resolve()
    if MODELS_DIR.resolve() not in d.parents:
        raise ValueError("非法 model_id")
    return d


def _load_bundle(model_id):
    d = _model_dir(model_id)
    f = d / "model.pkl"
    if not f.exists():
        raise ValueError(f"模型不存在: {model_id}（用 list_models 查看）")
    with open(f, "rb") as fh:
        return pickle.load(fh)


def list_models():
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for d in sorted(MODELS_DIR.iterdir(), reverse=True):
        mf = d / "meta.json"
        if not (d.is_dir() and mf.exists()):
            continue
        try:
            meta = json.loads(mf.read_text(encoding="utf-8"))
        except Exception:
            continue
        out.append({k: meta.get(k) for k in
                    ("model_id", "created_at", "name", "dataset_name", "target", "features",
                     "feature_types", "model_type", "metrics", "n_rows_used", "warnings")}
                   | {"has_importance": bool(meta.get("feature_importance"))})
    return {"models": out, "n": len(out), "models_dir": str(MODELS_DIR),
            "source_type": "model_prediction"}


def delete_model(model_id):
    d = _model_dir(model_id)
    if not d.exists():
        return {"ok": False, "error": f"模型不存在: {model_id}"}
    shutil.rmtree(d)
    return {"ok": True, "deleted": model_id}


def get_model_meta(model_id):
    meta = json.loads((_model_dir(model_id) / "meta.json").read_text(encoding="utf-8"))
    return {"ok": True, **meta}


# ---------------- predict ----------------
def predict_model(model_id, inputs):
    if not isinstance(inputs, dict):
        raise ValueError("inputs 必须是 {特征名: 值} 的对象")
    bundle = _load_bundle(model_id)
    pre: Preprocessor = bundle["pre"]; est = bundle["model"]; meta = bundle["meta"]
    missing = [f for f in pre.features if f not in inputs]
    if missing:
        raise ValueError(f"缺少特征输入: {missing}；需要: {pre.features}")
    warnings = []
    row = []
    for j, f in enumerate(pre.features):
        v = inputs[f]
        if pre.feature_types[f] == "numeric":
            x = _sniff_number(v)
            if x is None:
                raise ValueError(f"特征 {f} 需为数值，收到 {v!r}")
            st = meta["feature_stats"][f]
            if x < st["min"] or x > st["max"]:
                warnings.append(f"{f}={x} 超出训练范围 [{st['min']}, {st['max']}]（外推，结果不可靠）")
            row.append(x)
        else:
            s = "" if v is None else str(v).strip()
            cats = pre.categories[j]
            if s not in cats:
                warnings.append(f"类别 {s!r} 未在训练数据中出现于特征「{f}」（该特征编码全 0）")
            row.append(s)
    Z = pre.transform([row])
    mu, sd = _predict(pre, est, meta["model_type"], Z)
    mean = float(mu[0]); std = float(sd[0])
    lo, hi = mean - 1.96 * std, mean + 1.96 * std
    # 训练目标全为正的量（峰位/强度/FWHM 等）不会取负值：区间下界截到 0 并说明。
    tmin = (meta.get("target_stats") or {}).get("min")
    clipped = False
    if tmin is not None and tmin >= 0 and lo < 0:
        lo = 0.0
        clipped = True
    return {"ok": True, "model_id": model_id, "target": meta["target"], "model_type": meta["model_type"],
            "prediction": {"mean": round(mean, 4), "std": round(std, 4),
                           "interval_approx_95": [round(lo, 4), round(hi, 4)],
                           "interval_clipped_at_zero": clipped},
            "inputs": inputs, "n_train": meta["n_rows_used"],
            "warnings": warnings + (["区间下界已截到 0（目标量为非负的物理量）"] if clipped else [])
                       + ["std 为模型不确定性（RF 树间离散 / GP 后验），非统计置信区间；须实验验证"],
            "source_type": "model_prediction"}


# ---------------- active learning ----------------
def suggest_experiments(model_id, batch_size=5, strategy="ei", goal="max", n_candidates=3000, seed=42):
    bundle = _load_bundle(model_id)
    pre: Preprocessor = bundle["pre"]; est = bundle["model"]; meta = bundle["meta"]
    if strategy not in ("ei", "ucb"):
        raise ValueError("strategy 可选 ei / ucb")
    if goal not in ("max", "min"):
        raise ValueError("goal 可选 max / min")
    batch_size = max(1, min(int(batch_size), 50))
    n_candidates = max(batch_size * 20, min(int(n_candidates), 20000))
    rng = np.random.default_rng(int(seed))
    d = len(pre.features)
    Xc = []
    for _ in range(n_candidates):
        row = []
        for j, f in enumerate(pre.features):
            st = meta["feature_stats"][f]
            if pre.feature_types[f] == "numeric":
                lo, hi = st["min"], st["max"]
                row.append(lo if hi <= lo else float(rng.uniform(lo, hi)))
            else:
                cats = pre.categories[j]
                row.append(cats[int(rng.integers(0, len(cats)))] if cats else "")
        Xc.append(row)
    Z = pre.transform(Xc)
    mu, sd = _predict(pre, est, meta["model_type"], Z)
    best = meta["target_stats"]["max"] if goal == "max" else meta["target_stats"]["min"]
    imp = (mu - best) if goal == "max" else (best - mu)
    sd = np.maximum(sd, 1e-9)
    if strategy == "ei":
        from math import erf
        def _cdf(z):
            return 0.5 * (1.0 + np.vectorize(math.erf)(z / math.sqrt(2.0)))
        def _pdf(z):
            return np.exp(-0.5 * z * z) / math.sqrt(2 * math.pi)
        z = imp / sd
        acq = imp * _cdf(z) + sd * _pdf(z)
    else:
        acq = mu + (1.96 * sd if goal == "max" else -1.96 * sd)
    order = np.argsort(-acq)
    # diversity-aware greedy among top pool
    pool = order[:min(len(order), max(120, batch_size * 40))]
    selected: list[int] = []

    def dist(i, j):
        s = 0.0
        for k, f in enumerate(pre.features):
            a, b = Xc[i][k], Xc[j][k]
            if pre.feature_types[f] == "numeric":
                st = meta["feature_stats"][f]
                rng_ = st["max"] - st["min"]
                s += abs(a - b) / rng_ if rng_ > 1e-12 else 0.0
            else:
                s += 0.0 if a == b else 1.0
        return s / max(1, d)

    for i in pool:
        if not selected:
            selected.append(int(i)); continue
        if min(dist(int(i), s) for s in selected) >= 0.12:
            selected.append(int(i))
        if len(selected) >= batch_size:
            break
    if len(selected) < batch_size:
        for i in order:
            if int(i) not in selected:
                selected.append(int(i))
            if len(selected) >= batch_size:
                break
    out = []
    for i in selected:
        inputs = {}
        for k, f in enumerate(pre.features):
            v = Xc[i][k]
            if pre.feature_types[f] == "numeric":
                st = meta["feature_stats"][f]
                inputs[f] = round(float(v), 4) if (st["max"] - st["min"]) < 100 else round(float(v), 2)
            else:
                inputs[f] = v
        m, s = float(mu[i]), float(sd[i])
        out.append({"inputs": inputs,
                    "predicted_mean": round(m, 4), "predicted_std": round(s, 4),
                    "interval_approx_95": [round(m - 1.96 * s, 4), round(m + 1.96 * s, 4)],
                    "acquisition": round(float(acq[i]), 4)})
    return {"ok": True, "model_id": model_id, "target": meta["target"], "goal": goal,
            "strategy": strategy, "batch_size": batch_size, "n_candidates": n_candidates,
            "candidates": out, "source_type": "model_prediction",
            "warnings": [
                "候选在训练数据特征范围内随机采样（数值均匀分布、类别按训练分布），不含未观测类别",
                "EI 用训练集最佳值作 incumbent；RF 的 std 为树间离散（近似）、GP 为后验 std；采集函数仅作排序参考",
                "实验前请核对可行性（前驱体/安全/设备），结果请回填批次库后重训模型",
            ]}


def auto_model(path, target=None, features=None):
    p, cols, rows = _read_table(path)
    if not rows:
        raise ValueError(f"{p.name}: 没有数据行")
    if target is None:
        desc = describe_data(path)
        target = desc.get("suggested_target")
        if not target:
            raise ValueError("无法自动确定数值目标列，请指定 target")
    results = []
    for mt in ("rf", "gp"):
        try:
            r = train_model(path, target, features=features, model_type=mt)
            results.append({"model_type": mt, "model_id": r["model_id"], "metrics": r["metrics"],
                            "n_rows_used": r["n_rows_used"], "warnings": r["warnings"]})
        except Exception as exc:  # gp 行数超限等
            results.append({"model_type": mt, "error": str(exc)})
    ok = [r for r in results if "model_id" in r]

    def score(r):
        met = r["metrics"]
        m = met.get("cv") or met.get("holdout") or {}
        rmse = m.get("rmse")
        return rmse if rmse is not None else float("inf")
    ok.sort(key=score)
    best = ok[0] if ok else None
    return {"ok": bool(best), "path": str(p), "target": target, "features": features,
            "best_model_id": best["model_id"] if best else None,
            "best_model_type": best["model_type"] if best else None,
            "results": results,
            "note": "自动比较 rf 与 gp 的交叉验证/留出 RMSE，选较小者；样本/体系外推仍不可靠，须实验验证",
            "source_type": "model_prediction"}
