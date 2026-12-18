# -*- coding: utf-8 -*-
"""WorkBuddy 积分桥（本地 OpenAI 兼容端点）。

原理与 DSH 的 dsh-connect-workbuddy 同路：把 WorkBuddy 登录积分包成
GET /v1/models + POST /v1/chat/completions 给上层（本 harness 的插件机制）。
不同点：DSH 插件在宿主进程内直调云端、shim 端口/密钥随机且不外泄；
本桥是独立小进程，用 WorkBuddy 自带 CLI 的无头模式（-p）完成对话，
因此不需要（也拿不到）桌面端的加密登录令牌。

限制（诚实标注）：
- CLI 无头模式没有 function-calling 透传：上层传 tools 时桥会提示模型
  直接文字作答，回复不含 tool_calls。适合自由问答/RAG，不适合让
  WorkBuddy 模型驱动 harness 的工具循环（工具任务请用 Trae 插件）。
- 使用前需 WorkBuddy CLI 登录一次（命令见 --check 输出）；桌面端登录
  与 CLI 登录是两套凭据，积分账户相同的前提下 CLI 登录后即走你的积分。

仅监听回环；Bearer token 自动生成在 ~/.cdse-harness/workbuddy-bridge-token，
与 .harness/plugins/workbuddy/plugin.json 的 auth.file 对应，harness 服务端读取。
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


def build_prompt(messages: list, has_tools: bool = False) -> str:
    parts: list[str] = []
    for m in messages or []:
        if not isinstance(m, dict):
            continue
        role = str(m.get("role") or "user")
        content = m.get("content")
        if isinstance(content, list):
            content = "\n".join(str(c.get("text") or "") for c in content if isinstance(c, dict))
        text = str(content or "").strip()
        if not text:
            continue
        if role == "system":
            parts.append(text)
        elif role == "assistant":
            parts.append(f"助手：{text}")
        else:
            parts.append(f"用户：{text}")
    prompt = "\n\n".join(parts)
    if has_tools:
        prompt += ("\n\n注意：你当前无法调用外部工具，请不要输出工具调用，"
                   "直接用文字给出你能给出的最终回答；需要计算数值时说明依据与不确定性，不要编造。")
    return prompt


def parse_cli_output(stdout: str) -> str:
    """--output-format json 的形状不稳定，递归找第一条像最终答案的长字符串。"""
    text = (stdout or "").strip()
    if not text:
        return ""
    try:
        doc = json.loads(text)
    except Exception:
        return text
    keys = ("result", "text", "content", "answer", "response", "output", "message")

    def dig(o):
        if isinstance(o, dict):
            for k in keys:
                v = o.get(k)
                if isinstance(v, str) and v.strip():
                    return v.strip()
            for v in o.values():
                got = dig(v)
                if got:
                    return got
        elif isinstance(o, list):
            for v in o:
                got = dig(v)
                if got:
                    return got
        return ""
    return dig(doc) or text


def login_hint(node: str | None, lite: pathlib.Path | None) -> str:
    if node and lite:
        return (f"WorkBuddy CLI 未登录或登录已失效。请运行 `{node} {lite}` 打开交互界面，"
                "输入 /login 完成登录后重试（桌面端登录与 CLI 登录是两套凭据）。")
    return "未找到 WorkBuddy CLI（node 或 codebuddy-lite-wb.mjs），请先安装 WorkBuddy 桌面端。"


def call_workbuddy_cli(prompt: str, model: str | None) -> str:
    node, lite = find_node(), find_lite()
    if not node or lite is None:
        raise BridgeError(503, login_hint(node, lite), "workbuddy_cli_missing")
    args = [node, str(lite), "-p", prompt, "--output-format", "json", "--tools", ""]
    if model and model != "default":
        args += ["--model", model]
    timeout = int(os.environ.get("WB_BRIDGE_TIMEOUT_S") or "300")
    cwd = tempfile.mkdtemp(prefix="wb-bridge-")
    with _CLI_LOCK:
        try:
            r = subprocess.run(args, cwd=cwd, capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise BridgeError(504, f"WorkBuddy CLI 超过 {timeout}s 未返回。", "timeout") from None
    out = r.stdout.decode("utf-8", errors="ignore")
    err = r.stderr.decode("utf-8", errors="ignore")
    if "Authentication required" in err or "Authentication required" in out:
        raise BridgeError(401, login_hint(node, lite), "unauthorized")
    if r.returncode != 0:
        detail = (err or out).strip()[-600:]
        raise BridgeError(502, f"WorkBuddy CLI 调用失败（rc={r.returncode}）：{detail}", "upstream_error")
    answer = parse_cli_output(out)
    if not answer:
        raise BridgeError(502, "WorkBuddy CLI 返回了空答案。", "upstream_error")
    return answer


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
                data = [{"id": m["id"], "object": "model", "created": 0, "owned_by": "workbuddy"}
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
            prompt = build_prompt(messages, has_tools=bool(doc.get("tools")))
            try:
                text = call_workbuddy_cli(prompt, model)
            except BridgeError as e:
                return self._error(e.status, e.message, e.kind)
            return self._send(200, {
                "id": "chatcmpl-workbuddy", "object": "chat.completion",
                "created": int(time.time()), "model": model,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": text},
                             "finish_reason": "stop"}],
            })

    return ThreadingHTTPServer((host, port), Handler)


def check() -> int:
    node, lite = find_node(), find_lite()
    print(f"token file : {TOKEN_FILE} ({'exists' if TOKEN_FILE.exists() else 'will be created on bridge start'})")
    print(f"node       : {node or 'NOT FOUND'}")
    print(f"workbuddy cli: {lite or 'NOT FOUND'}")
    if node and lite:
        print(f"models     : {len(list_models(lite))} available")
        print(f"login hint : run `{node} {lite}` then /login (CLI 登录与桌面端登录是两套凭据)")
        return 0
    print("hint: 先安装 WorkBuddy 桌面端，或用 WB_NODE / WB_CLI 环境变量指定路径。")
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
