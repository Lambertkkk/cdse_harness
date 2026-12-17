# -*- coding: utf-8 -*-
"""配体/配合物的 3D 结构与表面结合几何（第三方工具：RDKit 3D）。

能力边界（必须诚实标注，UI 与返回值都要体现）：

- 有机配体本体（OA/OAm/TOP/TOPO/DDT/膦酸…）：RDKit ETKDG 生成 3D 构象，
  MMFF94 力场优化（**可用**，因为这些分子只有 C/H/O/N/P/S）。
- Cd 配位：RDKit 的 MMFF94 / UFF **都没有 Cd 参数**，无法对含 Cd 的体系做力场优化。
  所以这里给出的是**几何构造**（由配体头基原子指向 Cd 的接触距离/角度），
  不是优化后的能量极小结构，也没有结合能。字段 `method` 会写明是 geometry_construction。

不做的事：不报结合能、不报吸附能、不声称是 DFT 结果。
"""
from __future__ import annotations

import math
from functools import lru_cache

# 常用接触距离（Å）：头基配位原子到 Cd 中心的典型值，取自常见配位化合物晶体学范围的
# 中位数附近，仅用于把配体摆在表面上的几何参考，不是计算结果。
CONTACT_DISTANCE = {
    "carboxylate": 2.35,      # Cd-O(carboxylate)
    "phosphonic_acid": 2.30,  # Cd-O(P)
    "amine": 2.45,            # Cd-N
    "phosphine": 2.55,        # Cd-P
    "phosphine_oxide": 2.30,  # Cd-O(P=O)
    "thiol": 2.50,            # Cd-S
    "halide": 2.75,           # Cd-X(离子)
    "zwitterionic": 2.35,
}

HEADGROUP_ATOM = {
    "carboxylate": "O",
    "phosphonic_acid": "O",
    "amine": "N",
    "phosphine": "P",
    "phosphine_oxide": "O",
    "thiol": "S",
}

# 用 SMARTS 从纯 SMILES 推断头基（词表未命中时用）
HEADGROUP_SMARTS = [
    ("phosphonic_acid", "[PX4](=O)([OX2H1,OX1-])[OX2H1,OX1-]"),
    ("phosphine_oxide", "[PX4](=O)([#6])[#6][#6]"),
    ("carboxylate", "[CX3](=O)[OX2H1,OX1-]"),
    ("thiol", "[SX2H]"),
    ("amine", "[NX3;H2,H1;!$(N-C=O);!$(N-S)]"),
    ("phosphine", "[PX3]([#6])[#6][#6]"),
    ("zwitterionic", "[NX3+,N+]"),
]

# 头基 → X/L/Z 结合方式（胶体纳米晶的常用文献分类，不是结合能排序）
BINDING_CLASS_BY_HEADGROUP = {
    "carboxylate": "X-type", "phosphonic_acid": "X-type", "thiol": "X-type",
    "phosphine_oxide": "L-type", "phosphine": "L-type", "amine": "L-type",
    "zwitterionic": "Z-type-related", "halide": "X-type(inorganic)",
}


def binding_class_of(headgroup):
    return BINDING_CLASS_BY_HEADGROUP.get(headgroup or "", "unknown")


# 范德华半径（Å）—— 用于截面投影与空间占用判断的几何量，不是计算出的相互作用参数
VDW_RADIUS = {
    "H": 1.20, "C": 1.70, "N": 1.55, "O": 1.52, "P": 1.80,
    "S": 1.80, "F": 1.47, "Cl": 1.75, "Br": 1.85, "I": 1.98,
}

BOND_LENGTH_REF = {
    "Cd-O": 2.30, "Cd-N": 2.45, "Cd-P": 2.55, "Cd-S": 2.50,
}


def _rdkit():
    from rdkit import Chem
    from rdkit.Chem import AllChem, rdMolDescriptors
    return Chem, AllChem, rdMolDescriptors


def build_ligand_3d(smiles, seed=0xC0FFEE, max_iters=400):
    """配体本体 3D：ETKDG 嵌入 + MMFF94 优化。返回原子坐标与键表。

    只对有机配体有效（不含金属）。失败时返回 ok=False 与原因，不编造结构。
    """
    # 构象生成耗时约 1 s，对比多个配体时反复调用很慢；按 (smiles, seed, iters) 缓存。
    return _build_ligand_3d_cached(smiles, seed, max_iters)


