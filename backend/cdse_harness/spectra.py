# -*- coding: utf-8 -*-
"""光谱解析与批量报告（P0，确定性计算）。

支持 CSV / TXT（制表符或空白分隔）/ Excel(.xlsx) 仪器导出；自动识别波长列与强度列；
输出 1S 激子峰、PL 峰、FWHM、Stokes 位移、拟合方法与 RMSE。
不生成任何"看似观测"的数字：所有字段带 method 与 source_file。
"""
from __future__ import annotations

import csv
import hashlib
import math
import pathlib
import re

import numpy as np


def _read_text_table(path: pathlib.Path):
    lines = path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
    rows = []
    for line in lines:
        if not line.strip():
            continue
        if line.lstrip().startswith("#"):
            continue
        parts = re.split(r"[,\t;]+|\s{1,}", line.strip())
        nums = []
        ok = True
        for p in parts:
            try:
                nums.append(float(p))
            except ValueError:
                ok = False
                break
        if ok and len(nums) >= 2:
            rows.append(nums[:2])
    return rows


def _read_xlsx(path: pathlib.Path):
    from openpyxl import load_workbook
    wb = load_workbook(path, read_only=True, data_only=True)
    ws = wb.active
    rows = []
    for row in ws.iter_rows(values_only=True):
        if not row or len(row) < 2:
            continue
        a, b = row[0], row[1]
        try:
            rows.append([float(a), float(b)])
        except (TypeError, ValueError):
            continue
    wb.close()
    return rows


def load_spectrum(path):
    """读取一个光谱文件，返回 {wavelengths, intensities}。

    自动识别列：优先首列为波长（nm）或按数值范围启发式（300–1500 视为波长）。
    """
    p = pathlib.Path(path)
    if p.suffix.lower() == ".xlsx":
        rows = _read_xlsx(p)
    else:
        rows = _read_text_table(p)
    if len(rows) < 5:
        raise ValueError(f"{p.name}: 有效数据点不足 5 个")
    arr = np.asarray(rows, dtype=float)
    x = arr[:, 0]
    y = arr[:, 1]
    if x.min() < 100 or x.max() > 3000:
        # 可能是强度在第一列，交换尝试
        if arr[:, 1].min() >= 100 and arr[:, 1].max() <= 3000:
            x, y = y, x
        elif x.max() > 3000:
            raise ValueError(f"{p.name}: 波长列数值不在合理范围(100–3000)")
    order = np.argsort(x)
    return x[order].tolist(), y[order].tolist()


def _gauss(x, amp, mu, sigma, base):
    return amp * np.exp(-0.5 * ((x - mu) / sigma) ** 2) + base


def fit_peak_nm(wavelengths, intensities):
    """单高斯+常数基线拟合，返回峰位/FWHM/RMSE/method。失败时矩估计回退。"""
    x = np.asarray(wavelengths, dtype=float)
    y = np.asarray(intensities, dtype=float)
    mu0 = float(x[int(np.argmax(y))])
    amp0 = float(y.max() - y.min())
    base0 = float(np.percentile(y, 10))
    res = {"input_n_points": int(len(x))}
    try:
        from scipy.optimize import curve_fit
        sigma0 = max((x.max() - x.min()) / 20.0, 1.0)
        popt, pcov = curve_fit(_gauss, x, y, p0=[amp0, mu0, sigma0, base0], maxfev=20000)
        amp, mu, sigma, base = [float(v) for v in popt]
        sigma = abs(sigma)
        pred = _gauss(x, amp, mu, sigma, base)
        rmse = float(np.sqrt(np.mean((y - pred) ** 2)))
        try:
            mu_se = float(np.sqrt(max(pcov[1, 1], 0)))
        except Exception:
            mu_se = None
        res.update({
            "peak_nm": round(mu, 3), "fwhm_nm": round(2.3548 * sigma, 3),
            "amplitude": round(amp, 6), "baseline": round(base, 6),
            "peak_uncertainty_nm": round(mu_se, 3) if mu_se is not None else None,
            "method": "single_gaussian_plus_constant_baseline(scipy.curve_fit)",
            "rmse": round(rmse, 6),
            "source_type": "computed_from_spectrum",
        })
    except Exception:
        w = np.clip(y - base0, 0, None)
        if w.sum() <= 0:
            raise ValueError("强度全为常数/零, 无法定峰")
        mu = float((x * w).sum() / w.sum())
        var = float((((x - mu) ** 2) * w).sum() / w.sum())
        res.update({
            "peak_nm": round(mu, 3), "fwhm_nm": round(2.3548 * math.sqrt(max(var, 0)), 3),
            "amplitude": round(amp0, 6), "baseline": round(base0, 6),
            "peak_uncertainty_nm": None,
            "method": "moment_fallback(scipy_fit_unavailable)",
            "rmse": None, "source_type": "computed_from_spectrum",
        })
    return res


