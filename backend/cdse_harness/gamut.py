# -*- coding: utf-8 -*-
"""量子点光谱 → 显示色域评价（手册 v2 §10）。

规则（手册原文要点）：
- 缺背光出射谱 S 与 RGB 滤色片透过谱 Ti 时，只评价材料光谱，不做整机色域结论；
- 有 S 时按 Si = S × Ti 合成三通道；只有蓝光 + 原液谱时缺吸收/漏蓝/散射/转换权重 → 停止推断；
- xy 与 u'v' 分开存，保存观察者与软件版本；
- 面积比 = 样品三角形面积 / 参考三角形面积；覆盖率 = 交集面积 / 参考面积，且 <= 100%；
- 三道自检：同三角形=100/100；内接半面积=50/50；同面积平移=100/<100。

实现：CIE 1931 2° 标准观察者（CIE 15:2004 表格，5 nm 步长），
参考色域默认 BT.2020（xy 顶点）。没有 colour-science 依赖。
"""
from __future__ import annotations

import json
import math
import pathlib
import time
import uuid

import numpy as np

REPO = pathlib.Path(__file__).resolve().parents[2]
OUT_DIR = REPO / "data" / "gamut"
ALGO_VERSION = "gamut-cie1931-2deg-bt2020-v1"

# CIE 1931 2° standard observer, 380–780 nm @ 5 nm (x̄, ȳ, z̄).
_CIE_DATA = """380 0.001368 0.000039 0.006450
385 0.002236 0.000064 0.010550
390 0.004243 0.000120 0.020050
395 0.007650 0.000217 0.036210
400 0.014310 0.000396 0.067850
405 0.023190 0.000640 0.110200
410 0.034510 0.000930 0.170300
415 0.047130 0.001260 0.253000
420 0.063270 0.001800 0.365000
425 0.079500 0.002450 0.493000
430 0.096600 0.003270 0.638000
435 0.112600 0.004160 0.784000
440 0.128200 0.005150 0.923000
445 0.141200 0.006230 1.045000
450 0.154400 0.007400 1.155000
455 0.166300 0.008690 1.255000
460 0.175500 0.009950 1.317000
465 0.181900 0.011260 1.359000
470 0.185200 0.012480 1.369000
475 0.185200 0.013540 1.355000
480 0.182100 0.014680 1.317000
485 0.176200 0.016030 1.247000
490 0.167600 0.017770 1.158000
495 0.155500 0.020140 1.052000
500 0.141200 0.023410 0.933000
505 0.125900 0.028000 0.812000
510 0.110200 0.034000 0.710000
515 0.094200 0.041580 0.608000
520 0.078200 0.051170 0.508000
525 0.063470 0.062570 0.414000
530 0.050190 0.075540 0.331000
535 0.039100 0.089770 0.261000
540 0.029800 0.105500 0.203000
545 0.022030 0.122100 0.156000
550 0.016170 0.139900 0.117000
555 0.011590 0.158200 0.086300
560 0.008750 0.178900 0.064500
565 0.006750 0.201600 0.050100
570 0.005750 0.228000 0.038800
575 0.005420 0.257100 0.030100
580 0.005930 0.288500 0.024300
585 0.007780 0.322300 0.020100
590 0.011350 0.358400 0.017400
595 0.016840 0.396500 0.015900
600 0.024290 0.436600 0.014900
605 0.034750 0.478200 0.014100
610 0.048670 0.520700 0.013400
615 0.066130 0.563700 0.012800
620 0.085970 0.606300 0.012200
625 0.109600 0.647900 0.011600
630 0.137500 0.687900 0.011000
635 0.169900 0.725300 0.010400
640 0.206500 0.759500 0.009900
645 0.247700 0.790300 0.009400
650 0.293800 0.817000 0.008900
655 0.344900 0.839800 0.008500
660 0.400200 0.858500 0.008200
665 0.459900 0.873000 0.007900
670 0.522700 0.883400 0.007600
675 0.587200 0.889800 0.007300
680 0.653300 0.892000 0.007000
685 0.719000 0.890300 0.006700
690 0.782100 0.884800 0.006400
695 0.842800 0.875600 0.006100
700 0.900000 0.863200 0.005800
705 0.952800 0.847800 0.005500
710 0.998600 0.830000 0.005200
715 1.038100 0.809700 0.005000
720 1.073100 0.787000 0.004700
725 1.102700 0.762200 0.004500
730 1.127500 0.735700 0.004300
735 1.147500 0.707900 0.004100
740 1.162300 0.679100 0.003900
745 1.172500 0.649500 0.003800
750 1.178300 0.619600 0.003600
755 1.180300 0.589600 0.003500
760 1.178200 0.559800 0.003400
765 1.172500 0.530300 0.003300
770 1.163600 0.501300 0.003200
775 1.151800 0.473000 0.003100
780 1.137400 0.445700 0.003000"""
_CMF = np.array([[float(v) for v in line.split()] for line in _CIE_DATA.strip().splitlines()])
WL = _CMF[:, 0]
XBAR, YBAR, ZBAR = _CMF[:, 1], _CMF[:, 2], _CMF[:, 3]

