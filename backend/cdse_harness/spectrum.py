# -*- coding: utf-8 -*-
"""PL/吸收光谱峰拟合：峰位、FWHM、峰高、基线。

方法：单高斯+常数基线拟合(scipy curve_fit)；失败时退化为
强度加权矩估计并明确标注 method。只做峰形统计，不做机理推断。
"""
import csv
import pathlib

import numpy as np


def _gaussian(x, amp, mu, sigma, base):
    return amp * np.exp(-0.5 * ((x - mu) / sigma) ** 2) + base


def fit_peak(wavelengths, intensities):
    x = np.asarray(wavelengths, dtype=float)
    y = np.asarray(intensities, dtype=float)
    order = np.argsort(x)
    x, y = x[order], y[order]
    mu0 = float(x[np.argmax(y)])
    amp0 = float(y.max() - y.min())
    base0 = float(np.percentile(y, 10))
    result = {"input_n_points": int(len(x))}
    try:
        from scipy.optimize import curve_fit
        sigma0 = max((x.max() - x.min()) / 20.0, 1.0)
        popt, _ = curve_fit(_gaussian, x, y, p0=[amp0, mu0, sigma0, base0], maxfev=20000)
        amp, mu, sigma, base = [float(v) for v in popt]
        sigma = abs(sigma)
        pred = _gaussian(x, amp, mu, sigma, base)
        result.update({
            "peak_nm": round(mu, 3), "fwhm_nm": round(2.3548 * sigma, 3),
            "amplitude": round(amp, 6), "baseline": round(base, 6),
            "method": "single_gaussian_plus_constant_baseline(scipy.curve_fit)",
            "rmse": round(float(np.sqrt(np.mean((y - pred) ** 2))), 6),
            "source_type": "computed_from_spectrum",
        })
    except Exception:
        # 矩估计退化
        w = np.clip(y - base0, 0, None)
        if w.sum() <= 0:
            raise ValueError("强度全为常数/零, 无法定峰")
        mu = float((x * w).sum() / w.sum())
        var = float((((x - mu) ** 2) * w).sum() / w.sum())
        result.update({
            "peak_nm": round(mu, 3), "fwhm_nm": round(2.3548 * np.sqrt(max(var, 0)), 3),
            "amplitude": round(amp0, 6), "baseline": round(base0, 6),
            "method": "moment_fallback(scipy拟合不可用时)",
            "rmse": None, "source_type": "computed_from_spectrum",
        })
    return result


def load_spectrum_csv(path):
    """容忍列名: wavelength_nm|波长|wave|nm 与 intensity|强度|PL|inten。"""
    with open(path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        fields = {c.lower().strip(): c for c in (reader.fieldnames or [])}
        xcol = next((fields[k] for k in fields if "wave" in k or k in ("nm", "波长", "x")), None)
        ycol = next((fields[k] for k in fields if "inten" in k or k in ("pl", "强度", "y")), None)
        if xcol is None or ycol is None:
            raise ValueError(f"无法识别谱图列, 列名为 {reader.fieldnames}; 需要波长列与强度列各一")
        xs, ys = [], []
        for row in reader:
            try:
                xs.append(float(row[xcol])); ys.append(float(row[ycol]))
            except (TypeError, ValueError):
                continue
    if len(xs) < 5:
        raise ValueError("有效数据点不足 5 个")
    return xs, ys


def fit_spectrum_csv(path):
    xs, ys = load_spectrum_csv(pathlib.Path(path))
    out = fit_peak(xs, ys)
    out["source_file"] = str(path)
    return out
