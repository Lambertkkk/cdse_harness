# -*- coding: utf-8 -*-
"""Trae 积分桥（本地 OpenAI 兼容端点，直连本地登录态）。

模仿 DSH 的 dsh-connect-trae 主通道（SOLO llm_utils_chat），但不经过 DSH 桥接：
每请求 spawn scripts/trae_direct.mjs，后者读 DSH 插件维护的本地登录凭据
（~/.dsh/.trae-auth.cn.json）直调 Trae 云端 SOLO 聊天端点，支持 tools/tool_calls。
模型列表来自 solo.trae.cn 实时目录（失败回退插件清单）。

仅监听回环；Bearer token 自动生成在 ~/.cdse-harness/trae-bridge-token，
与 .harness/plugins/trae-dsh/plugin.json 的 auth.file 对应，harness 服务端读取。
前提：Trae 已登录（凭据文件由 Trae/DSH 插件维护刷新），无需 DSH 桥接进程运行。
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
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
DEFAULT_PORT = 18766
TOKEN_FILE = pathlib.Path.home() / ".cdse-harness" / "trae-bridge-token"
AUTH_FILE = pathlib.Path.home() / ".dsh" / ".trae-auth.cn.json"
HELPER = pathlib.Path(__file__).resolve().parents[1] / "scripts" / "trae_direct.mjs"
_LOCK = threading.Lock()
_CATALOG_CACHE: dict = {"at": 0.0, "models": None, "channels": {}}
_CATALOG_TTL = 600.0
_REMOTE_FUNCTIONS = ("solo_agent,solo_agent_remote,solo_work_remote,solo_work_lite,"
                    "chat_v3,solo_coder,builder_v3,chat,inline_chat,solo_agent_lite,"
                    "solo_design_lite,solo_design_remote")
_CHANNEL_PRIORITY = ["solo_work_remote", "solo_work_lite", "solo_agent_remote", "chat_v3", "solo_coder"]
STATIC_MODELS = [
    {"id": "deepseek-v4.1-flash", "name": "DeepSeek-V4.1-Flash"},
    {"id": "DeepSeek-V4-Flash-Official", "name": "DeepSeek-V4-Flash"},
    {"id": "DeepSeek-V4-Pro-Official", "name": "DeepSeek-V4-Pro"},
    {"id": "mimo-v2.6-flash", "name": "MiMo-V2.6-Flash"},
    {"id": "glm-5.4", "name": "GLM-5.4"},
    {"id": "glm-5.2", "name": "GLM-5.2"},
    {"id": "kimi-k3", "name": "Kimi-K3"},
    {"id": "kimi-k2.6", "name": "Kimi-K2.6"},
]


class BridgeError(Exception):
    def __init__(self, status: int, message: str, kind: str = "trae_error"):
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
    for env_name in ("TRAE_NODE", "WB_NODE"):
        env = (os.environ.get(env_name) or "").strip()
        if env and pathlib.Path(env).exists():
            return env
    base = pathlib.Path.home() / ".workbuddy" / "binaries" / "node" / "versions"
    if base.exists():
        cands = sorted(base.rglob("node.exe"), key=lambda p: p.stat().st_mtime, reverse=True)
        if cands:
            return str(cands[0])
    return shutil.which("node")


def _load_credential() -> dict | None:
    """只读选凭据（不打印令牌）：优先未过期的 solo，其次任意未过期。"""
    f = pathlib.Path(os.environ.get("TRAE_AUTH_FILE") or AUTH_FILE)
    try:
        doc = json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        return None
    creds = [c for c in (doc.get("credentials") or []) if isinstance(c, dict) and c.get("accessToken")]
    if not creds:
        return None
    now = int(time.time() * 1000)
    creds.sort(key=lambda c: 0 if (c.get("edition") == "solo" and (c.get("expiresAtMs") or 0) > now) else 1)
    for c in creds:
        if (c.get("expiresAtMs") or 0) > now:
            return c
    return creds[0]


def fetch_remote_catalog() -> tuple[list[dict], dict[str, str]]:
    """拉 solo.trae.cn 实时目录；失败抛异常由调用方回退。返回 (models, channel_map)。"""
    cred = _load_credential()
    if not cred:
        raise BridgeError(503, "未找到 Trae 登录凭据，请先在 Trae 中登录。", "unauthorized")
    url = f"https://solo.trae.cn/api/remote/v1/models?functions={_REMOTE_FUNCTIONS}"
    req = urllib.request.Request(url, headers={
        "Authorization": f"Cloud-IDE-JWT {cred['accessToken']}",
        "Content-Type": "application/json",
        "x-trae-client-type": "web",
        "x-trae-user-timezone": "Asia/Shanghai",
        "x-preferenced-language": "zh",
        "Referer": "https://solo.trae.cn/",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    })
    with urllib.request.urlopen(req, timeout=30) as resp:
        doc = json.loads(resp.read().decode("utf-8", errors="ignore"))
    seen: dict[str, dict] = {}
    channels: dict[str, set] = {}
    for grp in ((doc.get("data") or {}).get("list") or []):
        fn = grp.get("function") or ""
        for m in grp.get("models") or []:
            name = m.get("name")
            if not name:
                continue
            channels.setdefault(str(name), set()).add(fn)
            if name not in seen:
                display = str(m.get("display_name") or name)
                # 倍率在 features.consumption_rate.data.rate（与 DSH 桥显示的 · x0.12 同源），拼到显示名尾部
                try:
                    rate = (json.loads(m.get("features") or "{}").get("consumption_rate") or {}).get("data", {}).get("rate")
                except Exception:
                    rate = None
                if isinstance(rate, (int, float)) and rate > 0:
                    display = f"{display} · x{rate:g}"
                seen[name] = {"id": str(name), "name": display}
    channel_map = {}
    for name, fns in channels.items():
        for fn in _CHANNEL_PRIORITY:
            if fn in fns:
                channel_map[name] = fn
                break
    return list(seen.values()), channel_map


def _fallback_models() -> list[dict]:
    manifest = pathlib.Path(__file__).resolve().parents[1] / ".harness" / "plugins" / "trae-dsh" / "plugin.json"
    try:
        doc = json.loads(manifest.read_text(encoding="utf-8"))
        rows = [{"id": str(m["id"]), "name": str(m.get("label") or m["id"])}
                for m in (doc.get("provider") or {}).get("models") or [] if m.get("id")]
        if rows:
            return rows
    except Exception:
        pass
    return list(STATIC_MODELS)


def list_models(force: bool = False) -> tuple[list[dict], dict[str, str]]:
    now = time.time()
    if not force and _CATALOG_CACHE["models"] is not None and now - _CATALOG_CACHE["at"] < _CATALOG_TTL:
        return _CATALOG_CACHE["models"], _CATALOG_CACHE["channels"]
    try:
        models, channels = fetch_remote_catalog()
        if models:
            _CATALOG_CACHE.update({"at": now, "models": models, "channels": channels})
            return models, channels
    except Exception:
        pass
    return _fallback_models(), {}


def call_upstream_chat(messages, model, tools=None, temperature=None, max_tokens=None, function=None) -> dict:
    """spawn 直连 helper 完成一次 SOLO 对话，返回组装好的 OpenAI 响应 dict。"""
    node = find_node()
    if not node or not HELPER.exists():
        raise BridgeError(503, "未找到 node 或 scripts/trae_direct.mjs（Trae 直连 helper 不可用）。", "trae_helper_missing")
    payload = {"model": model, "messages": messages}
    if tools:
        payload["tools"] = tools
    if temperature is not None:
        payload["temperature"] = temperature
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens
    if function:
        payload["function"] = function
    timeout = int(os.environ.get("TRAE_BRIDGE_TIMEOUT_S") or "300")
    with _LOCK:
        try:
            r = subprocess.run([node, str(HELPER)], input=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                               capture_output=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise BridgeError(504, f"Trae 直连调用超过 {timeout}s 未返回。", "timeout") from None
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
        raise BridgeError(status, str(err.get("message") or "Trae 上游错误"), str(err.get("type") or "upstream_error"))
    if r.returncode != 0 or doc is None:
        detail = (r.stderr.decode("utf-8", errors="ignore") or out).strip()[-600:]
        raise BridgeError(502, f"Trae 直连 helper 失败（rc={r.returncode}）：{detail}", "upstream_error")
    return doc


def make_server(host: str = HOST, port: int = DEFAULT_PORT, token: str | None = None):
    expected = token or ensure_token()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

        def _send(self, status: int, obj: dict):
            body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _error(self, status: int, message: str, kind: str = "trae_error"):
            self._send(status, {"error": {"message": message, "type": kind, "code": kind}})

        def _authed(self) -> bool:
            return (self.headers.get("Authorization") or "") == f"Bearer {expected}"

        def do_GET(self):
            path = self.path.rstrip("/") or "/"
            if path == "/healthz":
                return self._send(200, {"ok": True, "provider": "trae"})
            if path == "/v1/models":
                if not self._authed():
                    return self._error(401, "missing or invalid Authorization bearer", "unauthorized")
                models, _channels = list_models()
                data = [{"id": m["id"], "object": "model", "created": 0, "owned_by": "trae", "name": m["name"]}
                        for m in models]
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
            model = str(doc.get("model") or "deepseek-v4.1-flash")
            _models, channels = list_models()
            try:
                resp_doc = call_upstream_chat(messages, model, doc.get("tools"),
                                              doc.get("temperature"), doc.get("max_tokens"),
                                              function=channels.get(model))
            except BridgeError as e:
                return self._error(e.status, e.message, e.kind)
            return self._send(200, resp_doc)

    return ThreadingHTTPServer((host, port), Handler)


def check() -> int:
    cred = _load_credential()
    now = int(time.time() * 1000)
    print(f"token file : {TOKEN_FILE} ({'exists' if TOKEN_FILE.exists() else 'will be created on bridge start'})")
    print(f"node       : {find_node() or 'NOT FOUND'}")
    print(f"helper     : {HELPER} ({'exists' if HELPER.exists() else 'MISSING'})")
    if cred:
        print(f"credential : edition={cred.get('edition')} expired={(cred.get('expiresAtMs') or 0) <= now}")
    else:
        print("credential : NOT FOUND（请先在 Trae 中登录）")
    models, _ch = list_models(force=True)
    print(f"models     : {len(models)} available（实时目录或清单回退）")
    ok = bool(find_node() and HELPER.exists() and cred and (cred.get("expiresAtMs") or 0) > now)
    if not ok:
        print("hint: 直连不需要 DSH 桥进程运行，但需要 Trae 本地登录态未过期；过期时在 Trae 中重新登录。")
    return 0 if ok else 1


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Trae 积分桥（OpenAI 兼容本地端点，直连本地登录态）")
    ap.add_argument("--port", type=int, default=int(os.environ.get("TRAE_BRIDGE_PORT") or DEFAULT_PORT))
    ap.add_argument("--host", default=HOST, help="仅允许回环地址")
    ap.add_argument("--check", action="store_true", help="只检查凭据/节点/目录，不调用模型")
    ns = ap.parse_args(argv)
    if ns.check:
        return check()
    if ns.host not in ("127.0.0.1", "localhost", "::1"):
        print("只允许监听回环地址。", file=sys.stderr)
        return 2
    ensure_token()
    srv = make_server(ns.host, ns.port)
    print(f"Trae bridge listening on http://{ns.host}:{srv.server_address[1]}/v1 "
          f"(token file: {TOKEN_FILE})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
