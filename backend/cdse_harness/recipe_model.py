# -*- coding: utf-8 -*-
"""配方与光谱预测工具（CdSe 热注入，基于 CdSe_ML 公开数据集）。

来源：Kenis 组 *Chem. Mater.* 2024 / GitHub AutonomousWorkflows/CdSe_ML，
数据口径：热注入 CdSe（ODE 溶剂、油酸 OA 配体、Cd-油酸盐 + TOP-Se），
输入列：T_external(室温约 22 °C, 变化很小可忽略), Cd_mM, Se_mM, OA_Cd_ratio,
       T_reactor (°C), t_s (s)；目标：Peak_nm, FWHM_nm。
注意：T_external 方差极小，默认不纳入特征。数据与模型仅在该统一工况内有效，
换前驱体/配体体系（如硒脲、TOPO 体系或其它配体）不得外推。
"""
from __future__ import annotations

import csv
import pathlib

import numpy as np

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_REF_DIR = REPO / "data" / "reference"
FEATURES = ["Cd_mM", "Se_mM", "OA_Cd_ratio", "T_reactor", "t_s"]
TARGETS = ["Peak_nm", "FWHM_nm"]


def load_dataset(path, features=None):
    features = features or FEATURES
    X, peak, fwhm = [], [], []
    with open(path, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            try:
                x = [float(r[c]) for c in features]
                p = float(r["Peak_nm"])
                w = float(r["FWHM_nm"])
            except (KeyError, TypeError, ValueError):
                continue
            X.append(x); peak.append(p); fwhm.append(w)
    return np.array(X), np.array(peak), np.array(fwhm)


def train_recipe_models(ref_dir=None, n_estimators=300, random_state=0):
    """训练 Peak_nm 与 FWHM_nm 两个随机森林并保留不确定度(各树标准差)。"""
    from sklearn.ensemble import RandomForestRegressor
    d = pathlib.Path(ref_dir) if ref_dir else DEFAULT_REF_DIR
    train_csv = d / "cdse_ml_CdSe_PL_Train_Val.csv"
    if not train_csv.exists():
        raise FileNotFoundError(f"缺少训练数据: {train_csv}")
    X, peak, fwhm = load_dataset(train_csv)
    if len(X) < 30:
        raise ValueError(f"训练样本过少: {len(X)}")
    models = {}
    for target, y in (("Peak_nm", peak), ("FWHM_nm", fwhm)):
        m = RandomForestRegressor(n_estimators=n_estimators, random_state=random_state,
                                  n_jobs=-1)
        m.fit(X, y)
        models[target] = m
    return {"models": models, "features": FEATURES,
            "train_rows": int(len(X)), "train_file": str(train_csv),
            "train_experiments": _count_experiments(train_csv)}


def _count_experiments(path):
    try:
        with open(path, encoding="utf-8-sig", newline="") as f:
            return len({r.get("Expt. No") for r in csv.DictReader(f) if r.get("Expt. No")})
    except Exception:
        return 0


def predict_recipe(bundle, cds_mM, se_mM, oa_cd_ratio, t_reactor_c, t_s):
    if not (0 < t_reactor_c <= 400):
        raise ValueError("T_reactor 应在 (0, 400] °C 内")
    if t_s <= 0:
        raise ValueError("t_s 必须 > 0")
    if min(cds_mM, se_mM, oa_cd_ratio) <= 0:
        raise ValueError("浓度/比例必须 > 0")
    x = np.array([[cds_mM, se_mM, oa_cd_ratio, t_reactor_c, t_s]], dtype=float)
    out = {}
    for target in TARGETS:
        est = bundle["models"][target]
        preds = np.stack([t.predict(x) for t in est.estimators_], axis=0)
        mean = float(preds.mean()); std = float(preds.std())
        out[target] = {"mean": round(mean, 2), "std": round(std, 2),
                       "interval_approx_95": [round(mean - 1.96 * std, 2),
                                              round(mean + 1.96 * std, 2)]}
    return {
        "input": {"Cd_mM": cds_mM, "Se_mM": se_mM, "OA_Cd_ratio": oa_cd_ratio,
                  "T_reactor_c": t_reactor_c, "t_s": t_s},
        "predictions": out,
        "source_type": "model_prediction",
        "model_kind": "random_forest_ensemble_std",
        "training": {"rows": bundle["train_rows"], "experiments": bundle["train_experiments"],
                     "dataset": bundle["train_file"],
                     "source": "AutonomousWorkflows/CdSe_ML (Chem. Mater. 2024)"},
        "warnings": [
            "代理模型: 只在该公开数据集的统一工况（CdSe 热注入/油酸/TOP-Se, 210-300 C, 10-600 s）内有效, 其他体系不得外推",
            "std 为树间离散, 不是统计置信区间; 区间仅作探索排序参考",
            "该数据集无 PLQY、无配体种类变量（固定 OA 配体）, 不能用于预测 PLQY 或换配体效果",
        ],
    }


def evaluate_on_test(bundle, ref_dir=None):
    """在 CdSe_ML 论文的 out-of-distribution 测试集(Test (out)) 上报 MAE。"""
    d = pathlib.Path(ref_dir) if ref_dir else DEFAULT_REF_DIR
    res = {}
    for target, fname in (("Peak_nm", "cdse_ml_CdSe_PL_Test_(out).csv"),
                          ("FWHM_nm", "cdse_ml_CdSe_PL_Test_(out).csv")):
        p = d / fname
        if not p.exists():
            res[target] = {"status": "missing_test_file", "file": str(p)}
            continue
        X, peak, fwhm = load_dataset(p)
        if len(X) == 0:
            res[target] = {"status": "empty"}
            continue
        y = peak if target == "Peak_nm" else fwhm
        est = bundle["models"][target]
        pred = est.predict(X)
        res[target] = {"status": "ok", "n_test": int(len(X)),
                       "mae": round(float(np.mean(np.abs(pred - y))), 3),
                       "rmse": round(float(np.sqrt(np.mean((pred - y) ** 2))), 3)}
    return {"dataset": "CdSe_ML 50% dataset Test (out)（训练分布外测试集）", "targets": res,
            "source_type": "evaluation_metric"}
