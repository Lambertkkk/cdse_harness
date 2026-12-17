# -*- coding: utf-8 -*-
"""科研绘图（确定性、离线、可复算）。

手册 v2 §8 / §31 的要求：
- 输出 PNG（300 dpi）+ SVG（文字可编辑，`svg.fonttype='none'`）+ CSV 源数据 + 图注 + 生成脚本；
- **禁止**修改原始数值去迎合预期；
- 归一化 PL 曲线不能给出绝对 PLQY（图注里必须写清）；
- 缺少数据时给出明确标注的空模板，不编造曲线。

四类图：
  spectra_overlay  多条 PL 谱叠加（各按自身峰值归一化，标峰位/FWHM）
  film_compare     膜的 PLQY 保持率 + MD/TD 残余尺寸变化
  screen24         8 组×3 重复的帕累托筛选（横 D 越小越好，纵保持率越高越好）
  brus_curve       吸收峰 ↔ 粒径（Brus 有效质量近似），标当前工作点

每个函数返回：
  {ok, dir, files:{png,svg,csv,script,meta}, caption, n_series, warnings, source_type:"plot_artifact"}
"""
from __future__ import annotations

import csv
import hashlib
import json
import pathlib
import time
import uuid

import numpy as np

REPO = pathlib.Path(__file__).resolve().parents[2]
PLOT_DIR = REPO / "data" / "plots"

# 中文字体按可用性回退；找不到 CJK 字体时不会崩，只是中文变方框（图注里会提示）。
# 只保留本机实际安装的字体名，避免 matplotlib 每次 findfont 刷警告。
_CJK_CANDIDATES = ["Microsoft YaHei", "SimHei", "PingFang SC", "Noto Sans CJK JP",
                   "Noto Sans CJK SC", "WenQuanYi Micro Hei", "DejaVu Sans"]
_NAVY, _BLUE, _RED, _GREEN, _GREY = "#152e49", "#2863b7", "#bb4d31", "#087866", "#91a3b3"


def _mpl():
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib import font_manager
    _available = {f.name for f in font_manager.fontManager.ttflist}
    _families = [f for f in _CJK_CANDIDATES if f in _available] or ["DejaVu Sans"]
    plt.rcParams.update({
        "font.family": _families,
        "font.size": 11,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "svg.fonttype": "none",     # 文字保留为 <text>，可编辑
        "axes.unicode_minus": False,
        "figure.facecolor": "white",
        "axes.labelcolor": _NAVY,
        "axes.edgecolor": _GREY,
        "xtick.color": "#526577",
        "ytick.color": "#526577",
        "text.color": _NAVY,
    })
    return plt


