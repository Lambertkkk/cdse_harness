# -*- coding: utf-8 -*-
"""Trae 直连桥单元/端点测试：假上游回调，不消耗真实积分。"""
import importlib.util
import json
import pathlib
import threading
import urllib.error
import urllib.request

import pytest

REPO = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("trae_bridge", REPO / "scripts" / "trae_bridge.py")
tb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tb)


@pytest.fixture()
def bridge_server(monkeypatch):
    calls = {}

    def fake_upstream(messages, model, tools=None, temperature=None, max_tokens=None, function=None):
        calls["model"] = model
        calls["function"] = function
        return {"id": "chatcmpl-test", "object": "chat.completion", "model": model,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "收到"},
                             "finish_reason": "stop"}]}

    monkeypatch.setattr(tb, "call_upstream_chat", fake_upstream)
    monkeypatch.setattr(tb, "list_models", lambda force=False: ([{"id": "glm-5.3", "name": "GLM-5.3"}], {"glm-5.3": "solo_work_remote"}))
    srv = tb.make_server("127.0.0.1", 0, token="test-token")
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield srv.server_address[1], calls
    srv.shutdown()
    srv.server_close()


def _req(port, path, body=None, token="test-token"):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=data, method="POST" if data else "GET",
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=10) as resp:
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode())


def test_chat_shape_and_channel_hint(bridge_server):
    port, calls = bridge_server
    status, doc = _req(port, "/v1/chat/completions",
                       {"model": "glm-5.3", "messages": [{"role": "user", "content": "在吗"}]})
    assert status == 200
    assert doc["choices"][0]["message"]["content"] == "收到"
    assert calls["function"] == "solo_work_remote"


def test_wrong_token_rejected(bridge_server):
    port, _ = bridge_server
    status, doc = _req(port, "/v1/chat/completions",
                       {"messages": [{"role": "user", "content": "在吗"}]}, token="wrong")
    assert status == 401 and doc["error"]["code"] == "unauthorized"


def test_models_endpoint(bridge_server):
    port, _ = bridge_server
    status, doc = _req(port, "/v1/models")
    assert status == 200 and doc["data"][0]["id"] == "glm-5.3"
    assert doc["data"][0].get("name")


def test_fallback_models_from_manifest(monkeypatch):
    def boom():
        raise RuntimeError("offline")
    monkeypatch.setattr(tb, "fetch_remote_catalog", boom)
    tb._CATALOG_CACHE.update({"at": 0.0, "models": None, "channels": {}})
    rows, channels = tb.list_models(force=True)
    assert len(rows) >= 35
    assert any(r["id"] == "deepseek-v4.1-flash" for r in rows)