@lru_cache(maxsize=64)
def _build_ligand_3d_cached(smiles, seed, max_iters):
    if not smiles:
        return {"ok": False, "error": "缺少 SMILES"}
    Chem, AllChem, rdMolDescriptors = _rdkit()
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return {"ok": False, "error": f"SMILES 无法解析: {smiles}"}
    if any(a.GetSymbol() not in ("H", "C", "N", "O", "P", "S", "F", "Cl", "Br", "I")
           for a in mol.GetAtoms()):
        return {"ok": False,
                "error": "含金属或非常规元素，RDKit 力场无参数，不做 3D 优化",
                "hint": "金属体系请用 DFT/半经验方法（如 xTB、PySCF、VASP）"}
    molh = Chem.AddHs(mol)
    ps = AllChem.ETKDGv3()
    ps.randomSeed = int(seed)
    ps.useSmallRingTorsions = True
    cid = AllChem.EmbedMolecule(molh, ps)
    if cid != 0:
        ps.useRandomCoords = True
        cid = AllChem.EmbedMolecule(molh, ps)
        if cid != 0:
            return {"ok": False, "error": "ETKDG 无法为该分子生成 3D 构象"}

    method = "ETKDGv3"
    energy = None
    props = AllChem.MMFFGetMoleculeProperties(molh)
    if props is not None:
        ff = AllChem.MMFFGetMoleculeForceField(molh, props)
        if ff is not None:
            ff.Minimize(maxIts=int(max_iters))
            energy = round(float(ff.CalcEnergy()), 3)
            method = "ETKDGv3 + MMFF94"
    elif AllChem.UFFHasAllMoleculeParams(molh):
        ff = AllChem.UFFGetMoleculeForceField(molh)
        ff.Minimize(maxIts=int(max_iters))
        energy = round(float(ff.CalcEnergy()), 3)
        method = "ETKDGv3 + UFF"

    conf = molh.GetConformer()
    atoms = []
    for i, a in enumerate(molh.GetAtoms()):
        p = conf.GetAtomPosition(i)
        atoms.append({"i": i, "el": a.GetSymbol(), "x": round(p.x, 3),
                      "y": round(p.y, 3), "z": round(p.z, 3),
                      "heavy": a.GetAtomicNum() > 1})
    bonds = [{"a": b.GetBeginAtomIdx(), "b": b.GetEndAtomIdx(),
              "order": int(b.GetBondTypeAsDouble())} for b in molh.GetBonds()]
    heavy = [a for a in atoms if a["heavy"]]
    return {"ok": True, "smiles": smiles, "formula": rdMolDescriptors.CalcMolFormula(molh),
            "n_atoms": len(atoms), "n_heavy": len(heavy), "atoms": atoms, "bonds": bonds,
            "method": method, "forcefield_energy_kcal": energy,
            "note": "有机配体本体的力场优化结构；力场能量不是自由能，不可用于比较不同分子稳定性"}


def infer_headgroup(smiles):
    """从 SMILES 推断头基类型；无法识别返回 None。"""
    try:
        from rdkit import Chem
    except Exception:
        return None
    mol = Chem.MolFromSmiles(smiles or "")
    if mol is None:
        return None
    for name, smarts in HEADGROUP_SMARTS:
        pat = Chem.MolFromSmarts(smarts)
        if pat is not None and mol.HasSubstructMatch(pat):
            return name
    return None


def _heavy_coords(atoms):
    """重原子坐标与元素；无 numpy 时返回 None。"""
    try:
        import numpy as np
    except Exception:
        return None
    heavy = [a for a in atoms if a.get("heavy")]
    if len(heavy) < 3:
        return None
    xyz = np.array([[a["x"], a["y"], a["z"]] for a in heavy], dtype=float)
    return xyz, [a["el"] for a in heavy], heavy