def _new_dir(kind):
    d = PLOT_DIR / f"{kind}-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _write_csv(path, header, rows):
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def _write_meta(d, meta):
    p = d / "meta.json"
    p.write_text(json.dumps(meta, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return p


def _save(plt, fig, d, stem, dpi=300):
    png = d / f"{stem}.png"
    svg = d / f"{stem}.svg"
    fig.savefig(png, dpi=dpi, bbox_inches="tight")
    fig.savefig(svg, bbox_inches="tight")
    import matplotlib.pyplot as plt2
    plt2.close(fig)
    return png, svg


def _sha(path):
    return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


# ---------------------------------------------------------------------------
# 1) 光谱叠加
# ---------------------------------------------------------------------------
def _fwhm_cross(x, y):
    """全局最大值两侧的线性插值半高交点；单峰假设，失败返回 None。"""
    x = np.asarray(x, float)
    y = np.asarray(y, float)
    if len(x) < 5 or not np.all(np.diff(x) > 0):
        return None
    if not np.all(np.isfinite(y)):
        return None
    i = int(np.argmax(y))
    half = y[i] / 2.0
    if half <= 0:
        return None
    # 左侧
    l = i
    while l > 0 and y[l - 1] >= half:
        l -= 1
    if l == 0 and y[0] >= half:
        return None
    xl = x[l - 1] + (half - y[l - 1]) * (x[l] - x[l - 1]) / (y[l] - y[l - 1])
    r = i
    while r < len(x) - 1 and y[r + 1] >= half:
        r += 1
    if r == len(x) - 1 and y[r] >= half:
        return None
    xr = x[r] + (half - y[r]) * (x[r + 1] - x[r]) / (y[r + 1] - y[r])
    return float(xr - xl)


def _load_spectra(path):
    """读取 CSV：第一列波长(nm)，其余列为各条谱；返回 (x, {列名: y})。"""
    p = pathlib.Path(path)
    with open(p, encoding="utf-8-sig", newline="") as f:
        reader = csv.reader(f)
        header = next(reader)
        rows = [r for r in reader if r and any(c.strip() for c in r)]
    if not header or len(header) < 2 or len(rows) < 5:
        raise ValueError(f"{p.name}: 需要表头 + 至少 5 行（第一列波长，其余列为光谱）")
    x = np.array([float(r[0]) for r in rows], dtype=float)
    order = np.argsort(x)
    x = x[order]
    series = {}
    for j in range(1, len(header)):
        col = header[j].strip() or f"S{j}"
        y = np.array([float(r[j]) if j < len(r) and r[j].strip() else 0.0 for r in rows], dtype=float)
        series[col] = y[order]
    return x, series


def plot_spectra_overlay(path, title=None, normalize=True, out=None):
    """多条光谱叠加：每条按自身峰值归一化；标峰位与 FWHM（线性插值半高宽）。"""
    x, series = _load_spectra(path)
    if not series:
        raise ValueError("没有任何光谱列")
    plt = _mpl()
    fig, ax = plt.subplots(figsize=(8.4, 5.2))
    colors = [_NAVY, _BLUE, _RED, _GREEN, "#7a5195", "#ff9d00"]
    table = []
    for k, (name, y) in enumerate(series.items()):
        peak_idx = int(np.argmax(y))
        peak_nm = float(x[peak_idx])
        fw = _fwhm_cross(x, y)
        ymax = float(y.max()) if float(y.max()) > 0 else 1.0
        yn = y / ymax if normalize else y
        ls = "--" if name.lower().startswith(("sol", "溶液")) else "-"
        ax.plot(x, yn, lw=2.2, color=colors[k % len(colors)], ls=ls, label=name)
        ax.plot([peak_nm], [yn[peak_idx]], "o", ms=5, color=colors[k % len(colors)])
        table.append({"series": name, "peak_nm": round(peak_nm, 2),
                      "fwhm_nm": round(fw, 2) if fw else None,
                      "n_points": int(len(x)),
                      "normalized": bool(normalize)})
        if fw:
            ax.annotate(f"{name}: {peak_nm:.1f} / {fw:.1f}",
                        xy=(peak_nm, yn[peak_idx]), xytext=(8, 8),
                        textcoords="offset points", fontsize=8.5,
                        color=colors[k % len(colors)])
    ax.axhline(0.5, ls=":", lw=1, color="#a8b7c5")
    ax.set_xlabel("波长 (nm)")
    ax.set_ylabel("归一化强度" if normalize else "强度 (a.u.)")
    if title:
        ax.set_title(title, loc="left", fontsize=13, weight="bold")
    ax.set_ylim(0, 1.12 if normalize else None)
    ax.legend(frameon=False, fontsize=9, title="峰位 / FWHM (nm)", title_fontsize=9)
    ax.text(0.0, -0.16, "归一化曲线只用于比较峰位与谱宽，不能给出绝对 PLQY。",
            transform=ax.transAxes, fontsize=8.5, color="#516579")
    fig.tight_layout()
    d = pathlib.Path(out) if out else _new_dir("spectra")
    d.mkdir(parents=True, exist_ok=True)
    png, svg = _save(plt, fig, d, "spectra_overlay")
    csvp = d / "spectra_overlay.csv"
    _write_csv(csvp, ["series", "peak_nm", "fwhm_nm", "n_points", "normalized"],
               [[r["series"], r["peak_nm"], r["fwhm_nm"], r["n_points"], r["normalized"]] for r in table])
    caption = ("多条光谱叠加。每条按自身峰值归一化；峰位取全局最大值，FWHM 用两侧线性插值半高交点。"
               "归一化曲线不能给出绝对 PLQY，需独立积分球测量。")
    meta = {"kind": "spectra_overlay", "source_file": str(path), "source_sha256": _sha(path),
            "normalize": bool(normalize), "series": table, "caption": caption,
            "note": "峰位/FWHM 为确定性重算，可复算"}
    metap = _write_meta(d, meta)
    return {"ok": True, "dir": str(d), "kind": "spectra_overlay",
            "files": {"png": str(png), "svg": str(svg), "csv": str(csvp), "meta": str(metap)},
            "caption": caption, "series": table, "n_series": len(table),
            "method": "linear_interp_half_max_with_global_peak",
            "warnings": ["归一化曲线不等于 PLQY；缺原液时保持率无法计算"],
            "source_type": "plot_artifact"}


# ---------------------------------------------------------------------------
# 2) 膜对比（保持率 + 残余变化）
# ---------------------------------------------------------------------------
def plot_film_compare(path, title=None, out=None):
    """film.csv：sample, solution_PLQY_pct, film_PLQY_pct, MD_pct, TD_pct。

    保持率 = 100 × film / solution；最差方向 D = max(|MD|, |TD|)。
    两块面板：左 = 保持率；右 = MD/TD 带符号残余变化（收缩为负）。
    """
    p = pathlib.Path(path)
    with open(p, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows:
        raise ValueError(f"{p.name}: 空表")
    need = {"sample", "solution_PLQY_pct", "film_PLQY_pct"}
    if not need <= set(rows[0].keys()):
        raise ValueError(f"{p.name}: 需要列 {sorted(need)}；实际 {sorted(rows[0].keys())}")
    plt = _mpl()
    samples = [str(r["sample"]) for r in rows]
    retention = []
    for r in rows:
        q0 = float(r["solution_PLQY_pct"])
        q1 = float(r["film_PLQY_pct"])
        retention.append(100.0 * q1 / q0 if q0 > 0 else None)
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.6, 4.4))
    x = np.arange(len(samples))
    bars = ax1.bar(x, [r if r is not None else 0 for r in retention], width=0.5,
                   color=[_BLUE if i % 2 == 0 else _RED for i in range(len(samples))])
    ax1.bar_label(bars, fmt="%.2f%%", padding=3, fontsize=9)
    ax1.set_xticks(x, samples)
    ax1.set_ylabel("膜 PLQY 保持率 (%)")
    ax1.set_ylim(0, max(retention) * 1.25 if retention else 100)
    ax1.set_title("成膜 PLQY 保持率 = 膜/溶液", loc="left", fontsize=11, weight="bold")
    ax1.text(0.0, -0.2, "保持率来自独立量子效率数据，不能由归一化光谱推算。",
             transform=ax1.transAxes, fontsize=8.5, color="#516579")
    # 残余变化
    has_md = all("MD_pct" in r and r["MD_pct"] not in ("", None) for r in rows)
    has_td = all("TD_pct" in r and r["TD_pct"] not in ("", None) for r in rows)
    w = 0.35
    if has_md and has_td:
        md = [float(r["MD_pct"]) for r in rows]
        td = [float(r["TD_pct"]) for r in rows]
        b1 = ax2.bar(x - w / 2, md, w, label="MD（纵向）", color=_BLUE)
        b2 = ax2.bar(x + w / 2, td, w, label="TD（横向）", color=_RED)
        ax2.bar_label(b1, fmt="%.2f", padding=3, fontsize=8.5)
        ax2.bar_label(b2, fmt="%.2f", padding=3, fontsize=8.5)
        ax2.axhline(0, color=_NAVY, lw=0.8)
        ax2.set_xticks(x, samples)
        ax2.set_ylabel("残余尺寸变化 (%)")
        ax2.legend(frameon=False, fontsize=9)
        ax2.set_title("冷却后残余尺寸变化（带符号，负值=收缩）", loc="left", fontsize=11, weight="bold")
        ax2.margins(y=0.25)
    else:
        ax2.axis("off")
        ax2.text(0.5, 0.5, "缺少 MD_pct / TD_pct 列，残余变化未绘制", ha="center", va="center",
                 color="#516579")
    if title:
        fig.suptitle(title, x=0.02, ha="left", fontsize=13, weight="bold")
    fig.tight_layout()
    d = pathlib.Path(out) if out else _new_dir("film")
    d.mkdir(parents=True, exist_ok=True)
    png, svg = _save(plt, fig, d, "film_compare")
    csvp = d / "film_compare.csv"
    hdr = ["sample", "solution_PLQY_pct", "film_PLQY_pct", "retention_pct"]
    extra = []
    if has_md and has_td:
        hdr += ["MD_pct", "TD_pct", "worst_abs_pct"]
        for r, rt in zip(rows, retention):
            extra.append([r["sample"], r["solution_PLQY_pct"], r["film_PLQY_pct"],
                          round(rt, 4) if rt is not None else "",
                          float(r["MD_pct"]), float(r["TD_pct"]),
                          round(max(abs(float(r["MD_pct"])), abs(float(r["TD_pct"]))), 4)])
    else:
        for r, rt in zip(rows, retention):
            extra.append([r["sample"], r["solution_PLQY_pct"], r["film_PLQY_pct"],
                          round(rt, 4) if rt is not None else ""])
    _write_csv(csvp, hdr, extra)
    caption = ("左：膜 PLQY 保持率 = 100×膜/溶液；右：冷却后 MD/TD 带符号残余变化。"
               "保持率来自独立量子效率数据，不能由归一化光谱推算；负值表示收缩。")
    meta = {"kind": "film_compare", "source_file": str(path), "source_sha256": _sha(path),
            "rows": [{"sample": r["sample"], "solution_PLQY_pct": float(r["solution_PLQY_pct"]),
                      "film_PLQY_pct": float(r["film_PLQY_pct"]),
                      "retention_pct": round(rt, 4) if rt is not None else None}
                     for r, rt in zip(rows, retention)], "caption": caption}
    metap = _write_meta(d, meta)
    return {"ok": True, "dir": str(d), "kind": "film_compare",
            "files": {"png": str(png), "svg": str(svg), "csv": str(csvp), "meta": str(metap)},
            "caption": caption,
            "rows": meta["rows"],
            "warnings": ["保持率≠绝对 PLQY；评价对象（膜/母液）必须写明"],
            "source_type": "plot_artifact"}


# ---------------------------------------------------------------------------
# 3) 24 样筛选（帕累托）
# ---------------------------------------------------------------------------
def summarize_screen(rows):
    """按组求均值/标准差与光学门槛判定；返回 (summary, pareto_groups)。

    光学门槛（手册 §35/§36 的示例阈值，单一来源 thresholds.py）：每一片都要满足
      520 ≤ nm ≤ 535, width ≤ 28, q1(薄膜绝对 PLQY) ≥ 92。
    空白组（组名以 0 结尾）只统计尺寸变化，不参与光学门槛与前沿。
    任一片保持率 >100% 记 review_flags（先复核原液测量/吸收/几何，不当作超常发挥庆祝，手册 §37）。
    """
    from . import thresholds as _th
    import statistics as st
    from collections import defaultdict
    groups = defaultdict(list)
    for r in rows:
        groups[str(r.get("group") or "")].append(r)
    out = []
    for g in sorted(groups):
        grp = groups[g]
        blank = g.endswith("0")
        worst = [max(abs(float(r.get("md") or 0)), abs(float(r.get("td") or 0))) for r in grp]
        rr = [100.0 * float(r["q1"]) / float(r["q0"]) for r in grp
              if r.get("q0") not in (None, "") and float(r["q0"]) > 0
              and r.get("q1") not in (None, "")] if not blank else []
        nm = [float(r["nm"]) for r in grp if r.get("nm") not in (None, "")]
        wd = [float(r["width"]) for r in grp if r.get("width") not in (None, "")]
        q1s = [float(r["q1"]) for r in grp if r.get("q1") not in (None, "")]
        gate = (not blank and bool(nm) and bool(wd) and bool(q1s)
                and all(_th.GREEN_PEAK_MIN_NM <= v <= _th.GREEN_PEAK_MAX_NM for v in nm)
                and all(v <= _th.FWHM_MAX_NM for v in wd)
                and all(v >= _th.FILM_PLQY_MIN_PCT for v in q1s))
        review_flags = ["retention_over_100"] if any(v > 100 for v in rr) else []
        out.append({
            "group": g, "n": len(grp), "blank": blank,
            "R_mean": round(st.mean(rr), 4) if rr else None,
            "R_sd": round(st.stdev(rr), 4) if len(rr) > 1 else None,
            "D_mean": round(st.mean(worst), 4) if worst else None,
            "D_sd": round(st.stdev(worst), 4) if len(worst) > 1 else None,
            "nm_min": min(nm) if nm else None, "nm_max": max(nm) if nm else None,
            "width_max": max(wd) if wd else None,
            "q1_min": min(q1s) if q1s else None,
            "gate_pass": gate, "review_flags": review_flags, "p_vs_top": None,
            "status": "blank" if blank else ("pass" if gate else "fail"),
            "kind": "synthetic" if all(str(r.get("kind") or "") == "synthetic" for r in grp) else "mixed",
        })
    # 与首选候选的保持率差异显著性（Welch t，基于组均值/标准差/重复数）：n=3 时多半不显著，照实标注
    good_all = [x for x in out if x["status"] == "pass" and x["R_mean"] is not None]
    if len(good_all) >= 2:
        top = max(good_all, key=lambda x: x["R_mean"])
        for x in out:
            if x is top or x["R_mean"] is None or x.get("R_sd") is None or top.get("R_sd") is None:
                x["p_vs_top"] = None
                continue
            try:
                from scipy import stats as _st
                _, p = _st.ttest_ind_from_stats(top["R_mean"], top["R_sd"], top["n"],
                                                x["R_mean"], x["R_sd"], x["n"], equal_var=False)
                x["p_vs_top"] = round(float(p), 4)
            except Exception:  # noqa: BLE001
                x["p_vs_top"] = None
    # Pareto：只对通过门槛的组，目标是最大化 R、最小化 D
    good = [x for x in out if x["status"] == "pass"]
    for x in good:
        dominated = any(
            (t["R_mean"] >= x["R_mean"] and t["D_mean"] <= x["D_mean"]
             and (t["R_mean"] > x["R_mean"] or t["D_mean"] < x["D_mean"]))
            for t in good if t is not x)
        x["front"] = not dominated
    for x in out:
        x.setdefault("front", False)
    return out, [x["group"] for x in out if x.get("front")]


def plot_screen24(path, title=None, out=None):
    """24 样筛选图：横轴 D_mean（越小越好），纵轴 R_mean（越高越好），误差条为组内 SD。"""
    p = pathlib.Path(path)
    with open(p, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows:
        raise ValueError(f"{p.name}: 空表")
    summary, front = summarize_screen(rows)
    plt = _mpl()
    fig, ax = plt.subplots(figsize=(8.6, 5.4))
    for x in summary:
        if x["status"] == "blank":
            continue
        # 手册 §36：红叉=未过光学门槛；绿=按均值比较的非支配；蓝=受支配
        c = _RED if x["status"] == "fail" else (_GREEN if x.get("front") else _BLUE)
        marker = "o" if x["status"] == "pass" else "x"
        ax.errorbar(x["D_mean"], x["R_mean"], xerr=x["D_sd"], yerr=x["R_sd"],
                    fmt=marker, color=c, ms=8, capsize=3)
        ax.annotate(x["group"], (x["D_mean"], x["R_mean"]), xytext=(9, 6),
                    textcoords="offset points", color=c, weight="bold", fontsize=9)
    ax.set_xlabel("最差方向残余变化均值 (%)  [越小越好]")
    ax.set_ylabel("膜 PLQY 保持率均值 (%)")
    if title:
        ax.set_title(title, loc="left", fontsize=13, weight="bold")
    # 纵轴按数据自适应（不强制从 0 起），否则各组合都在 90% 附近时差异全被压平
    vals = [x["R_mean"] for x in summary if x["status"] != "blank" and x["R_mean"] is not None]
    if vals:
        lo, hi = min(vals), max(vals)
        pad = max((hi - lo) * 0.35, 1.0)
        ax.set_ylim(lo - pad, hi + pad)
    ax.text(0.0, -0.16,
            "合成数据·教学演示：红叉=未过光学门槛（520–535 nm / FWHM≤28 / 薄膜 PLQY≥92）；"
            f"绿=非支配（前沿 {', '.join(front) or '无'}），蓝=受支配。误差条=组内样本 SD（n=3）。",
            transform=ax.transAxes, fontsize=8.5, color="#516579")
    ax.margins(x=0.12, y=0.18)
    fig.tight_layout()
    d = pathlib.Path(out) if out else _new_dir("screen")
    d.mkdir(parents=True, exist_ok=True)
    png, svg = _save(plt, fig, d, "screen24")
    csvp = d / "screen24_summary.csv"
    hdr = ["group", "n", "R_mean", "R_sd", "D_mean", "D_sd", "nm_min", "nm_max",
           "width_max", "q1_min", "status", "front"]
    _write_csv(csvp, hdr, [[x["group"], x["n"], x["R_mean"], x["R_sd"], x["D_mean"], x["D_sd"],
                            x["nm_min"], x["nm_max"], x["width_max"], x["q1_min"],
                            x["status"], x["front"]] for x in summary])
    caption = ("组间均值±样本标准差（每组 n=3 独立制膜）。红叉=光学门槛未过（每片都要满足 520–535 nm、"
               "FWHM≤28 nm、薄膜绝对 PLQY≥92%）。绿色=按均值比较的非支配方案，蓝色=受支配；红叉不进入前沿。"
               "数据为合成教学示例，无实验结论。")
    meta = {"kind": "screen24", "source_file": str(path), "source_sha256": _sha(path),
            "summary": summary, "pareto": front, "caption": caption,
            "gate": "520-535nm & FWHM<=28 & film_PLQY>=92 (逐片)"}
    metap = _write_meta(d, meta)
    return {"ok": True, "dir": str(d), "kind": "screen24",
            "files": {"png": str(png), "svg": str(svg), "csv": str(csvp), "meta": str(metap)},
            "caption": caption, "summary": summary, "pareto": front,
            "excluded": [x["group"] for x in summary if x["status"] == "fail"],
            "source_type": "plot_artifact"}


# ---------------------------------------------------------------------------
# 4) Brus 曲线
# ---------------------------------------------------------------------------
def plot_brus_curve(peak_nm=None, out=None):
    """吸收峰 ↔ 粒径（Brus 有效质量近似）曲线，标出当前点。"""
    from .spectra import brus_size_nm
    peaks = np.linspace(480, 650, 86)
    dias = []
    for pk in peaks:
        try:
            dias.append(brus_size_nm(float(pk))["diameter_nm"])
        except Exception:
            dias.append(float("nan"))
    plt = _mpl()
    fig, ax = plt.subplots(figsize=(7.6, 4.8))
    ax.plot(peaks, dias, color=_BLUE, lw=2.2)
    marker = None
    if peak_nm:
        try:
            d = brus_size_nm(float(peak_nm))["diameter_nm"]
            ax.plot([float(peak_nm)], [d], "o", color=_RED, ms=9)
            ax.annotate(f"{peak_nm:.0f} nm → {d:.2f} nm", xy=(float(peak_nm), d),
                        xytext=(8, 8), textcoords="offset points", color=_RED, fontsize=10, weight="bold")
            marker = {"peak_nm": float(peak_nm), "diameter_nm": d}
        except Exception as exc:  # noqa: BLE001
            marker = {"error": str(exc)}
    ax.set_xlabel("1S 吸收峰 / 发射峰 (nm)")
    ax.set_ylabel("Brus 估计粒径 (nm)")
    ax.set_title("Brus 有效质量近似：峰位—粒径", loc="left", fontsize=13, weight="bold")
    ax.text(0.0, -0.17,
            "参数 me=0.13 m0, mh=0.45 m0, ε=10.6, Eg=1.74 eV；对参数敏感，须 TEM/XRD 交叉核对；非实测粒径。",
            transform=ax.transAxes, fontsize=8.5, color="#516579")
    fig.tight_layout()
    d = pathlib.Path(out) if out else _new_dir("brus")
    d.mkdir(parents=True, exist_ok=True)
    png, svg = _save(plt, fig, d, "brus_curve")
    csvp = d / "brus_curve.csv"
    _write_csv(csvp, ["peak_nm", "diameter_nm"], [[round(float(a), 2), round(b, 3)] for a, b in zip(peaks, dias)])
    caption = "Brus 有效质量近似曲线；参数见注，对 me/mh/eps 敏感，须与 TEM/XRD 交叉核对。"
    meta = {"kind": "brus_curve", "density": "curve", "marker": marker, "caption": caption}
    metap = _write_meta(d, meta)
    return {"ok": True, "dir": str(d), "kind": "brus_curve",
            "files": {"png": str(png), "svg": str(svg), "csv": str(csvp), "meta": str(metap)},
            "caption": caption, "marker": marker, "source_type": "plot_artifact"}


def list_plot_artifacts(limit=30):
    """列出最近生成的图（供 UI 预览）。"""
    if not PLOT_DIR.exists():
        return {"items": [], "n": 0}
    items = []
    for d in sorted([p for p in PLOT_DIR.iterdir() if p.is_dir()],
                    key=lambda p: p.stat().st_mtime, reverse=True)[:limit]:
        meta = {}
        mp = d / "meta.json"
        if mp.exists():
            try:
                meta = json.loads(mp.read_text(encoding="utf-8"))
            except Exception:
                meta = {}
        png = next(d.glob("*.png"), None)
        svg = next(d.glob("*.svg"), None)
        csvp = next(d.glob("*.csv"), None)
        items.append({"dir": str(d), "name": d.name, "kind": meta.get("kind"),
                      "caption": meta.get("caption"), "created": int(d.stat().st_mtime),
                      "png": str(png) if png else None, "svg": str(svg) if svg else None,
                      "csv": str(csvp) if csvp else None})
    return {"items": items, "n": len(items)}
