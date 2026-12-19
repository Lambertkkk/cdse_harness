# -*- coding: utf-8 -*-
"""WorkBuddy 积分桥单元/端点测试：假直连上游回调，不消耗真实积分。"""
import importlib.util
import json
import pathlib
import threading
import urllib.error
import urllib.request

import pytest

REPO = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("workbuddy_bridge", REPO / "scripts" / "workbuddy_bridge.py")
wb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(wb)


def test_ensure_token_creates_and_reuses(tmp_path):
    p = tmp_path / "tok"
    t1 = wb.ensure_token(p)
    assert t1 and wb.ensure_token(p) == t1


@pytest.fixture()
def bridge_server(monkeypatch):
    calls = {}

    def fake_upstream(messages, model, tools=None, temperature=None, max_tokens=None):
        calls["messages"] = messages
        calls["model"] = model
        calls["tools"] = tools
        return {"id": "chatcmpl-test", "object": "chat.completion", "model": model,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "收到"},
                             "finish_reason": "stop"}]}

    monkeypatch.setattr(wb, "call_upstream_chat", fake_upstream)
    srv = wb.make_server("127.0.0.1", 0, token="test-token")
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


def test_chat_completions_shape(bridge_server):
    port, calls = bridge_server
    status, doc = _req(port, "/v1/chat/completions",
                       {"model": "deepseek-v4-flash", "messages": [{"role": "user", "content": "在吗"}]})
    assert status == 200
    assert doc["choices"][0]["message"]["content"] == "收到"
    assert doc["choices"][0]["message"]["role"] == "assistant"
    assert calls["model"] == "deepseek-v4-flash" and calls["messages"][0]["content"] == "在吗"


def test_wrong_token_rejected(bridge_server):
    port, _ = bridge_server
    status, doc = _req(port, "/v1/chat/completions",
                       {"messages": [{"role": "user", "content": "在吗"}]}, token="wrong")
    assert status == 401 and doc["error"]["code"] == "unauthorized"


def test_models_endpoint(bridge_server):
    port, _ = bridge_server
    status, doc = _req(port, "/v1/models")
    assert status == 200 and doc["object"] == "list"
    assert any(m["id"] == "deepseek-v4-flash" for m in doc["data"])
    # 每条都要有显示名（曾缺 name 字段导致下拉全是小写原始 ID）
    assert all(m.get("name") for m in doc["data"])


def test_llm_error_message_translations():
    import io
    import urllib.error

    from cdse_harness.service import HarnessService

    # 桥没启动 → 给启动命令，不再露原始 URLError
    refused = urllib.error.URLError(ConnectionRefusedError(10061, "actively refused"))
    msg = HarnessService._llm_error_message(refused, {"plugin": "workbuddy", "base_url": "http://127.0.0.1:18765/v1"})
    assert "scripts/workbuddy_bridge.py" in msg and "10061" not in msg
    msg2 = HarnessService._llm_error_message(refused, {"plugin": "trae-dsh", "base_url": "http://127.0.0.1:18766/v1"})
    assert "trae_bridge.py" in msg2

    # 上游 401 → 透传桥的登录指引正文
    body = json.dumps({"error": {"message": "WorkBuddy CLI 未登录，请先 /login"}}).encode()
    http_err = urllib.error.HTTPError("http://127.0.0.1:18765/v1/chat/completions", 401, "Unauthorized", {}, io.BytesIO(body))
    msg3 = HarnessService._llm_error_message(http_err, {"plugin": "workbuddy", "base_url": "http://127.0.0.1:18765/v1"})
    assert "401" in msg3 and "/login" in msg3

    # 502 嵌套 JSON 报错 → 剥出内层信息并附重试提示
    body2 = json.dumps({"error": {"message": '502: {"message":"transport error: TypeError: fetch failed [ECONNRESET]","type":"server"}'}}).encode()
    err502 = urllib.error.HTTPError("http://127.0.0.1:56816/v1/chat/completions", 502, "Bad Gateway", {}, io.BytesIO(body2))
    msg4 = HarnessService._llm_error_message(err502, {"plugin": "trae-dsh", "base_url": "http://127.0.0.1:56816/v1"})
    assert "ECONNRESET" in msg4 and "自动重试" in msg4 and '"message"' not in msg4


