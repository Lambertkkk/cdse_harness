# -*- coding: utf-8 -*-
"""模型/供应商配置（模仿 Witness 的 plugin.json + provider 规则）。

模型来源优先级：
1. 环境变量 QD_LLM_API_KEY / QD_LLM_BASE_URL / QD_LLM_MODEL（简单直配）；
2. 本地插件清单：<repo>/.harness/plugins/*/plugin.json 或 ~/.cdse-harness/plugins/*/plugin.json。
   plugin.json 的 provider 字段与 Witness 同构：{id,label,baseURL,defaultModel,keyEnv,keyHint,
   keyUrl,models,auth{file,format,field}}。
   内置 `trae-dsh` 插件：baseURL 指向 DSH 本地 Trae 桥（qdagent-trae-bridge），
   auth.file 指向 ~/.dsh/.qdagent-bridge-token，token 只在本机服务端读取。
3. 无配置 → 离线模式（不报错）。

安全：baseURL 校验：https，或仅回环 http；拒绝其他 host。
"""
from __future__ import annotations

import json
import pathlib
import re

REPO = pathlib.Path(__file__).resolve().parents[2]
PLUGIN_DIRS = [
    REPO / ".harness" / "plugins",
    pathlib.Path.home() / ".cdse-harness" / "plugins",
]


def _expand_home(path: str):
    return pathlib.Path(path).expanduser().resolve()


def _auth_token(auth):
    if not isinstance(auth, dict):
        return None
    f = auth.get("file")
    if not f:
        return None
    p = _expand_home(f)
    if not p.exists():
        # 支持 *.json 在同一目录取第一个匹配
        parent = p.parent
        if parent.exists():
            cands = sorted(parent.glob("*.json"))[:1]
            if not cands:
                return None
            p = cands[0]
        else:
            return None
    try:
        raw = p.read_text(encoding="utf-8").strip()
    except OSError:
        return None
    fmt = auth.get("format", "raw")
    if fmt == "json":
        try:
            data = json.loads(raw)
            for part in str(auth.get("field", "accessToken")).split("."):
                if part.isdigit():
                    data = data[int(part)]
                else:
                    data = data[part]
            return str(data).strip() or None
        except Exception:
            return None
    return raw or None


def sanitize_base_url(url):
    u = str(url or "").strip().rstrip("/")
    if not u:
        return ""
    if not re.match(r"^https?://", u):
        raise ValueError(f"baseURL 必须带协议: {u}")
    host = re.match(r"^https?://([^/:]+)", u).group(1).lower()
    if u.startswith("http://") and host not in ("127.0.0.1", "localhost", "::1", "[::1]"):
        raise ValueError(f"baseURL 仅允许 https（本地回环除外）: {u}")
    return u


# ---- 本地桥接端点的端口自动发现 ----
# DSH 每次启动会换端口；插件清单里的 baseURL 如果写死端口，DSH 一重启
# LLM 调用就会 URLError 10061（连接被拒）。这里探测回环上当前监听、
# 且带该桥接路由的端口，按需缓存。
_BRIDGE_CACHE = {"base": None, "at": 0.0, "token": None}
_BRIDGE_TTL = 120.0
BRIDGE_PROBE_PATH = "/plugins/qdagent-trae-bridge/v2/v1/models"