BT2020_XY = {"R": (0.708, 0.292), "G": (0.170, 0.797), "B": (0.131, 0.046)}
BT709_XY = {"R": (0.640, 0.330), "G": (0.300, 0.600), "B": (0.150, 0.060)}


def _interp_spectrum(spec, grid=WL, label=""):
    """spec: {wavelength: intensity} 或 (wl_array, int_array) 或 [(wl,int),...]。"""
    if isinstance(spec, dict) and {"wavelength", "intensity"} <= set(spec):
        w = np.asarray(spec["wavelength"], float)
        v = np.asarray(spec["intensity"], float)
    elif isinstance(spec, dict):
        w = np.array([float(x) for x in spec.keys()])
        v = np.array([float(x) for x in spec.values()])
    elif isinstance(spec, (list, tuple)) and len(spec) == 2 and not isinstance(spec[0], (int, float)):
        w, v = np.asarray(spec[0], float), np.asarray(spec[1], float)
    elif isinstance(spec, (list, tuple)) and spec and isinstance(spec[0], (list, tuple)):
        w = np.array([float(p[0]) for p in spec])
        v = np.array([float(p[1]) for p in spec])
    else:
        raise ValueError(f"{label}: 光谱格式不支持")
    if len(w) < 2 or np.any(np.diff(w) <= 0):
        raise ValueError(f"{label}: 波长须递增且至少 2 点")
    if len(v) != len(w):
        raise ValueError(f"{label}: 波长与强度点数不一致")
    if np.any(v < 0) or not np.all(np.isfinite(v)):
        raise ValueError(f"{label}: 强度须非负且有限")
    return np.interp(grid, w, v, left=0.0, right=0.0)


def _xyz_of(spd):
    X = float(np.trapezoid(spd * XBAR, WL))
    Y = float(np.trapezoid(spd * YBAR, WL))
    Z = float(np.trapezoid(spd * ZBAR, WL))
    return X, Y, Z


def _xy_of(spd):
    X, Y, Z = _xyz_of(spd)
    s = X + Y + Z
    if s <= 0:
        raise ValueError("XYZ 分母为零，拒算")
    return X / s, Y / s


def _uv_of(spd):
    X, Y, Z = _xyz_of(spd)
    s = X + 15 * Y + 3 * Z
    if s <= 0:
        raise ValueError("u'v' 分母为零，拒算")
    return 4 * X / s, 9 * Y / s


def _poly_area(poly):
    p = np.asarray(poly, float)
    x, y = p[:, 0], p[:, 1]
    return 0.5 * abs(float(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1))))


def _clip(poly, clip_tri=None):
    """Sutherland–Hodgman：凸多边形裁剪（参考三角形为凸）。"""
    clip_tri = clip_tri or [BT2020_XY[k] for k in "RGB"]
    def inside(p, a, b):
        return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-12
    def inter(p, q, a, b):
        x1, y1 = p; x2, y2 = q; x3, y3 = a; x4, y4 = b
        d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
        if abs(d) < 1e-15:
            return q
        t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d
        return (x1 + t * (x2 - x1), y1 + t * (y2 - y1))
    out = list(poly)
    for i in range(3):
        a, b = clip_tri[i], clip_tri[(i + 1) % 3]
        inp = out
        out = []
        if not inp:
            break
        s = inp[-1]
        for e in inp:
            if inside(e, a, b):
                if not inside(s, a, b):
                    out.append(inter(s, e, a, b))
                out.append(e)
            elif inside(s, a, b):
                out.append(inter(s, e, a, b))
            s = e
    return out