def vdw_cross_section(smiles, headgroup=None, grid_step=0.25):
    """配体沿「头基→重心」方向的 vdW 截面投影面积（几何量，非实测）。

    用途：比较配体头部占用面积，进而估算表面几何覆盖率。
    做法：取重原子的 vdW 球，投影到垂直于分子轴的平面，栅格化数格子。
    """
    base = build_ligand_3d(smiles)
    if not base.get("ok"):
        return base
    try:
        import numpy as np
    except Exception:
        return {"ok": False, "error": "需要 numpy 计算截面投影"}
    heavy = [a for a in base["atoms"] if a.get("heavy")]
    if len(heavy) < 3:
        return {"ok": False, "error": "重原子太少，无法计算截面"}
    # 分子长轴：取重原子坐标的第一主成分方向。
    # 不用「头基→重心」：羧基 O 偏离链轴会让截面斜切，OA 面积从 41 虚增到 51 Å²，
    # 不能代表配体直立时的占位。
    hg = headgroup or infer_headgroup(smiles) or ""
    mol = None
    from rdkit import Chem
    mol = Chem.MolFromSmiles(smiles)
    hg_idx = _find_headgroup_atom(mol, hg) if (mol is not None and hg) else None
    xyz = np.array([[a["x"], a["y"], a["z"]] for a in heavy], dtype=float)
    centred = xyz - xyz.mean(axis=0)
    _, eigvec = np.linalg.eigh(centred.T @ centred)
    axis = eigvec[:, -1]
    axis = axis / (float(np.linalg.norm(axis)) or 1.0)
    ref = np.array([1.0, 0.0, 0.0]) if abs(axis[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
    e1 = np.cross(axis, ref)
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(axis, e1)
    pts = np.column_stack([xyz @ e1, xyz @ e2])
    rad = np.array([VDW_RADIUS.get(el, 1.7) for el in [a["el"] for a in heavy]], dtype=float)
    pad = float(rad.max()) + grid_step
    x0 = float(pts[:, 0].min()) - pad
    x1 = float(pts[:, 0].max()) + pad
    y0 = float(pts[:, 1].min()) - pad
    y1 = float(pts[:, 1].max()) + pad
    nx = int(math.ceil((x1 - x0) / grid_step)) + 1
    ny = int(math.ceil((y1 - y0) / grid_step)) + 1
    if nx * ny > 2_000_000:
        return {"ok": False, "error": "截面栅格过大，请增大 grid_step"}
    xs = x0 + np.arange(nx) * grid_step
    ys = y0 + np.arange(ny) * grid_step
    gx, gy = np.meshgrid(xs, ys)
    mask = np.zeros((ny, nx), dtype=bool)
    for (px, py), r in zip(pts.tolist(), rad.tolist()):
        mask |= ((gx - px) ** 2 + (gy - py) ** 2) <= r * r
    area = float(mask.sum()) * grid_step * grid_step
    occ_y, occ_x = np.where(mask)
    extent_major = float((occ_x.max() - occ_x.min()) * grid_step) if occ_x.size else 0.0
    extent_minor = float((occ_y.max() - occ_y.min()) * grid_step) if occ_y.size else 0.0
    reach = 0.0
    if hg_idx is not None:
        head = next((a for a in base["atoms"] if a["i"] == hg_idx), heavy[0])
        hv = np.array([head["x"], head["y"], head["z"]], dtype=float)
        reach = float(np.max(np.linalg.norm(xyz - hv, axis=1)))
    return {
        "ok": True, "method": "vdw_cross_section", "smiles": smiles,
        "headgroup": hg or None, "n_heavy": len(heavy),
        "area_A2": round(area, 1), "grid_step_A": grid_step,
        "extent_major_A": round(extent_major, 1), "extent_minor_A": round(extent_minor, 1),
        "axis": "pca_major",
        "reach_A": round(reach, 1),
        "warning": "截面面积为 vdW 球投影后的栅格化几何量，不是 BET 或吸附实测；"
                   "真实占位会随构象、倾斜与配体间堆积方式变化。",
        "source_type": "vdw_cross_section",
    }


def _min_gap_numpy(atoms):
    """不同配体之间的最近原子距离；numpy 分组向量化（O(n²) 但每块小）。"""
    try:
        import numpy as np
    except Exception:
        return None
    groups = {}
    for a in atoms:
        groups.setdefault(a.get("ligand"), []).append((a["x"], a["y"], a["z"]))
    keys = sorted(groups)
    if len(keys) < 2:
        return None
    arr = {k: np.array(groups[k], dtype=float) for k in keys}
    best = None
    for i, ki in enumerate(keys):
        ai = arr[ki]
        for kj in keys[i + 1:]:
            aj = arr[kj]
            d = np.linalg.norm(ai[:, None, :] - aj[None, :, :], axis=2)
            m = float(d.min())
            if best is None or m < best:
                best = m
    return best


def _find_headgroup_atom(mol, headgroup):
    """在分子里找配位原子（羧基 O / 胺 N / 膦 P / 硫醇 S）。"""
    Chem, _, _ = _rdkit()
    want = HEADGROUP_ATOM.get(headgroup)
    if not want:
        return None
    # 优先选「与最少重原子相连」的那个杂原子，通常是暴露在外的配位端
    best, best_deg = None, 99
    for a in mol.GetAtoms():
        if a.GetSymbol() != want:
            continue
        deg = sum(1 for n in a.GetNeighbors() if n.GetAtomicNum() > 1)
        if deg < best_deg:
            best, best_deg = a.GetIdx(), deg
    return best


def _unit(v):
    n = math.sqrt(sum(c * c for c in v)) or 1.0
    return tuple(c / n for c in v)


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def ligand_surface_geometry(smiles, headgroup, n_ligands=4, tilt_deg=35.0, radius=25.0,
                            shell_thickness=0.0, shell_material=None):
    """把配体按给定倾角摆到球面（量子点表面）上，返回几何构造。

    刚体摆放：每个配体保持 MMFF 优化后的内部构象，头基落在球面接触点，
    主轴（头基→分子质心）与表面法线成 tilt_deg。

    核壳：`radius` 是**核**半径，`shell_thickness` > 0 时在其外包一层壳层，
    配体接到壳层外表面（壳半径 = radius + shell_thickness）。壳层只是几何球面，
    不含晶格、界面应力或能带对齐判断。

    这不是能量优化结果：Cd 不在 MMFF/UFF 参数里，这里只做几何摆放，
    用于可视化「配体如何包覆表面」以及粗略空间位阻判断，无结合能。
    """
    base = build_ligand_3d(smiles)
    if not base.get("ok"):
        return base
    Chem, _, _ = _rdkit()
    mol = Chem.MolFromSmiles(smiles)
    hg_idx = _find_headgroup_atom(mol, headgroup)
    if hg_idx is None:
        return {"ok": False,
                "error": f"头基类型 {headgroup!r} 无法定位配位原子",
                "hint": "支持的头基：" + ", ".join(sorted(HEADGROUP_ATOM))}

    atoms = base["atoms"]
    heavy = [a for a in atoms if a["heavy"]]
    head = next((a for a in atoms if a["i"] == hg_idx), heavy[0])
    cx = sum(a["x"] for a in heavy) / len(heavy)
    cy = sum(a["y"] for a in heavy) / len(heavy)
    cz = sum(a["z"] for a in heavy) / len(heavy)
    axis = _unit((head["x"] - cx, head["y"] - cy, head["z"] - cz))   # 头基朝外

    # 构造以 axis 为 +Z 的正交基（把局部坐标旋到世界坐标）
    helper = (0.0, 0.0, 1.0) if abs(axis[2]) < 0.9 else (1.0, 0.0, 0.0)
    ex = _unit(_cross(helper, axis))
    ey = _unit(_cross(axis, ex))
    ez = axis

    # 配体接在壳层外表面上；没有壳层时等同于接在核表面
    shell_r = radius + max(0.0, float(shell_thickness))
    surface_r = shell_r
    t = math.radians(tilt_deg)
    out_atoms = []
    for k in range(n_ligands):
        # 黄金角螺旋分布：n 很小时也能让配体尽量均匀分开（比等分角更均匀）
        golden = math.pi * (3.0 - math.sqrt(5.0))
        z = 1.0 - 2.0 * (k + 0.5) / n_ligands          # cos(theta)，从 +1 到 -1
        z = max(-0.85, min(0.85, z * 0.85))
        r_xy = math.sqrt(max(0.0, 1.0 - z * z))
        phi = k * golden
        nrm = (r_xy * math.cos(phi), r_xy * math.sin(phi), z)
        # 切向（用于倾斜）
        tang = _unit(_cross((0.0, 0.0, 1.0), nrm)) if abs(nrm[2]) < 0.99 else (1.0, 0.0, 0.0)
        d = _unit(tuple(nrm[i] * math.cos(t) + tang[i] * math.sin(t) for i in range(3)))
        contact = tuple(c * surface_r for c in nrm)
        # 世界坐标下的配体基：ez 对齐到 d
        ez_w = d
        helper2 = (0.0, 0.0, 1.0) if abs(ez_w[2]) < 0.9 else (1.0, 0.0, 0.0)
        ex_w = _unit(_cross(helper2, ez_w))
        ey_w = _unit(_cross(ez_w, ex_w))
        for a in atoms:
            # 局部坐标（相对头基，且转到 (ex,ey,ez) 基）
            rel = (a["x"] - head["x"], a["y"] - head["y"], a["z"] - head["z"])
            lx, ly, lz = _dot(rel, ex), _dot(rel, ey), _dot(rel, ez)
            # 局部 z 轴指向「离开表面」的方向，所以取负号让配体朝外伸展
            wx = contact[0] - lx * ex_w[0] - ly * ey_w[0] - lz * ez_w[0]
            wy = contact[1] - lx * ex_w[1] - ly * ey_w[1] - lz * ez_w[1]
            wz = contact[2] - lx * ex_w[2] - ly * ey_w[2] - lz * ez_w[2]
            out_atoms.append({"el": a["el"], "ligand": k,
                              "x": round(wx, 3), "y": round(wy, 3), "z": round(wz, 3)})

    # 空间位阻粗检：相邻配体之间的最近原子距离
    gap = _min_gap_numpy(out_atoms)
    min_gap = round(gap, 2) if gap is not None else None
    crowded = bool(min_gap is not None and min_gap < 2.0)

    # 几何覆盖率：n 个配体的 vdW 截面之和 / 球面面积（投影近似）。
    # 这是几何投影，不是真实表面覆盖度或配位覆盖。
    coverage = None
    try:
        cs = vdw_cross_section(smiles, headgroup=headgroup)
        if cs.get("ok") and surface_r > 0:
            coverage = round(min(1.0, n_ligands * cs["area_A2"] / (4.0 * math.pi * surface_r ** 2)), 3)
    except Exception:  # noqa: BLE001
        coverage = None

    return {"ok": True, "method": "geometry_construction",
            "smiles": smiles, "headgroup": headgroup,
            "contact_distance_A": CONTACT_DISTANCE.get(headgroup, 2.4),
            "core_radius_A": radius, "shell_thickness_A": float(shell_thickness),
            "shell_material": shell_material or None,
            "n_ligands": n_ligands, "tilt_deg": tilt_deg,
            "core": {"radius_A": radius, "center": [0.0, 0.0, 0.0]},
            "shell": {"inner_A": radius, "outer_A": shell_r,
                      "material": shell_material or None},
            "coverage_fraction": coverage,
            "atoms": out_atoms,
            "min_interligand_gap_A": min_gap,
            "crowded": crowded,
            "warning": f"核心半径 {radius} Å（默认按 5 nm 直径量子点）；"
                       + (f"壳层 {shell_material or '?'} 厚 {float(shell_thickness):.1f} Å（几何球面，非晶格结构）；"
                          if shell_thickness else "")
                       + "Cd 无 MMFF/UFF 参数，本结构为几何摆放示意（非能量优化、无结合能）；"
                       + ("相邻配体最近距离 < 2.0 Å，存在明显重叠，说明该密度/倾角下位阻过大。" if crowded else "")
                       + "定量结论请用 DFT 或 xTB。"}


def suggest_packing(smiles, headgroup, radius=25.0, min_gap=2.0):
    """在几何摆放的约束下，找一组不重叠的 (n_ligands, tilt_deg) 参数。

    只在几何层面判断「配体之间是否重叠」，不代表热力学稳定构型。
    用途：给可视化一个物理上说得过去的默认参数，而不是让用户看到一堆穿模的分子。
    """
    trials = []
    for tilt in (35, 55, 75, 90):
        for n in (2, 3, 4, 5, 6, 8, 10):
            g = ligand_surface_geometry(smiles, headgroup, n_ligands=n, tilt_deg=tilt, radius=radius)
            if not g.get("ok"):
                return g
            gap = g.get("min_interligand_gap_A")
            trials.append({"n_ligands": n, "tilt_deg": tilt, "min_gap_A": gap,
                           "crowded": bool(g.get("crowded"))})
    ok = [t for t in trials if t["min_gap_A"] is not None and t["min_gap_A"] >= min_gap]
    # 取「不重叠前提下配体数最多」的那组；都重叠就取间隙最大的
    if ok:
        best = max(ok, key=lambda t: (t["n_ligands"], t["min_gap_A"]))
        note = "以下参数在几何上不重叠（仍非能量最优）"
    else:
        best = max(trials, key=lambda t: t["min_gap_A"] or 0)
        note = ("所有测试密度下配体都有重叠：该配体较长，2.6 Å 半径的核上无法容纳多条。"
                "真实体系中配体会倾斜/伸展并相互错开，需分子动力学或 DFT 才能给出可信构型。")
    return {"ok": True, "smiles": smiles, "headgroup": headgroup,
            "best": best, "trials": trials, "note": note,
            "method": "geometry_scan",
            "warning": "仅为几何不重叠判断，不含能量；不能当作配位数或覆盖度结论"}


def coordination_estimate(smiles, headgroup, n_ligands=4):
    """粗估配位几何：接触距离、估计的配位数占用、空间位阻指标。

    全部标注为几何估算，不含能量。

    投影面积用 vdW 截面（vdw_cross_section），不再用 π(reach·0.55)²——
    后者把分子长度当半径，会高估一个数量级（OA: 213 vs 实际的 ~50 Å²）。
    """
    base = build_ligand_3d(smiles)
    if not base.get("ok"):
        return base
    Chem, _, rdMolDescriptors = _rdkit()
    mol = Chem.MolFromSmiles(smiles)
    hg_idx = _find_headgroup_atom(mol, headgroup)
    heavy = [a for a in base["atoms"] if a["heavy"]]
    # 配体截面直径：头基到最远重原子的距离 ×2（粗估位阻）
    head = next((a for a in base["atoms"] if a["i"] == hg_idx), heavy[0])
    reach = max(math.dist((head["x"], head["y"], head["z"]), (a["x"], a["y"], a["z"])) for a in heavy)
    cs = vdw_cross_section(smiles, headgroup=headgroup)
    area = cs.get("area_A2") if cs.get("ok") else None
    if not area:
        # 退化路径：无 numpy/RDKit 时仍给一个明确标为粗估的近似
        area = round(math.pi * (reach * 0.55) ** 2, 1)
        area_note = "截面面积退化为 π·(0.55·reach)² 粗估（未装 numpy，无法做 vdW 投影）"
    else:
        area_note = "截面面积为 vdW 投影栅格化（几何量，非实测）"
    n_max = int(4 * math.pi * (25.0 ** 2) / max(1e-6, area))
    return {"ok": True, "smiles": smiles, "headgroup": headgroup,
            "contact_distance_A": CONTACT_DISTANCE.get(headgroup),
            "ligand_reach_A": round(reach, 2),
            "estimated_footprint_A2": round(float(area), 1),
            "footprint_method": cs.get("method") if cs.get("ok") else "swept_circle_estimate",
            "max_ligands_on_5nm_dot": n_max,
            "cross_section": cs if cs.get("ok") else None,
            "method": "geometry_estimate",
            "area_note": area_note,
            "warning": "配位数与覆盖度为几何估算（按配体投影面积），未考虑配体间相互作用与溶剂；"
                       "不是热力学稳定配位数"}


def ligand_packing_compare(smiles_list, matrix="COC", radius=25.0, shell_thickness=0.0,
                           shell_material=None, n_ligands=8, tilt_deg=35.0):
    """多个配体的钝化几何对比（**不含钝化效果预测**）。

    每个配体给：vdW 截面、头基、结合类型、接触距离参考、给定密度下的
    配体间最小间隙、几何覆盖率、COC 相容性初筛分。

    明确不输出：总分 / 结合能 / 钝化效果。这些只能由实验或 DFT 得到。
    """
    from .discovery import name_for_smiles
    rows = []
    for smi in smiles_list or []:
        item = {"smiles": smi, "name": name_for_smiles(smi)}
        try:
            cs = vdw_cross_section(smi, headgroup=None)
            if cs.get("ok"):
                item["area_A2"] = cs["area_A2"]
                item["reach_A"] = cs["reach_A"]
                item["headgroup"] = cs.get("headgroup") or infer_headgroup(smi) or "unknown"
            else:
                item["error"] = cs.get("error", "截面计算失败")

            desc = None
            try:
                from .descriptors import describe_ligand
                desc = describe_ligand(smiles=smi)
            except Exception:  # noqa: BLE001
                desc = None
            # describe_ligand 对词表未命中的 SMILES 会返回 "unknown"（非空字符串，
            # 在 or 链里是真值），不能让它盖掉 SMARTS 推断出的头基。
            desc_hg = (desc or {}).get("headgroup")
            if not desc_hg or desc_hg == "unknown":
                desc_hg = ""
            hg = desc_hg or item.get("headgroup")
            item["headgroup"] = hg
            item["binding_class"] = binding_class_of(hg)
            item["contact_distance_A"] = CONTACT_DISTANCE.get(hg or "")
            try:
                from .coc_compat import score_compatibility
                # describe_ligand 对纯 SMILES 会把 headgroup 记成 unknown，
                # 头基项就一律按中性计分（OA/DDT/TOPO 同分）。用推断出的头基
                # 覆盖后，相容性分数才反映真实的头基差异。
                if desc is not None and (not desc.get("headgroup") or desc.get("headgroup") == "unknown"):
                    desc["headgroup"] = hg or "unknown"
                compat = score_compatibility(desc, matrix=matrix) if desc else {}
                item["matrix_score"] = compat.get("score")
                item["matrix_grade"] = compat.get("grade")
            except Exception:  # noqa: BLE001
                item["matrix_score"] = None

            g = ligand_surface_geometry(smi, hg or "carboxylate", n_ligands=n_ligands,
                                        tilt_deg=tilt_deg, radius=radius,
                                        shell_thickness=shell_thickness,
                                        shell_material=shell_material)
            if g.get("ok"):
                item["min_interligand_gap_A"] = g.get("min_interligand_gap_A")
                item["crowded"] = g.get("crowded")
                item["coverage_fraction"] = g.get("coverage_fraction")
            else:
                item["geometry_error"] = g.get("error")
        except Exception as exc:  # noqa: BLE001
            item["error"] = f"{type(exc).__name__}: {exc}"
        rows.append(item)

    # 排序只按「几何覆盖率」从高到低，明确说明不是钝化效果排名
    rows.sort(key=lambda r: (r.get("coverage_fraction") is None,
                             -(r.get("coverage_fraction") or 0),
                             r.get("area_A2") or 0))
    return {
        "ok": True, "method": "geometry_comparison",
        "matrix": matrix, "radius_A": radius,
        "shell": {"thickness_A": shell_thickness, "material": shell_material},
        "n_ligands": n_ligands, "tilt_deg": tilt_deg,
        "n": len(rows), "rows": rows,
        "sorted_by": "coverage_fraction",
        "note": "按几何覆盖率降序；这是排查顺序，不是钝化效果预测。",
        "warning": "对比只含几何（vdW 截面/间距/覆盖率）与启发式基质相容性，"
                   "不含结合能、不含陷阱密度、不含 PLQY 保持率。"
                   "钝化效果只能由实验或 DFT 得到，不要用本表排名下结论。",
        "source_type": "geometry_comparison",
    }


def export_dft_ready(smiles, headgroup=None, include_metal_cluster=False,
                     cluster="CdSe", cluster_atoms=8, seed=0xC0FFEE):
    """导出可直接给 DFT/xTB 使用的结构。

    - include_metal_cluster=False：只导出配体本体（RDKit 构象）。
    - True：附带一个**几何拼装**的金属/硫族簇，用于粗糙的吸附模型起点
      （明确标注：不是优化后结构，也没有电子结构计算）。
    返回 xyz 文本与原子列表，不写文件（调用方决定落盘）。
    """
    base = build_ligand_3d(smiles, seed=seed)
    if not base.get("ok"):
        return base
    atoms = [{"el": a["el"], "x": a["x"], "y": a["y"], "z": a["z"]} for a in base["atoms"]]
    note = "配体本体构象（RDKit %s）" % base.get("method", "ETKDG")
    cluster_info = None
    if include_metal_cluster:
        # 简易岩盐型 Cub 八面体簇：4 个阳离子 + 4 个阴离子
        d = 1.4  # Å，典型 M–X 半数距离（几何参考，非计算值）
        pos = [(d, d, d), (d, -d, -d), (-d, d, -d), (-d, -d, d)]
        neg = [(-d, -d, -d), (-d, d, d), (d, -d, d), (d, d, -d)]
        cat, an = ("Cd", "Se") if cluster.upper().startswith("CD") else (
            ("Zn", "S") if cluster.upper().startswith("ZNS") or cluster.upper().startswith("Z") else ("Cd", "Se"))
        # 通用放置：把簇放到配体包围盒之外，逐一尝试若干方向，选使最小原子间距最大的方向。
        # 不依赖头基在哪（TOPO 的 P=O 在分子中部，旧方向法会插进分子里）。
        import numpy as _np
        import math as _math
        lig = _np.array([[a["x"], a["y"], a["z"]] for a in atoms], dtype=float)
        center = lig.mean(axis=0)
        het = [i for i, a in enumerate(atoms) if a["el"] in ("O", "N", "S", "P")]
        cand_dirs = []
        if het:
            v = lig[het].mean(axis=0) - center
            if _np.linalg.norm(v) > 1e-6:
                cand_dirs.append(v / _np.linalg.norm(v))
        for axis in range(3):
            for sign in (1.0, -1.0):
                u = _np.zeros(3); u[axis] = sign
                cand_dirs.append(u)
        best = None
        offsets = _np.array(pos + neg, dtype=float)
        for u in cand_dirs:
            proj = (lig - center) @ u           # 配体在该方向的投影范围
            place = center + u * (float(proj.max()) + 2.4)
            allc = place + offsets
            md = min(_math.dist(a, b) for a in lig for b in allc)
            if best is None or md > best[0]:
                best = (md, place, u)
        min_d, cluster_center, direction = best
        # 若远离仍不足 1.8 Å，继续外推
        k = 0
        while min_d < 1.8 and k < 20:
            cluster_center = cluster_center + direction * 0.5
            allc = cluster_center + offsets
            min_d = min(_math.dist(a, b) for a in lig for b in allc)
            k += 1
        c_atoms = [{"el": (cat if j < 4 else an),
                    "x": float(p[0]), "y": float(p[1]), "z": float(p[2])}
                   for j, p in enumerate(cluster_center + offsets)]
        chosen = c_atoms[:int(cluster_atoms)]
        atoms += chosen
        cluster_info = {"composition": f"{cat}4{an}4", "geometry": "cubane-like 8-atom cluster",
                        "note": "几何拼装的簇，未做 DFT 优化；金属/硫族距离取参考值",
                        "placement": "outside_ligand_bbox", "min_ligand_cluster_distance_A": round(float(min_d), 3),
                        "anchor": [round(float(v), 3) for v in (lig[het].mean(axis=0) if het else center)],
                        "cluster_center": [round(float(v), 3) for v in cluster_center]}
        note += " + 几何拼装金属簇（未优化，置于配体包围盒外避免重叠）"
    lines = [str(len(atoms)), " ".join([base.get("formula", "ligand"), note])]
    for a in atoms:
        lines.append(f"{a['el']:2s} {a['x']:10.4f} {a['y']:10.4f} {a['z']:10.4f}")
    xyz = "\n".join(lines) + "\n"
    import importlib.util
    engines = {n: bool(importlib.util.find_spec(n)) for n in ("xtb", "pyscf", "ase")}
    exes = {}
    import shutil as _shutil
    for e in ("xtb", "orca", "obabel"):
        exes[e] = _shutil.which(e) or ""
    return {
        "ok": True, "smiles": smiles, "xyz": xyz, "n_atoms": len(atoms),
        "formula": base.get("formula"), "cluster": cluster_info,
        "method": "geometry_export",
        "engines_detected": {"python": engines, "executables": exes},
        "run_hint": ("xTB 示例（未在本机验证是否有 xtb 可执行）：\n"
                     "  xtb ligand.xyz --gfn 2 --opt\n"
                     "吸附模型需自行补金属簇并在 DFT 中优化，本文件仅作起点。"),
        "warning": "导出的坐标是几何构造（配体为 MMFF94 优化构象，簇为几何拼装），"
                   "不是 DFT 优化结构，也没有任何电子结构/结合能数值。",
        "source_type": "geometry_export",
    }