def _probe_bridge(base, token, timeout=0.6):
    import urllib.request
    try:
        req = urllib.request.Request(base.rstrip("/") + "/models",
                                     headers={"Authorization": f"Bearer {token}"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8"))
            return bool(data.get("data"))
    except Exception:
        return False


def _listening_ports():
    """本机回环上处于 LISTEN 的端口（Windows：解析 netstat -ano）。"""
    import subprocess
    ports = []
    try:
        out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True,
                             text=True, timeout=6,
                             creationflags=0x08000000 if hasattr(subprocess, "STARTUPINFO") else 0
                             ).stdout
    except Exception:
        return ports
    for line in out.splitlines():
        parts = line.split()
        if len(parts) < 4 or parts[0].upper() != "TCP":
            continue
        if "LISTENING" not in parts[3].upper():
            continue
        local = parts[1]
        host, _, port = local.rpartition(":")
        if host not in ("127.0.0.1", "0.0.0.0", "[::]", "::", "[::1]"):
            continue
        if not port.isdigit():
            continue
        if port not in ports:
            ports.append(int(port))
    return ports


def discover_bridge_base(token, configured=None):
    """找到当前 DSH 上可用的 qdagent 桥接 baseURL；找不到返回 configured。"""
    import time
    now = time.time()
    if _BRIDGE_CACHE["base"] and now - _BRIDGE_CACHE["at"] < _BRIDGE_TTL:
        return _BRIDGE_CACHE["base"]
    if configured and _probe_bridge(configured, token):
        _BRIDGE_CACHE.update({"base": configured, "at": now})
        return configured
    # 先试 DSH_PORT 环境变量
    env_port = (__import__("os").environ.get("DSH_PORT") or "").strip()
    cands = []
    if env_port.isdigit():
        cands.append(int(env_port))
    for p in _listening_ports():
        if p not in cands:
            cands.append(p)
    # 并行探测：串行逐个试在端口多时很慢（每个最长等 timeout）。
    from concurrent.futures import ThreadPoolExecutor

    def _try(port):
        b = f"http://127.0.0.1:{port}/plugins/qdagent-trae-bridge/v2/v1"
        return b if _probe_bridge(b, token) else None

    if cands:
        with ThreadPoolExecutor(max_workers=min(16, len(cands))) as ex:
            for hit in ex.map(_try, cands):
                if hit:
                    _BRIDGE_CACHE.update({"base": hit, "at": now})
                    return hit
    return configured


def load_plugins():
    out = []
    for base in PLUGIN_DIRS:
        if not base.exists():
            continue
        for manifest in sorted(base.glob("*/plugin.json")):
            try:
                doc = json.loads(manifest.read_text(encoding="utf-8"))
            except Exception:
                continue
            if not isinstance(doc, dict):
                continue
            doc["_manifest"] = str(manifest)
            doc["_dir"] = str(manifest.parent)
            out.append(doc)
    return out


def resolve_llm_config(plugin_id=None, model=None):
    """返回 {api_key, base_url, model, provider, source} 或 None。

    顺序：请求指定 plugin → 环境变量 → 第一个声明 provider 且可解析 token 的插件。
    model 参数优先于环境变量/插件默认值。
    """
    plugins = load_plugins()
    by_id = {p.get("name"): p for p in plugins}
    if plugin_id and plugin_id in by_id:
        plugins = [by_id[plugin_id]] + [p for p in plugins if p is not by_id[plugin_id]]

    env_key = (__import__("os").environ.get("QD_LLM_API_KEY") or "").strip()
    env_base = (__import__("os").environ.get("QD_LLM_BASE_URL") or "").strip()
    env_model = (__import__("os").environ.get("QD_LLM_MODEL") or "").strip()
    if plugin_id or not (env_key and env_base):
        pass
    else:
        return {"api_key": env_key, "base_url": sanitize_base_url(env_base),
                "model": model or env_model or "deepseek-chat", "provider": "env", "source": "env"}

    for p in plugins:
        prov = p.get("provider")
        if not isinstance(prov, dict):
            continue
        key = (__import__("os").environ.get(prov.get("keyEnv") or "", "", ) or "").strip()
        if not key:
            key = _auth_token(prov.get("auth")) or ""
        if not key:
            continue
        try:
            base = sanitize_base_url(prov.get("baseURL") or "")
        except ValueError:
            continue
        if not base:
            continue
        # 本机桥接端点（qdagent-trae-bridge）的端口会随 DSH 重启变化，
        # 这里自动探测当前可用的回环端口，避免写死端口后 10061 连接被拒。
        if "qdagent-trae-bridge" in base and ("127.0.0.1" in base or "localhost" in base):
            base = discover_bridge_base(key, configured=base)
        models = prov.get("models") or []
        default_model = prov.get("defaultModel") or (models[0].get("id") if models else "deepseek-chat")
        return {"api_key": key, "base_url": base, "model": model or env_model or default_model,
                "provider": prov.get("id") or p.get("name") or "plugin",
                "source": p.get("_manifest") or "plugin", "plugin": p.get("name")}
    return None


def list_models(plugin_id=None):
    """取一个插件的可用模型列表（GET {baseURL}/models，失败时回退到清单里的 models）。"""
    cfg = resolve_llm_config(plugin_id)
    if not cfg:
        return {"models": [], "error": "no LLM plugin configured"}
    import urllib.request
    try:
        req = urllib.request.Request(cfg["base_url"].rstrip("/") + "/models",
                                     headers={"Authorization": f"Bearer {cfg['api_key']}"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        rows = []
        for m in data.get("data", []):
            if isinstance(m, dict) and m.get("id"):
                rows.append({"id": m["id"], "name": m.get("name") or m["id"],
                             "owned_by": m.get("owned_by") or cfg.get("provider")})
        if rows:
            return {"models": rows, "provider": cfg.get("provider"), "plugin": cfg.get("plugin"),
                    "defaultModel": cfg.get("model")}
    except Exception as exc:  # fall back to manifest list
        fallback_err = str(exc)
    else:
        fallback_err = None
    # manifest fallback
    for p in load_plugins():
        if plugin_id and p.get("name") != plugin_id:
            continue
        prov = p.get("provider")
        if isinstance(prov, dict) and (prov.get("id") == cfg.get("provider")):
            rows = [{"id": m.get("id"), "name": m.get("label") or m.get("id"),
                     "owned_by": prov.get("id")} for m in (prov.get("models") or []) if m.get("id")]
            if rows:
                return {"models": rows, "provider": cfg.get("provider"), "plugin": p.get("name"),
                        "defaultModel": cfg.get("model"), "fallback": True,
                        "fallback_error": fallback_err}
    return {"models": [{"id": cfg["model"], "name": cfg["model"], "owned_by": cfg.get("provider")}],
            "provider": cfg.get("provider"), "plugin": cfg.get("plugin"),
            "defaultModel": cfg.get("model"), "fallback": True, "fallback_error": fallback_err}


def list_plugins_public():
    """给 UI 的非敏感插件清单：不带 token 内容。"""
    out = []
    for p in load_plugins():
        prov = p.get("provider") if isinstance(p.get("provider"), dict) else None
        item = {"name": p.get("name"), "version": p.get("version"), "description": p.get("description"),
                "has_skill": bool(p.get("skill")), "mcp": bool(p.get("mcp")), "manifest": p.get("_manifest")}
        if prov:
            has_token = bool((__import__("os").environ.get(prov.get("keyEnv") or "", "") or "").strip()
                             or _auth_token(prov.get("auth")))
            item["provider"] = {"id": prov.get("id"), "label": prov.get("label"),
                                "baseURL": prov.get("baseURL"), "resolved_key": has_token,
                                "models": prov.get("models") or [], "defaultModel": prov.get("defaultModel")}
        out.append(item)
    return out


def save_plugin(name, manifest):
    """保存/覆盖一个插件清单（写入工作区 .harness/plugins/<name>/plugin.json）。"""
    safe = re.sub(r"[^a-z0-9_-]", "-", str(name).lower())
    d = PLUGIN_DIRS[0] / safe
    d.mkdir(parents=True, exist_ok=True)
    (d / "plugin.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"ok": True, "path": str(d / "plugin.json")}
