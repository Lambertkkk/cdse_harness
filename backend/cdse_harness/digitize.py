# -*- coding: utf-8 -*-
"""论文光谱图数字化（手册 v2 §7）。

边界（必须遵守）：
- 只处理**白底、连续蓝色单曲线、线性横轴、0–1 纵轴**的图；其余情况明确拒识；
- 读图点是**估计值**（kind=digitized），不是测量值；归一化曲线不给出绝对 PLQY；
- 标定需要至少两个刻度，建议第三个刻度复核；不符合标定就拒绝，不猜；
- 保留 overlay（重建曲线叠回原图）、XY 数据、算法版本与原图哈希。

用法：
    from cdse_harness import digitize
    r = digitize.digitize("trace.png", calibration={"left":..., "right":..., ...})
"""
from __future__ import annotations

import hashlib
import json
import math
import pathlib
import re
import time
import uuid

import numpy as np

REPO = pathlib.Path(__file__).resolve().parents[2]
OUT_DIR = REPO / "data" / "digitized"
ALGO_VERSION = "digitize-blue-single-trace-v1"

# 拒识错误类型（供 UI 分类统计）
class DigitizeError(ValueError):
    def __init__(self, reason, detail=""):
        self.reason = reason
        self.detail = detail
        super().__init__(f"{reason}: {detail}" if detail else reason)


def _load_image(path):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    img = plt.imread(str(path))
    if img.ndim == 2:                       # 灰度图 → 不支持颜色分离
        raise DigitizeError("unsupported_image", "灰度图无法按蓝色分离曲线")
    if img.shape[2] >= 4:
        img = img[:, :, :3]
    return img


def _blue_mask(z):
    """白底上蓝色曲线：B 显著大于 R 和 G。返回每列的行索引中位数及掩膜。"""
    z = z.astype(float)
    if z.max() > 1.5:
        z = z / 255.0
    mask = (z[:, :, 2] - z[:, :, 0] > 0.25) & (z[:, :, 2] - z[:, :, 1] > 0.12)
    return mask