def gamut_from_spectra(backlight=None, filters=None, channels=None,
                       reference="BT2020", observer="CIE1931_2deg"):
    """计算色域。

    三种输入情形：
    1) backlight + filters：Sᵢ = S × Tᵢ（手册简化模型）→ 合成通道 → xy → 面积比/覆盖率；
    2) channels：已测得的三基色出屏谱（优先）→ 直接积分；
    3) 只有材料光谱：拒绝整机色域推断，返回 needs_input。

    filters / channels 均为 dict：{"R": spec, "G": spec, "B": spec}。
    """
    ref = {"BT2020": BT2020_XY, "BT709": BT709_XY}.get(reference)
    if not ref:
        raise ValueError("reference 仅支持 BT2020 / BT709")
    if observer != "CIE1931_2deg":
        raise ValueError("本实现仅支持 CIE1931_2deg 标准观察者；xy/u'v' 分开存")
    if channels:
        if not all(k in channels for k in "RGB"):
            raise ValueError("channels 需含 R/G/B 三条谱")
        ch = {k: _interp_spectrum(channels[k], label=f"channel {k}") for k in "RGB"}
        mode = "measured_channels"
        missing = []
    elif backlight is not None and filters:
        if not all(k in filters for k in "RGB"):
            raise ValueError("filters 需含 R/G/B 三条透过谱")
        S = _interp_spectrum(backlight, label="backlight")
        ch = {k: S * _interp_spectrum(filters[k], label=f"filter {k}") for k in "RGB"}
        mode = "backlight_times_filter"
        missing = []
    else:
        return {"ok": False, "status": "needs_input", "source_type": "gamut_evaluation",
                "reason": "缺背光出射谱与滤色片透过谱，或三基色实测出屏谱；只评价材料光谱，不做整机色域结论",
                "warnings": ["归一化峰位不能给出色域"]}
    pts_xy = {}
    pts_uv = {}
    xyz = {}
    for k in "RGB":
        pts_xy[k] = _xy_of(ch[k])
        pts_uv[k] = _uv_of(ch[k])
        xyz[k] = _xyz_of(ch[k])
    sample_poly = [pts_xy[k] for k in "RGB"]
    ref_poly = [ref[k] for k in "RGB"]
    area_s, area_r = _poly_area(sample_poly), _poly_area(ref_poly)
    if area_r <= 0:
        raise ValueError("参考三角形面积为零，拒算")
    inter_poly = _clip(sample_poly, ref_poly)
    area_i = _poly_area(inter_poly) if len(inter_poly) >= 3 else 0.0
    ratio = area_s / area_r
    coverage = min(area_i / area_r, 1.0)   # 覆盖率不能超过 100%
    grid = WL.tolist()
    d = pathlib.Path(OUT_DIR) / f"g-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"
    d.mkdir(parents=True, exist_ok=True)
    csvp = d / "gamut.csv"
    import csv
    with open(csvp, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["channel", "x", "y", "u_prime", "v_prime", "X", "Y", "Z"])
        for k in "RGB":
            w.writerow([k, *[round(v, 6) for v in pts_xy[k]],
                        *[round(v, 6) for v in pts_uv[k]],
                        *[round(v, 6) for v in xyz[k]]])
        w.writerow(["METRIC", "area_ratio", round(ratio, 6)])
        w.writerow(["METRIC", "coverage", round(coverage, 6)])
    meta = {
        "ok": True, "status": "computed", "source_type": "gamut_evaluation",
        "mode": mode, "reference": reference, "observer": observer,
        "algorithm": ALGO_VERSION,
        "xy": {k: [round(v, 6) for v in pts_xy[k]] for k in "RGB"},
        "u_prime_v_prime": {k: [round(v, 6) for v in pts_uv[k]] for k in "RGB"},
        "sample_triangle_area": round(area_s, 6),
        "reference_triangle_area": round(area_r, 6),
        "intersection_area": round(area_i, 6),
        "area_ratio_percent": round(100 * ratio, 3),
        "coverage_percent": round(100 * coverage, 3),
        "intersection_polygon": [[round(float(a), 6), round(float(b), 6)] for a, b in inter_poly],
        "files": {"csv": str(csvp)},
        "warnings": [
            "面积比与覆盖率定义不同；覆盖率不能超过 100%",
            "企业实测与模拟估算须分列；缺滤色片时不得推断整机色域",
            "xy 与 u'v' 分开存，须记录观察者（CIE 1931 2°）",
        ],
    }
    (d / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


def self_check():
    """手册 §10 三道自检。通过返回 details。"""
    def tri(scale=1.0, shift=(0.0, 0.0)):
        base = np.array([np.array(ref_xy) * scale + np.array(shift) for ref_xy in BT2020_XY.values()])
        return {"R": tuple(base[0]), "G": tuple(base[1]), "B": tuple(base[2])}
    # 自检直接用三角形顶点（不走光谱积分），验算面积/交集算法
    def calc(sample_xy, ref_xy):
        sp = [sample_xy[k] for k in "RGB"]
        rp = [ref_xy[k] for k in "RGB"]
        as_, ar = _poly_area(sp), _poly_area(rp)
        ip = _clip(sp, rp)
        ai = _poly_area(ip) if len(ip) >= 3 else 0.0
        return 100 * as_ / ar, 100 * min(ai / ar, 1.0)
    a1, c1 = calc(tri(1.0), BT2020_XY)
    # 内接半面积：以重心为中心缩放 sqrt(0.5)
    c = np.mean(np.array(list(BT2020_XY.values())), axis=0)
    half = {k: tuple(c + (np.array(v) - c) * math.sqrt(0.5)) for k, v in BT2020_XY.items()}
    a2, c2 = calc(half, BT2020_XY)
    # 同面积平移：向上平移一小段（仍在合理色度范围）
    shifted = tri(1.0, (0.0, 0.02))
    a3, c3 = calc(shifted, BT2020_XY)
    details = [
        {"case": "same_triangle", "expect": [100, 100], "got": [round(a1, 2), round(c1, 2)],
         "pass": abs(a1 - 100) < 0.01 and abs(c1 - 100) < 0.01},
        {"case": "inscribed_half_area", "expect": [50, 50], "got": [round(a2, 2), round(c2, 2)],
         "pass": abs(a2 - 50) < 0.1 and abs(c2 - 50) < 0.1},
        {"case": "translated_same_area", "expect": [100, "<100"], "got": [round(a3, 2), round(c3, 2)],
         "pass": abs(a3 - 100) < 0.01 and c3 < 100},
    ]
    return {"ok": all(x["pass"] for x in details), "details": details,
            "source_type": "gamut_evaluation"}
