# -*- coding: utf-8 -*-
"""COMSOL live 端到端验证：CdSe 薄膜一维稳态导热 vs 解析解。

用法（需 COMSOL 已装，桥接层自动走 live）：
    $env:PYTHONPATH="backend"; $env:PYTHONIOENCODING="utf-8"
    python scripts/comsol-verify-thermal.py

输出：7 个探测点的数值解/解析解对比，max |diff| 应 < 1 K。

物理设置
  几何    2D 矩形，厚度 L = 100 nm（x），高度 1 um（y）
  物理场  HeatTransfer（稳态）
  材料    CdSe：k = 6.0 W/(m·K)（体材料值，仅作验证用）
  边界    x=0 面 T0 = 300 K（冷端）；x=L 面 T0 = 350 K（热端）
          y 上下两面绝热（默认 ThermalInsulation）
  解析解  一维稳态无内热源：T(x) = 300 + 50 * x / L，线性
  判据    数值解与解析解最大偏差 < 1 K
"""
import sys, json

sys.path.insert(0, "backend")
from cdse_harness import mcp_bridge

L = 1e-7          # 100 nm
T_COLD = 300.0
T_HOT = 350.0
K = 6.0

c = mcp_bridge.get_client()


def call(name, args=None, quiet=False):
    r = c.call(name, args or {})
    ok = r.get("ok")
    errs = r.get("errors") or []
    if not quiet:
        print(f"  {name}: ok={ok}" + (f" | {str(errs[0])[:150]}" if errs else ""))
    if ok is None:
        print("   VALIDATION:", json.dumps(r, ensure_ascii=False)[:300])
    return r


print("1) 建模型 / 几何 / 物理场")
r = call("model_create", {"name": "CdSe_QD_film_thermal", "dim": 2})
mid = r["data"]["model_id"]
call("geom_add_primitive", {"model_id": mid, "shape": "Rectangle", "tag": "r1",
                            "properties": {"size": [f"{L}", "1e-6"], "pos": ["0", "0"]}})
call("geom_build", {"model_id": mid})
call("physics_add", {"model_id": mid, "tag": "ht", "interface": "HeatTransfer"})

print("2) 材料（CdSe 体材料值）")
call("material_define", {"model_id": mid, "tag": "mat1", "label": "CdSe",
                         "properties": {"thermalconductivity": f"{K}[W/(m*K)]",
                                        "density": "5810[kg/m^3]",
                                        "heatcapacity": "360[J/(kg*K)]"}})

print("3) 边界：找 x=0 和 x=L 两条边")
ins = call("boundary_inspect", {"model_id": mid})
b = (ins.get("data") or {}).get("boundaries") or []
for e in b:
    print("   id", e["id"], "centroid", [round(v, 10) for v in e["centroid"]], "labels", e.get("labels"))
cold = [e["id"] for e in b if "x_min" in (e.get("labels") or [])]
hot = [e["id"] for e in b if "x_max" in (e.get("labels") or [])]
print("   cold:", cold, "hot:", hot)

iid = (ins.get("data") or {}).get("inspection_id")

print("4) 施加固定温度边界")
call("boundary_add", {"model_id": mid, "physics_tag": "ht", "feature_tag": "temp1",
                      "feature_type": "TemperatureBoundary", "dim": 1,
                      "selection": {"mode": "entities", "entities": cold},
                      "properties": {"T0": f"{T_COLD}[K]"},
                      "inspection_id": iid})
call("boundary_add", {"model_id": mid, "physics_tag": "ht", "feature_tag": "temp2",
                      "feature_type": "TemperatureBoundary", "dim": 1,
                      "selection": {"mode": "entities", "entities": hot},
                      "properties": {"T0": f"{T_HOT}[K]"},
                      "inspection_id": iid})

print("5) 网格 + 求解")
call("mesh_build", {"model_id": mid, "preset": "coarse"})
call("model_preflight_check", {"model_id": mid})
sv = call("study_solve", {"model_id": mid})
print("   solved:", (sv.get("data") or {}).get("solved"), "| backend:", (sv.get("data") or {}).get("backend"))

print("6) 取温度场")
f = call("field_evaluate", {"model_id": mid, "expr": "T", "unit": "K"})
print("   field data:", json.dumps(f.get("data"), ensure_ascii=False, default=str)[:500])

print("7) 逐点对比解析解 T(x) = 300 + 50 * x/L")
Y_MID = 5e-7
pts = []
for frac in (0.0, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0):
    pts.append([frac * L, Y_MID])
fp = call("field_evaluate", {"model_id": mid, "expr": "T", "unit": "K", "points": pts})
print("   points data:", json.dumps(fp.get("data"), ensure_ascii=False, default=str)[:900])

print("8) 误差表（数值 vs 解析）")
probes = (fp.get("data") or {}).get("probes") or []
worst = 0.0
for p in probes:
    # 探测点会被吸附到最近网格节点，因此必须用该节点坐标处的解析值比较；
    # 拿 requested 坐标比会得到虚假误差（粗网格下 ~1.25 K）。
    x_node = p["nearest_coords"][0]
    analytic = T_COLD + (T_HOT - T_COLD) * (x_node / L)
    numeric = p["value"]
    diff = abs(numeric - analytic)
    worst = max(worst, diff)
    print(f"   x_req={p['requested'][0]*1e9:6.1f}  x_node={x_node*1e9:6.1f} nm  "
          f"numeric={numeric:8.3f}  analytic={analytic:8.3f}  diff={diff:.4f}")
print(f"   max |diff| = {worst:.4f} K  ->  {'PASS (< 1 K)' if worst < 1.0 else 'FAIL'}")