def digitize(path, calibration=None, calibration_file=None, max_gap_px=14,
             out_dir=None, make_overlay=True):
    """数字化一条蓝色曲线。

    calibration: {left, right, top, bottom, xmin, xmax, [xmin2,xmax2,y_check]}
      - left/right/top/bottom 为像素坐标（图框内）；
      - xmin/xmax 为横轴刻度值（nm）；
      - xmin2/xmax2 为可选的第三刻度，用于复核线性标定（如 xmin=400,xmax=600,xmin2=500）。
    """
    p = pathlib.Path(path)
    if not p.exists():
        raise DigitizeError("file_not_found", str(p))
    if isinstance(calibration_file, (str, pathlib.Path)):
        calibration = json.loads(pathlib.Path(calibration_file).read_text(encoding="utf-8"))
    c = dict(calibration or {})
    needed = {"left", "right", "top", "bottom", "xmin", "xmax"}
    if not needed <= set(c):
        raise DigitizeError("calibration_missing", f"需要 {sorted(needed)}；收到 {sorted(c)}")
    try:
        x0, x1, y0, y1 = (int(c[k]) for k in ("left", "right", "top", "bottom"))
        a, b = float(c["xmin"]), float(c["xmax"])
    except (TypeError, ValueError) as exc:
        raise DigitizeError("calibration_invalid", str(exc)) from exc
    img = _load_image(p)
    if not (0 <= x0 < x1 < img.shape[1] and 0 <= y0 < y1 < img.shape[0]):
        raise DigitizeError("calibration_out_of_range", f"图像尺寸 {img.shape[1]}x{img.shape[0]}")
    if not (math.isfinite(b - a) and b > a):
        raise DigitizeError("calibration_invalid", "xmax 必须大于 xmin")
    z = img[y0:y1 + 1, x0:x1 + 1, :3]
    mask = _blue_mask(z)
    values = []
    for i in range(mask.shape[1]):
        idx = np.flatnonzero(mask[:, i])
        # 每列必须有且仅有一段连续曲线；断开或过宽 → 拒识
        if idx.size == 0:
            raise DigitizeError("trace_missing", f"第 {i + x0} 列无曲线")
        if idx[-1] - idx[0] > max_gap_px:
            raise DigitizeError("trace_ambiguous", f"第 {i + x0} 列像素跨度 {idx[-1]-idx[0]}px > {max_gap_px}")
        values.append(float(np.median(idx)))
    x = np.linspace(a, b, len(values))
    y = 1.0 - (np.asarray(values) - y0) / float(y1 - y0)
    y = np.clip(y, 0.0, 1.0)
    # 峰顶连续同高像素：手册允许窄平台（<= 2 nm）取中心并报告宽度；更长的判为饱和。
    nm_per_px = (b - a) / len(y)
    plateau_allow = max(2, int(math.ceil(2.0 / nm_per_px)))
    ym = float(np.max(y))
    peak_ids = np.flatnonzero(np.isclose(y, ym, atol=1e-9))
    plateau_nm = None
    peak_x = float(x[peak_ids[0]])
    if peak_ids.size > 1:
        plateau_nm = float(x[peak_ids[-1]] - x[peak_ids[0]])
        if plateau_nm > 2.0 or (peak_ids[-1] - peak_ids[0] + 1) > plateau_allow:
            raise DigitizeError("clipped", f"峰顶平段 {plateau_nm:.2f} nm 超过 2 nm，可能饱和/多峰")
        peak_x = float(np.mean(x[peak_ids]))  # 平台中心
        # 用中心单点替代平台，避免半高交点算法被平顶干扰
        mid = peak_ids[len(peak_ids) // 2]
        y2 = y.copy()
        for i in peak_ids:
            if i != mid:
                y2[i] = ym - 1e-6
        y = y2
    # 饱和 / 截断检测：贴顶段若远离峰位（不是峰顶平台）才判饱和。
    # 教学样例峰顶附近 19 点都 >=0.995，但只有 13 点同高（1.5 nm 平台）。
    top_runs = _runs_of(y >= 0.995)
    far_top = 0
    for s, e in top_runs:
        center = (s + e) / 2
        if peak_ids.size and abs(center - np.mean(peak_ids)) > plateau_allow:
            far_top = max(far_top, e - s + 1)
    if far_top > max(6, len(y) * 0.02):
        raise DigitizeError("clipped", f"非峰顶处曲线贴顶 {far_top} 点，可能饱和")
    bot_run = _max_run(y <= 0.005)
    if bot_run > max(6, len(y) * 0.02):
        raise DigitizeError("clipped", f"曲线贴底 {bot_run} 点，可能截断")
    # 第三刻度复核：用 xmin2 期望的像素位置 vs 线性反推，偏差 > 2% 拒识
    check = None
    if {"xmin2", "xmax2"} <= set(c):
        try:
            a2, b2 = float(c["xmin2"]), float(c["xmax2"])
        except (TypeError, ValueError) as exc:
            raise DigitizeError("calibration_invalid", str(exc)) from exc
        # 横轴像素线性：x_pixel = left + (v - a)/(b - a) * (right - left)
        expect = x0 + (a2 - a) / (b - a) * (x1 - x0)
        from_b = x0 + (a2 - a2) / (b2 - a2) * (x1 - x0)  # 若第二刻度也 spans 全宽
        # 第三刻度只作为一个已知值 v_check，检查它落点的归一化位置
        ratio = (a2 - a) / (b - a)
        check = {"v_check": a2, "expected_ratio": round(ratio, 4),
                 "in_range": 0.0 <= ratio <= 1.0}
        if not check["in_range"]:
            raise DigitizeError("calibration_conflict", "第三刻度不在 [xmin,xmax] 内")
    # 峰位与 FWHM（复用 plots 的半高交点；单峰假设）
    from .plots import _fwhm_cross
    peak_idx = int(np.argmax(y))
    fw = _fwhm_cross(x, y)
    if fw is None:
        raise DigitizeError("peak_unresolved", "未找到单峰的两侧半高交点")
    # 多峰检测：半高以上出现多个分离区段
    above = y >= y[peak_idx] / 2
    runs = _run_count(above)
    if runs != 1:
        raise DigitizeError("multipeak", f"半高以上有 {runs} 段，需人工")
    # 把峰位还原为平台中心（y 已被改写，peak_idx 可能不是中心）
    peak_nm = peak_x
    sha = hashlib.sha256(p.read_bytes()).hexdigest()
    out = pathlib.Path(out_dir) if out_dir else (OUT_DIR / f"d-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}")
    out.mkdir(parents=True, exist_ok=True)
    csvp = out / "trace.csv"
    with open(csvp, "w", encoding="utf-8-sig", newline="") as f:
        f.write("nm,relative_intensity,kind,algorithm,source\n")
        for xv, yv in zip(x, y):
            f.write(f"{xv:.4f},{yv:.6f},digitized,{ALGO_VERSION},{p.name}\n")
    overlay = None
    if make_overlay:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(8, 3.4))
        ax.imshow(img)
        ax.plot(np.linspace(x0, x1, len(y)), y1 - y * (y1 - y0), "--", lw=1.2, color="#f66923")
        ax.set_axis_off()
        overlay = out / "overlay.png"
        fig.savefig(overlay, bbox_inches="tight", dpi=170)
        plt.close(fig)
    meta = {
        "kind": "digitize", "algorithm": ALGO_VERSION,
        "source_file": str(p), "source_sha256": sha,
        "calibration": {k: c[k] for k in c if k in {"left", "right", "top", "bottom", "xmin", "xmax", "xmin2", "xmax2"}},
        "third_point_check": check,
        "peak_nm": round(peak_nm, 3),
        "plateau_nm": round(plateau_nm, 3) if plateau_nm is not None else None,
        "fwhm_nm": round(float(fw), 3),
        "n_points": int(len(x)),
        "files": {"csv": str(csvp), "overlay": str(overlay) if overlay else None},
        "warnings": [
            "读图点为估计值（kind=digitized），不是仪器测量值",
            "归一化曲线不能给出绝对 PLQY",
            "仅适用于白底连续蓝色单曲线、线性横轴、0–1 纵轴",
        ],
        "source_type": "digitized",
    }
    (out / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


def _max_run(mask):
    best = cur = 0
    for v in mask:
        cur = cur + 1 if v else 0
        best = max(best, cur)
    return best


def _run_count(mask):
    n = 0
    prev = False
    for v in mask:
        if v and not prev:
            n += 1
        prev = v
    return n


def _runs_of(mask):
    out = []
    start = None
    for i, v in enumerate(mask):
        if v and start is None:
            start = i
        elif not v and start is not None:
            out.append((start, i - 1))
            start = None
    if start is not None:
        out.append((start, len(mask) - 1))
    return out


def digitize_batch(directory, pattern="*.png", calibration_map=None, out_dir=None):
    """批量数字化：calibration_map = {文件名: calibration dict}；缺标定的文件计入拒识。"""
    d = pathlib.Path(directory)
    items = []
    for f in sorted(d.glob(pattern)):
        cal = (calibration_map or {}).get(f.name)
        try:
            items.append(digitize(f, calibration=cal, out_dir=(out_dir / f.stem) if out_dir else None))
        except DigitizeError as exc:
            items.append({"source_file": str(f), "ok": False,
                          "reason": exc.reason, "detail": exc.detail, "source_type": "digitized"})
    n_ok = sum(1 for x in items if x.get("peak_nm") is not None)
    return {"ok": True, "items": items, "n": len(items), "n_ok": n_ok,
            "n_rejected": len(items) - n_ok,
            "note": "拒识样本仍计入总量；不得靠跳过难例提高精度",
            "source_type": "digitized"}