def brus_size_nm(peak_nm, me=0.13, mh=0.45, eps=10.6, bulk_gap_ev=1.74):
    """Brus 方程（有效质量近似）由 1S 吸收峰估粒径。

    E(R) = Eg + ħ²π²/(2R²)(1/me+1/mh) - 1.8e²/(4πε0 ε R)
    参数默认取 CdSe 常用文献值（Wurtzite，重空穴），必须随结果一并展示。
    """
    hbar2 = 1.054571817e-34 ** 2
    m0 = 9.1093837015e-31
    e2 = 1.602176634e-19 ** 2
    eps0 = 8.8541878128e-12
    E_ev = 1239.84 / float(peak_nm)

    def solve(R):
        return (bulk_gap_ev
                + hbar2 * math.pi ** 2 / (2 * R ** 2 * m0) * (1 / me + 1 / mh) / 1.602176634e-19
                - 1.8 * e2 / (4 * math.pi * eps0 * eps * R) / 1.602176634e-19)

    # 二分：半径 0.4–10 nm，E(R) 随 R 增大单调下降
    lo, hi = 0.4e-9, 10e-9
    if E_ev >= solve(lo):
        R = lo
    elif E_ev <= solve(hi):
        R = hi
    else:
        for _ in range(80):
            mid = (lo + hi) / 2
            if solve(mid) > E_ev:
                lo = mid
            else:
                hi = mid
        R = (lo + hi) / 2
    diameter = 2 * R * 1e9
    return {
        "diameter_nm": round(diameter, 3),
        "method": "Brus_effective_mass_approx",
        "parameters": {"me": me, "mh": mh, "eps": eps, "bulk_gap_ev": bulk_gap_ev},
        "input_peak_nm": float(peak_nm),
        "source_type": "computed_from_spectrum",
        "note": "有效质量近似结果对 me/mh/eps 参数敏感；与 TEM 粒径交叉核对",
    }


def analyze_spectrum_file(path):
    x, y = load_spectrum(path)
    fit = fit_peak_nm(x, y)
    h = hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()
    return {"file": str(path), "file_name": pathlib.Path(path).name,
            "sha256": h, "fit": fit,
            "points": len(x), "wavelength_range_nm": [round(min(x), 1), round(max(x), 1)]}


def parse_spectra_dir(directory, pattern="*.csv"):
    d = pathlib.Path(directory)
    files = sorted(list(d.glob(pattern)) + (list(d.glob("*.txt")) if pattern == "*.csv" else []))
    out = []
    for f in files:
        try:
            out.append(analyze_spectrum_file(f))
        except Exception as exc:
            out.append({"file": str(f), "error": str(exc)})
    return {"directory": str(d), "n_files": len(out), "results": out,
            "source_type": "computed_from_spectrum"}


def stokes_shift_nm(uv_peak_nm, pl_peak_nm):
    return {"stokes_shift_nm": round(float(pl_peak_nm) - float(uv_peak_nm), 3),
            "source_type": "computed_from_spectrum",
            "method": "pl_peak - uv_peak"}
