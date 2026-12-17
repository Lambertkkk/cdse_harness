# -*- coding: utf-8 -*-
"""合成/薄膜代理模型接口(待统一工况实测数据)。

设计：只接受调用方提供的、条件齐全的实验 CSV(见
data/experiments_template.csv)，不内置任何“文献经验公式”，
不拿异构文献值直训——与项目红线一致。模型可选：
- rf: 随机森林, 不确定性 = 各树预测标准差
- gp: 高斯过程(RBF+WhiteKernel), 不确定性 = 后验标准差
小样本(<40)会给 warning：结论只作探索排序。
"""
import csv
import pickle

import numpy as np


def train_surrogate(X, y, model="rf", random_state=42):
    X = np.asarray(X, dtype=float)
    y = np.asarray(y, dtype=float)
    if X.ndim != 2 or len(X) != len(y):
        raise ValueError("X 应为二维、y 应为一维且长度一致")
    if len(X) < 8:
        raise ValueError(f"样本数 {len(X)} < 8, 无法训练代理模型; 先用 DOE 补数据")
    warnings = []
    if len(X) < 40:
        warnings.append(f"样本数仅 {len(X)} (<40): 预测只作探索排序, 必须报不确定性")
    if model == "rf":
        from sklearn.ensemble import RandomForestRegressor
        est = RandomForestRegressor(n_estimators=300, random_state=random_state, n_jobs=-1)
        est.fit(X, y)
        kind = "random_forest"
    elif model == "gp":
        from sklearn.gaussian_process import GaussianProcessRegressor
        from sklearn.gaussian_process.kernels import RBF, WhiteKernel, ConstantKernel
        from sklearn.preprocessing import StandardScaler
        scaler = StandardScaler().fit(X)
        kernel = ConstantKernel(1.0) * RBF(length_scale=np.ones(X.shape[1])) + WhiteKernel(1e-3)
        est = GaussianProcessRegressor(kernel=kernel, normalize_y=True, n_restarts_optimizer=0,
                                       random_state=random_state)
        est.fit(scaler.transform(X), y)
        kind = "gaussian_process"
        return {"kind": kind, "model": est, "scaler": scaler, "warnings": warnings,
                "n_train": int(len(X)), "n_features": int(X.shape[1])}
    else:
        raise ValueError(f"未知模型 {model}, 可选 rf/gp")
    return {"kind": kind, "model": est, "scaler": None, "warnings": warnings,
            "n_train": int(len(X)), "n_features": int(X.shape[1])}


def predict_with_uncertainty(bundle, X_new):
    X_new = np.asarray(X_new, dtype=float)
    if X_new.ndim == 1:
        X_new = X_new.reshape(1, -1)
    est = bundle["model"]
    if bundle["kind"] == "gaussian_process":
        mean, std = est.predict(bundle["scaler"].transform(X_new), return_std=True)
    else:
        tree_preds = np.stack([t.predict(X_new) for t in est.estimators_], axis=0)
        mean, std = tree_preds.mean(axis=0), tree_preds.std(axis=0)
    return {"mean": [float(v) for v in np.atleast_1d(mean)],
            "std": [float(v) for v in np.atleast_1d(std)],
            "source_type": "model_prediction",
            "model_kind": bundle["kind"], "n_train": bundle["n_train"]}


def fit_from_csv(csv_path, feature_cols, target_col, model="rf"):
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    X, y, used = [], [], []
    for i, r in enumerate(rows):
        try:
            X.append([float(r[c]) for c in feature_cols])
            y.append(float(r[target_col]))
            used.append(i)
        except (KeyError, TypeError, ValueError):
            continue
    if not X:
        raise ValueError(f"{csv_path} 中没有可用的完整数据行(特征 {feature_cols}, 目标 {target_col}); "
                         "请按 data/experiments_template.csv 填入统一工况实测值")
    bundle = train_surrogate(np.array(X), np.array(y), model=model)
    bundle["used_row_indices"] = used
    bundle["feature_cols"] = feature_cols
    bundle["target_col"] = target_col
    return bundle


def save_bundle(bundle, path):
    with open(path, "wb") as f:
        pickle.dump(bundle, f)


def load_bundle(path):
    """仅加载自己训练保存的模型文件(pickle 本地可信文件专用)。"""
    with open(path, "rb") as f:
        return pickle.load(f)
