# -*- coding: utf-8 -*-
"""WorkBuddy 积分桥（本地 OpenAI 兼容端点，直连本地登录态）。

模仿 DSH 的 dsh-connect-workbuddy，但不经过 DSH 桥接：
每请求 spawn scripts/workbuddy_direct.mjs，后者 import 本机安装的插件包类
（WorkBuddyCredentialStore / WorkBuddyUpstreamClient / createWorkBuddyShim），
用插件自己的凭据解析+自刷新+设备身份直调腾讯云端 /v2/chat/completions，
支持 tools/tool_calls 透传。模型列表读安装目录 product.json（过滤图像/视频）。

仅监听回环；Bearer token 自动生成在 ~/.cdse-harness/workbuddy-bridge-token，
与 .harness/plugins/workbuddy/plugin.json 的 auth.file 对应，harness 服务端读取。
前提：本机装有 WorkBuddy 桌面端（或 DSH 的 dsh-connect-workbuddy 插件）且已登录。
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
DEFAULT_PORT = 18765
TOKEN_FILE = pathlib.Path.home() / ".cdse-harness" / "workbuddy-bridge-token"
_CLI_LOCK = threading.Lock()

STATIC_MODELS = [
    {"id": "deepseek-v4-flash", "name": "Deepseek-V4-Flash"},
    {"id": "deepseek-v4-pro", "name": "Deepseek-V4-Pro"},
    {"id": "glm-5.3", "name": "GLM-5.3"},
    {"id": "kimi-k3-2", "name": "Kimi-K3"},
    {"id": "minimax-m2.7", "name": "MiniMax-M2.7"},
    {"id": "default", "name": "Default"},
]


class BridgeError(Exception):
    def __init__(self, status: int, message: str, kind: str = "workbuddy_error"):
        super().__init__(message)
        self.status = status
        self.message = message
        self.kind = kind


def ensure_token(path: pathlib.Path | None = None) -> str:
    p = path or TOKEN_FILE
    try:
        if p.exists():
            tok = p.read_text(encoding="utf-8").strip()
            if tok:
                return tok
    except OSError:
        pass
    p.parent.mkdir(parents=True, exist_ok=True)
    tok = secrets.token_hex(32)
    p.write_text(tok + "\n", encoding="utf-8")
    return tok


def find_node() -> str | None:
    env = (os.environ.get("WB_NODE") or "").strip()
    if env and pathlib.Path(env).exists():
        return env
    base = pathlib.Path.home() / ".workbuddy" / "binaries" / "node" / "versions"
    if base.exists():
        cands = sorted(base.rglob("node.exe"), key=lambda p: p.stat().st_mtime, reverse=True)
        if cands:
            return str(cands[0])
    return shutil.which("node")


def find_lite() -> pathlib.Path | None:
    env = (os.environ.get("WB_CLI") or "").strip()
    if env and pathlib.Path(env).exists():
        return pathlib.Path(env)
    roots = [
        pathlib.Path(r"C:\LenovoSoftstore\Install\WorkBuddy\versions"),
        pathlib.Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "WorkBuddy",
        pathlib.Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "WorkBuddy",
        pathlib.Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "WorkBuddy",
    ]
    cands = []
    for root in roots:
        if root.exists():
            cands.extend(root.glob("*/resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs"))
            cands.extend(root.glob("resources/app.asar.unpacked/cli/dist/codebuddy-lite-wb.mjs"))
    if not cands:
        return None
    return sorted(cands, key=lambda p: p.stat().st_mtime, reverse=True)[0]


def list_models(lite: pathlib.Path | None = None) -> list[dict]:
    """优先读 WorkBuddy 安装里的 product.json 模型目录（58 个），缺失时用静态子集。"""
    lite = lite or find_lite()
    if lite is not None:
        prod = lite.parents[1] / "product.json"
        try:
            doc = json.loads(prod.read_text(encoding="utf-8"))
            rows = []
            for m in doc.get("models") or []:
                if not isinstance(m, dict) or not m.get("id"):
                    continue
                mid = str(m["id"])
                # 图像/视频与不支持工具调用的补全类模型不能当对话模型选，列表里滤掉
                if "image" in mid or mid.startswith("kling") or m.get("supportsToolCall") is False:
                    continue
                rows.append({"id": mid, "name": str(m.get("name") or mid)})
            if rows:
                return rows
        except Exception:
            pass
    return list(STATIC_MODELS)


HELPER = pathlib.Path(__file__).resolve().parents[1] / "scripts" / "workbuddy_direct.mjs"


def call_upstream_chat(messages, model, tools=None, temperature=None, max_tokens=None) -> dict:
    """spawn 直连 helper 完成一次对话，返回组装好的 OpenAI 响应 dict（原样透传给 harness）。"""
    node = find_node()
    if not node or not HELPER.exists():
        raise BridgeError(503, "未找到 node 或 scripts/workbuddy_direct.mjs（WorkBuddy 直连 helper 不可用）。", "workbuddy_helper_missing")
    payload = {"model": model, "messages": messages}
    if tools:
        payload["tools"] = tools
    if temperature is not None:
        payload["temperature"] = temperature
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens
    timeout = int(os.environ.get("WB_BRIDGE_TIMEOUT_S") or "300")
    with _CLI_LOCK:
        try:
            r = subprocess.run([node, str(HELPER)], input=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                               capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise BridgeError(504, f"WorkBuddy 直连调用超过 {timeout}s 未返回。", "timeout") from None
    out = r.stdout.decode("utf-8", errors="ignore").strip()
    doc = None
    try:
        doc = json.loads(out.splitlines()[-1]) if out else None
    except Exception:
        doc = None
    if isinstance(doc, dict) and isinstance(doc.get("error"), dict):
        err = doc["error"]
        try:
            status = int(err.get("code") or 502)
        except Exception:
            status = 502
        raise BridgeError(status, str(err.get("message") or "WorkBuddy 上游错误"), str(err.get("type") or "upstream_error"))
    if r.returncode != 0 or doc is None:
        detail = (r.stderr.decode("utf-8", errors="ignore") or out).strip()[-600:]
        raise BridgeError(502, f"WorkBuddy 直连 helper 失败（rc={r.returncode}）：{detail}", "upstream_error")
    return doc


def make_server(host: str = HOST, port: int = DEFAULT_PORT, token: str | None = None):
    expected = token or ensure_token()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):  # 不记录 Authorization
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

        def _send(self, status: int, obj: dict):
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _error(self, status: int, message: str, kind: str = "workbuddy_error"):
            self._send(status, {"error": {"message": message, "type": kind, "code": kind}})

        def _authed(self) -> bool:
            head = self.headers.get("Authorization") or ""
            return head == f"Bearer {expected}"

        def do_GET(self):
            path = self.path.rstrip("/") or "/"
            if path == "/healthz":
                return self._send(200, {"ok": True, "provider": "workbuddy"})
            if path == "/v1/models":
                if not self._authed():
                    return self._error(401, "missing or invalid Authorization bearer", "unauthorized")
                data = [{"id": m["id"], "name": m.get("name") or m["id"], "object": "model", "created": 0, "owned_by": "workbuddy"}
                        for m in list_models()]
                return self._send(200, {"object": "list", "data": data})
            return self._error(404, f"no such route: GET {self.path}", "not_found")

        def do_POST(self):
            path = self.path.rstrip("/") or "/"
            if path != "/v1/chat/completions":
                return self._error(404, f"no such route: POST {self.path}", "not_found")
            if not self._authed():
                return self._error(401, "missing or invalid Authorization bearer", "unauthorized")
            try:
                n = int(self.headers.get("Content-Length") or 0)
                doc = json.loads(self.rfile.read(n).decode("utf-8")) if n else {}
            except Exception:
                return self._error(400, "invalid JSON body", "invalid_request")
            messages = doc.get("messages") or []
            if not messages:
                return self._error(400, "messages is required", "invalid_request")
            model = str(doc.get("model") or "deepseek-v4-flash")
            try:
                resp_doc = call_upstream_chat(messages, model, doc.get("tools"),
                                              doc.get("temperature"), doc.get("max_tokens"))
            except BridgeError as e:
                return self._error(e.status, e.message, e.kind)
            return self._send(200, resp_doc)

    return ThreadingHTTPServer((host, port), Handler)


def check() -> int:
    node, lite = find_node(), find_lite()
    print(f"token file : {TOKEN_FILE} ({'exists' if TOKEN_FILE.exists() else 'will be created on bridge start'})")
    print(f"node       : {node or 'NOT FOUND'}")
    print(f"helper     : {HELPER} ({'exists' if HELPER.exists() else 'MISSING'})")
    print(f"product.json via lite: {lite or 'NOT FOUND'}")
    if node and HELPER.exists():
        print(f"models     : {len(list_models(lite))} available")
        print("auth       : 直读本地登录态（DSH 插件 vault / WorkBuddy 桌面端文件），无需 CLI 登录；"
              "若网关返回 401 说明登录态已轮换，请在桌面端重新登录")
        return 0
    print("hint: 先安装 WorkBuddy 桌面端（或 DSH 的 dsh-connect-workbuddy 插件），或用 WB_NODE 环境变量指定 node。")
    return 1


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="WorkBuddy 积分桥（OpenAI 兼容本地端点）")
    ap.add_argument("--port", type=int, default=int(os.environ.get("WB_BRIDGE_PORT") or DEFAULT_PORT))
    ap.add_argument("--host", default=HOST, help="仅允许回环地址")
    ap.add_argument("--check", action="store_true", help="只检查 node/CLI/token 发现结果，不调用模型")
    ns = ap.parse_args(argv)
    if ns.check:
        return check()
    if ns.host not in ("127.0.0.1", "localhost", "::1"):
        print("只允许监听回环地址。", file=sys.stderr)
        return 2
    ensure_token()
    srv = make_server(ns.host, ns.port)
    print(f"WorkBuddy bridge listening on http://{ns.host}:{srv.server_address[1]}/v1 "
          f"(token file: {TOKEN_FILE})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
