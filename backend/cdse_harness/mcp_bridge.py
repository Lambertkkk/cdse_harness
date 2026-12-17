# -*- coding: utf-8 -*-
"""COMSOL MCP 桥接：把 comsol-mcp 的工具接进 CdSe agent 的 ToolRegistry。

设计要点
--------
1. **持久连接**：COMSOL 建模是有状态的多步流程（create → geom → mesh → solve →
   field），每次调用都重启 MCP 进程会丢状态。因此后台线程维持一个 stdio 会话，
   同步代码通过 run_coroutine_threadsafe 调用。
2. **命名空间**：工具名加 `comsol_` 前缀，避免与现有领域工具冲突。
3. **红线**：mock 后端返回的数值是占位符（如 mean=350.0）。这里强制改写
   source_type 为 `comsol_mock` 并附加警告，禁止当作真实仿真结论引用。
4. **优雅降级**：comsol-mcp 未安装或起不来时静默跳过，不影响现有功能。

环境变量
--------
CDSE_COMSOL_BACKEND = mock（默认，无需 COMSOL）| live（需本机 COMSOL）| off（禁用）
"""
from __future__ import annotations

import asyncio
import json
import os
import pathlib
import sys
import threading

_STATE = {"client": None, "error": None, "backend": None, "tools": []}


def _find_comsol_bin():
    """找本机 COMSOL 可执行文件。

    先看显式配置（COMSOL_MCP_LOCAL_COMSOL_BIN），再扫常见安装布局。
    comsol-mcp 自带的探测只认 `Program Files/COMSOL/COMSOL6x`，
    而实际安装常是 `Program Files/COMSOL63`（少一层），所以这里自己补一遍。
    """
    env = (os.environ.get("COMSOL_MCP_LOCAL_COMSOL_BIN") or "").strip()
    if env and pathlib.Path(env).is_file():
        return env
    roots = []
    for drive in ("C:", "D:"):
        for ver in ("COMSOL64", "COMSOL63", "COMSOL62", "COMSOL61"):
            roots += [
                pathlib.Path(f"{drive}/Program Files/COMSOL/{ver}/Multiphysics"),
                pathlib.Path(f"{drive}/Program Files/{ver}/Multiphysics"),
                pathlib.Path(f"{drive}/COMSOL/{ver}/Multiphysics"),
                pathlib.Path(f"{drive}/{ver}/Multiphysics"),
            ]
    for r in roots:
        exe = r / "bin" / "win64" / "comsol.exe"
        if exe.is_file():
            return str(exe)
    try:  # 最后交给 mph 的发现逻辑（它读 Windows 注册表）
        import mph
        backend = mph.discovery.backend()
        exe = pathlib.Path(backend["root"]) / "bin" / "win64" / "comsol.exe"
        if exe.is_file():
            return str(exe)
    except Exception:  # noqa: BLE001
        pass
    return None


def _backend():
    """默认：找到 COMSOL 就用 live，找不到退回 mock。"""
    v = (os.environ.get("CDSE_COMSOL_BACKEND") or "").strip().lower()
    if v:
        return v
    return "live" if _find_comsol_bin() else "mock"


