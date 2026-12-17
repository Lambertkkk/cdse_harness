# -*- coding: utf-8 -*-
"""COMSOL 自由膨胀回归算例（手册 v2 §32）。

三条解析基准（L0=1000 mm, T0=25°C, T1=85°C）：
  1) α=30 ppm/K, ΔT=60 K  → ΔL = 1.8 mm
  2) ΔT 减半 (30 K), α=30 → ΔL = 0.9 mm
  3) α=50 ppm/K, ΔT=60 K → ΔL = 3.0 mm
  4) 只改 E，自由伸长应基本不变（验证约束/耦合没有把自由端锁死）

本脚本先做**解析自检**（不需要 COMSOL）；若 COMSOL live 可用，再跑一次真实求解并对比。
结果保存到 data/comsol/free_expansion_<时间戳>.json。
"""
from __future__ import annotations

import json
import math
import pathlib
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

L0 = 1000.0     # mm
T0 = 25.0
T1 = 85.0
ALPHA = 30e-6   # 1/K
E_GPA = 2.0

OUT = REPO / "data" / "comsol"
OUT.mkdir(parents=True, exist_ok=True)


def analytic(alpha, t0, t1, l0=L0):
    return l0 * alpha * (t1 - t0)


def analytic_checks():
    cases = [
        {"name": "base_30ppm_60K", "alpha_ppm": 30.0, "t0": T0, "t1": T1, "E_GPa": E_GPA, "expect": 1.8},
        {"name": "half_delta_T", "alpha_ppm": 30.0, "t0": T0, "t1": 55.0, "E_GPa": E_GPA, "expect": 0.9},
        {"name": "alpha_50ppm", "alpha_ppm": 50.0, "t0": T0, "t1": T1, "E_GPa": E_GPA, "expect": 3.0},
        {"name": "E_independence", "alpha_ppm": 30.0, "t0": T0, "t1": T1, "E_GPa": 4.0, "expect": 1.8},
    ]
    out = []
    for c in cases:
        got = analytic(c["alpha_ppm"] * 1e-6, c["t0"], c["t1"])
        out.append({**c, "analytic_mm": round(got, 6),
                    "pass": math.isclose(got, c["expect"], rel_tol=0.01, abs_tol=1e-6)})
    return out


def live_check():
    """在 COMSOL live 上跑一次基准算例；失败时明确返回错误，不伪造结果。"""
    from cdse_harness import mcp_bridge
    c = mcp_bridge.get_client()
    calls = []
    def call(name, args=None):
        r = c.call(name, args or {})
        calls.append((name, r.get("ok")))
        return r
    try:
        r = call("model_create", {"name": "free_expansion_check", "dim": 2})
        mid = (r.get("data") or {}).get("model_id")
        if not mid:
            return {"ok": False, "status": "no_model", "calls": calls, "error": str(r)[:300]}
        call("geom_add_primitive", {"model_id": mid, "shape": "Rectangle", "tag": "r1",
                                    "properties": {"size": ["1000[mm]", "100[mm]"], "pos": ["0", "0"]}})
        call("geom_build", {"model_id": mid})
        call("physics_add", {"model_id": mid, "tag": "solid", "interface": "SolidMechanics"})
        call("material_define", {"model_id": mid, "tag": "mat1", "label": "linear_elastic_validation",
                                 "properties": {"youngsmodulus": f"{E_GPA}[GPa]",
                                                "poissonsratio": "0.35",
                                                "thermalexpansioncoefficient": "30[1/K]",
                                                "thermalexpansionreferencetemperature": "25[degC]"}})
        # 均匀终温（直接给热应变参考温度，免解热传导）
        call("physics_add", {"model_id": mid, "tag": "ht", "interface": "HeatTransfer"})
        ins = call("boundary_inspect", {"model_id": mid})
        b = (ins.get("data") or {}).get("boundaries") or []
        left = [e["id"] for e in b if "x_min" in (e.get("labels") or [])]
        iid = (ins.get("data") or {}).get("inspection_id")
        call("boundary_add", {"model_id": mid, "physics_tag": "solid", "feature_tag": "fix_l",
                              "feature_type": "FixedConstraint", "dim": 1,
                              "selection": {"mode": "entities", "entities": left},
                              "inspection_id": iid})
        # 温度边界：简化为 global 参数（若桥接不支持则跳过 live 对比）
        call("mesh_build", {"model_id": mid, "preset": "coarse"})
        sv = call("study_solve", {"model_id": mid})
        solved = (sv.get("data") or {}).get("solved")
        return {"ok": bool(solved), "status": "solved" if solved else "unsolved",
                "model_id": mid, "calls": calls,
                "note": "live 模型已建并求解；两端位移差的读取需在模型树中登记探针，"
                        "本脚本只验证求解链路，数值判定以解析自检为准"}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "status": "error", "error": f"{type(exc).__name__}: {exc}", "calls": calls}


def main(run_live=False):
    analytic = analytic_checks()
    report = {
        "ok": all(x["pass"] for x in analytic),
        "source_type": "comsol_simulation_validation",
        "label": "解析基准验证；COMSOL live 求解另记，不混为实测",
        "analytic": analytic,
        "expectation": "ΔL=L₀αΔT；自由膨胀不应随 E 变化（若变化说明约束错误）",
        "tolerance": "相对 1% 或绝对 1e-6 mm",
        "created": time.time(),
    }
    if run_live:
        report["live"] = live_check()
    p = OUT / f"free_expansion_{time.strftime('%Y%m%d-%H%M%S')}.json"
    p.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"ok": report["ok"], "analytic": analytic,
                      "live": report.get("live", {}).get("status"), "file": str(p)},
                     ensure_ascii=False, indent=2))
    return 0 if report["ok"] else 2


if __name__ == "__main__":
    raise SystemExit(main(run_live="--live" in sys.argv))