def test_call_llm_retries_once_on_transient_502(monkeypatch):
    import io
    import urllib.error

    from cdse_harness.service import HarnessService

    svc = HarnessService()
    calls = {"n": 0}

    def flaky_stream(cfg, messages, tools, events, on_event):
        calls["n"] += 1
        if calls["n"] == 1:
            body = json.dumps({"error": {"message": "transport error: ECONNRESET"}}).encode()
            raise urllib.error.HTTPError(cfg["base_url"], 502, "Bad Gateway", {}, io.BytesIO(body))
        return {"choices": [{"message": {"content": "收到"}}]}

    monkeypatch.setattr(svc, "_call_llm_stream", flaky_stream)
    monkeypatch.setattr("time.sleep", lambda *_a: None)
    cfg = {"plugin": "trae-dsh", "base_url": "http://127.0.0.1:56816/v1", "model": "deepseek-v4.1-flash", "api_key": "x"}
    data, streamed = svc._call_llm_with_retry(cfg, [], [], [], on_event=lambda ev: None)
    assert calls["n"] == 2 and streamed is True
    assert data["choices"][0]["message"]["content"] == "收到"


def test_call_llm_does_not_retry_when_throttled(monkeypatch):
    import io
    import urllib.error

    import pytest

    from cdse_harness.service import HarnessService

    svc = HarnessService()
    calls = {"n": 0}

    def throttled(cfg, messages, tools, events, on_event):
        calls["n"] += 1
        body = json.dumps({"error": {"message": "Trae throttled · Trae code 4011 · rate limit"}}).encode()
        raise urllib.error.HTTPError(cfg["base_url"], 502, "Bad Gateway", {}, io.BytesIO(body))

    monkeypatch.setattr(svc, "_call_llm_stream", throttled)
    cfg = {"plugin": "trae-dsh", "base_url": "http://127.0.0.1:56816/v1", "model": "deepseek-v4.1-flash", "api_key": "x"}
    with pytest.raises(urllib.error.HTTPError):
        svc._call_llm_with_retry(cfg, [], [], [], on_event=lambda ev: None)
    assert calls["n"] == 1  # 限流不再自动重试，避免加重限流


def _spec(*names):
    return [{"type": "function", "function": {"name": n}} for n in names]


def _names(items):
    return {it["function"]["name"] for it in items}


def test_select_tools_by_intent():
    from cdse_harness.service import HarnessService

    spec = _spec("kb_search", "literature_values", "recommend_ligands", "model_train", "model_suggest",
                 "gamut_calculate", "comsol_geom_add_primitive", "plot_data", "spectra_fit")
    # 配体问题：保留配体/知识库组，滤掉建模与 COMSOL
    got = _names(HarnessService._select_tools("筛选 COC 钝化配体并给验证方案", spec))
    assert {"recommend_ligands", "kb_search", "literature_values"} <= got
    assert "model_train" not in got and "comsol_geom_add_primitive" not in got and "gamut_calculate" not in got
    # 建模问题：保留建模组，滤掉色域
    got2 = _names(HarnessService._select_tools("用这个CSV建模并预测下一批实验", spec))
    assert {"model_train", "model_suggest"} <= got2 and "gamut_calculate" not in got2
    # COMSOL 前缀组
    got3 = _names(HarnessService._select_tools("用 COMSOL 做温度场仿真", spec))
    assert "comsol_geom_add_primitive" in got3 and "model_train" not in got3
    # 无意图命中 → 回退全量
    assert len(HarnessService._select_tools("你好", spec)) == len(spec)
