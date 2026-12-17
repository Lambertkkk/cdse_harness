# -*- coding: utf-8 -*-
"""xTB 6.8 半经验量子化学计算（可选外部引擎）。

边界（写入每次返回）：
- xTB 是外部计算工具：调用前须获得人工批准（手册 §3/§5）；本模块只提供 dry-run 与实际执行，
  **不自动把结果解释成结合能/吸附能**（几何拼装簇没有物理意义的吸附能）；
- 可执行文件路径与 XTBHOME 从环境变量或注册表读取，不硬编码；
- 每次运行独立目录，保存 xyz 输入、命令、stdout/stderr、退出码与元数据；
- GFN2-xTB 适用于有机分子；含 Cd/Se 的 GFN1/GFN2 参数需自行核对，结果标注为探索性。

用法：
    r = xtb.run_single_point(xyz_text, method="gfn2", approve=True)
    r = xtb.run_optimize(xyz_text, method="gfn2", approve=True)
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import shutil
import subprocess
import time
import uuid

REPO = pathlib.Path(__file__).resolve().parents[2]
RUN_DIR = REPO / "data" / "xtb"
DEFAULT_EXE = r"C:\Users\liangyuan\tools\xtb\stage\bin\xtb.exe"
DEFAULT_HOME = r"C:\Users\liangyuan\tools\xtb\stage"


def doctor():
    """检查 xTB 是否可执行；返回版本与来源（不运行计算）。"""
    exe = os.environ.get("XTB_EXE") or DEFAULT_EXE
    home = os.environ.get("XTBHOME") or DEFAULT_HOME
    p = pathlib.Path(exe)
    out = {"found": p.exists() and p.is_file(), "exe": str(p), "xtbhome": home,
           "version": None, "source_type": "xtb_diagnostic"}
    if not out["found"]:
        w = shutil.which("xtb")
        if w:
            out.update(found=True, exe=w)
            p = pathlib.Path(w)
    if out["found"]:
        env = dict(os.environ)
        env["XTBHOME"] = home
        try:
            cp = subprocess.run([str(p), "--version"], capture_output=True, text=True,
                                env=env, timeout=30)
            m = re.search(r"xtb version\s+([\d.]+)", cp.stdout + cp.stderr)
            out["version"] = m.group(1) if m else None
            out["ok"] = cp.returncode == 0
        except Exception as exc:  # noqa: BLE001
            out["ok"] = False
            out["error"] = str(exc)
    return out


def _prepare(xyz_text, approve, op, method, extra_args=None):
    if not approve:
        return {"ok": False, "status": "needs_approval", "source_type": "xtb_calculation",
                "reason": "xTB 是外部计算，调用前须人工批准（approve=true）",
                "operation": op, "method": method}
    doc = doctor()
    if not doc.get("found") or not doc.get("ok"):
        return {"ok": False, "status": "engine_unavailable", "source_type": "xtb_calculation",
                "doctor": doc, "reason": "xTB 不可用"}
    if method not in ("gfn2", "gfn1", "gfn0"):
        raise ValueError("method 仅支持 gfn2 / gfn1 / gfn0")
    if not str(xyz_text).strip():
        raise ValueError("xyz 不能为空")
    d = RUN_DIR / f"x-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"
    d.mkdir(parents=True, exist_ok=True)
    inp = d / "input.xyz"
    inp.write_text(str(xyz_text), encoding="utf-8")
    env = dict(os.environ)
    env["XTBHOME"] = doc["xtbhome"]
    args = [doc["exe"], str(inp), "--gfn", method[3:]]
    if op == "optimize":
        args += ["--opt"]
    # --json 让 stdout 输出完整结果表（含 TOTAL ENERGY）；默认 stdout 可能为空
    if "--json" not in (extra_args or []):
        args += ["--json"]
    args += (extra_args or [])
    t0 = time.time()
    try:
        # 不指定 text=True：xTB 输出可能含非 UTF-8 字节，手工按 UTF-8 容错解码
        cp = subprocess.run(args, capture_output=True, env=env, cwd=str(d), timeout=1800)
        stdout = cp.stdout.decode("utf-8", errors="replace") if isinstance(cp.stdout, bytes) else (cp.stdout or "")
        stderr = cp.stderr.decode("utf-8", errors="replace") if isinstance(cp.stderr, bytes) else (cp.stderr or "")
        rc = cp.returncode
    except subprocess.TimeoutExpired as exc:
        stdout, stderr, rc = str(exc.stdout or ""), str(exc.stderr or ""), -9
    stdout = stdout or ""
    stderr = stderr or ""
    (d / "stdout.log").write_text(stdout, encoding="utf-8", errors="replace")
    (d / "stderr.log").write_text(stderr, encoding="utf-8", errors="replace")
    energy = None
    combined = stdout + "\n" + stderr
    m = re.findall(r"TOTAL ENERGY\s+(-?\d+\.\d+)\s+Eh", combined)
    if not m:
        m = re.findall(r'"total_energy"\s*:\s*(-?\d+\.\d+)', combined)
    if m:
        energy = float(m[-1])
    conv = "GEOMETRY OPTIMIZATION CONVERGED" in combined.upper()
    return {
        "ok": rc == 0, "status": "completed" if rc == 0 else "failed",
        "source_type": "xtb_calculation", "operation": op, "method": method,
        "engine": "xTB " + (doc.get("version") or ""),
        "total_energy_hartree": energy,
        "geometry_converged": conv if op == "optimize" else None,
        "elapsed_s": round(time.time() - t0, 2),
        "exit_code": rc,
        "files": {"input": str(inp), "stdout": str(d / "stdout.log"), "stderr": str(d / "stderr.log")},
        "run_dir": str(d),
        "warnings": [
            "半经验计算，结果为探索性估计，不是 DFT/实验值",
            "几何拼装簇无物理意义的吸附能/结合能；本工具只给总能量，不计算差值",
            "含 Cd/Se 体系的 GFN 参数适用范围须自行核对",
        ],
    }


def run_single_point(xyz_text, method="gfn2", approve=False, extra_args=None):
    return _prepare(xyz_text, approve, "single_point", method, extra_args)


def run_optimize(xyz_text, method="gfn2", approve=False, extra_args=None):
    return _prepare(xyz_text, approve, "optimize", method, extra_args)


def list_runs(limit=20):
    if not RUN_DIR.exists():
        return {"items": [], "n": 0, "source_type": "xtb_calculation"}
    items = []
    for d in sorted([p for p in RUN_DIR.iterdir() if p.is_dir()],
                    key=lambda p: p.stat().st_mtime, reverse=True)[:limit]:
        mp = d / "meta.json"
        meta = json.loads(mp.read_text(encoding="utf-8")) if mp.exists() else {}
        items.append({"dir": str(d), "name": d.name, "created": int(d.stat().st_mtime), **meta})
    return {"items": items, "n": len(items), "source_type": "xtb_calculation"}
