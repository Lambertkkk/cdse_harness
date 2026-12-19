# -*- coding: utf-8 -*-
"""WorkBuddy 积分桥单元/端点测试：假 CLI 回调，不消耗真实积分。"""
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


def test_build_prompt_flattens_and_notes_tools():
    prompt = wb.build_prompt([
        {"role": "system", "content": "你是助手"},
        {"role": "user", "content": "你好"},
        {"role": "assistant", "content": "你好，有什么可以帮你"},
        {"role": "user", "content": [{"type": "text", "text": "继续"}]},
    ], has_tools=True)
    assert "你是助手" in prompt and "助手：你好，有什么可以帮你" in prompt and "继续" in prompt
    assert "不要输出工具调用" in prompt


@pytest.mark.parametrize("raw,expected", [
    ('{"result": "最终答案"}', "最终答案"),
    ('{"data": {"content": "嵌套答案"}}', "嵌套答案"),
    ("纯文本答案", "纯文本答案"),
    ('{"choices": [{"message": {"content": "ok"}}]}', "ok"),
])
def test_parse_cli_output(raw, expected):
    assert wb.parse_cli_output(raw) == expected


def test_ensure_token_creates_and_reuses(tmp_path):
    p = tmp_path / "tok"
    t1 = wb.ensure_token(p)
    assert t1 and wb.ensure_token(p) == t1


@pytest.fixture()
def bridge_server(monkeypatch):
    calls = {}

    def fake_cli(prompt, model):
        calls["prompt"] = prompt
        calls["model"] = model
        return "收到"

    monkeypatch.setattr(wb, "call_workbuddy_cli", fake_cli)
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
    assert calls["model"] == "deepseek-v4-flash" and "在吗" in calls["prompt"]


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


def test_llm_error_message_translations():
    import io
    import urllib.error

    from cdse_harness.service import HarnessService

    # 桥没启动 → 给启动命令，不再露原始 URLError
    refused = urllib.error.URLError(ConnectionRefusedError(10061, "actively refused"))
    msg = HarnessService._llm_error_message(refused, {"plugin": "workbuddy", "base_url": "http://127.0.0.1:18765/v1"})
    assert "scripts/workbuddy_bridge.py" in msg and "10061" not in msg
    msg2 = HarnessService._llm_error_message(refused, {"plugin": "trae-dsh", "base_url": "http://127.0.0.1:56816/plugins/qdagent-trae-bridge/v2/v1"})
    assert "DSH" in msg2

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