class ComsolMCPClient:
    """持久 stdio MCP 会话；同步 facade。"""

    def __init__(self, backend="mock", timeout=120.0):
        self.backend = backend
        self.timeout = timeout
        self._loop = None
        self._thread = None
        self._session = None
        self._ready = threading.Event()
        self._err = None
        self._tools = []

    # ---- 生命周期 ----
    def start(self):
        self._thread = threading.Thread(target=self._run, daemon=True,
                                        name="comsol-mcp")
        self._thread.start()
        if not self._ready.wait(timeout=90):
            raise TimeoutError("comsol-mcp 启动超时（90s）")
        if self._err:
            raise RuntimeError(self._err)

    def _run(self):
        try:
            self._loop = asyncio.new_event_loop()
            asyncio.set_event_loop(self._loop)
            self._loop.run_until_complete(self._main())
        except Exception as exc:  # noqa: BLE001
            self._err = f"{type(exc).__name__}: {exc}"
            self._ready.set()
        finally:
            try:
                if self._loop:
                    self._loop.close()
            except Exception:  # noqa: BLE001
                pass

    async def _main(self):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        args = ["-m", "comsol_mcp.cli", "serve",
                "--backend", self.backend, "--transport", "stdio"]
        env = dict(os.environ)
        bin_path = _find_comsol_bin()
        if bin_path:
            args += ["--local-comsol-bin", bin_path]
            env["COMSOL_MCP_LOCAL_COMSOL_BIN"] = bin_path
        params = StdioServerParameters(
            command=sys.executable,
            args=args,
            env=env,
        )
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                self._session = session
                listed = await session.list_tools()
                self._tools = [
                    {"name": t.name, "description": t.description or "",
                     "input_schema": t.inputSchema or {"type": "object", "properties": {}}}
                    for t in listed.tools
                ]
                self._ready.set()
                # 会话保持到进程退出
                await asyncio.Event().wait()

    # ---- 同步调用 ----
    def call(self, name, arguments=None):
        if self._session is None or self._loop is None:
            return {"ok": False, "error": "COMSOL MCP 会话未就绪",
                    "source_type": "tool_error"}
        fut = asyncio.run_coroutine_threadsafe(
            self._session.call_tool(name, arguments or {}), self._loop)
        try:
            res = fut.result(timeout=self.timeout)
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": f"COMSOL MCP 调用失败: {type(exc).__name__}: {exc}",
                    "source_type": "tool_error"}
        out = res.structuredContent
        if out is None:
            texts = [getattr(c, "text", "") for c in (res.content or [])]
            try:
                out = json.loads("\n".join(texts)) if len(texts) == 1 else {"content": texts}
            except json.JSONDecodeError:
                out = {"content": texts}
        if not isinstance(out, dict):
            out = {"value": out}
        return out


def get_client():
    """单例客户端；未启用/不可用时返回 None。"""
    if _backend() == "off":
        return None
    if _STATE["client"] is not None:
        return _STATE["client"]
    if _STATE["error"]:
        return None
    try:
        c = ComsolMCPClient(backend=_backend())
        c.start()
        _STATE["client"] = c
        _STATE["backend"] = _backend()
        _STATE["tools"] = c._tools
        return c
    except Exception as exc:  # noqa: BLE001
        _STATE["error"] = f"{type(exc).__name__}: {exc}"
        return None


def _annotate(result, backend):
    """强制标注来源：mock 数值是占位符，不能当真实仿真结论。"""
    if not isinstance(result, dict):
        result = {"value": result}
    data = result.get("data")
    is_mock = (backend == "mock") or (isinstance(data, dict) and data.get("backend") == "mock")
    if is_mock:
        result["source_type"] = "comsol_mock"
        warns = list(result.get("warnings") or [])
        warns.append("COMSOL 当前是 mock 后端：返回的数值是占位符，不是真实仿真结果，不能作为结论引用。")
        result["warnings"] = warns
        result["is_mock"] = True
    else:
        result["source_type"] = "comsol_simulation"
    return result


def register_comsol_tools(registry, max_description=220):
    """把 COMSOL MCP 工具注册进 ToolRegistry。返回注册数量。"""
    client = get_client()
    if client is None:
        return 0
    n = 0
    for t in client._tools:
        # 去掉工具自带的前缀，避免 comsol_comsol_doctor 这种双前缀
        raw = t["name"]
        if raw.startswith("comsol_"):
            raw = raw[len("comsol_"):]
        name = "comsol_" + raw
        if name in registry.names():
            continue
        desc = (t.get("description") or "").strip()
        if len(desc) > max_description:
            desc = desc[:max_description].rstrip() + "…"
        desc = f"[COMSOL MCP/{_STATE['backend']}] {desc}"
        if _STATE["backend"] == "mock":
            desc += "（mock 后端：数值为占位符）"
        schema = t.get("input_schema") or {"type": "object", "properties": {}}

        def make_fn(mcp_name):
            return lambda **kwargs: _annotate(
                client.call(mcp_name, kwargs), _STATE["backend"])

        try:
            registry.register(name, desc, make_fn(t["name"]), schema,
                              source_types=("comsol_mock", "comsol_simulation"))
            n += 1
        except Exception:  # noqa: BLE001
            continue
    return n


def status():
    return {"backend": _STATE["backend"] or _backend(),
            "connected": _STATE["client"] is not None,
            "n_tools": len(_STATE["tools"]),
            "error": _STATE["error"]}
