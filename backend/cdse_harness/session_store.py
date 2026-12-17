# -*- coding: utf-8 -*-
"""前端会话的后端镜像存储（data/sessions.json，原子写入）。

前端会话原本只存 localStorage（~5MB 上限，工具结果一大就静默丢历史）。
现在前端为真源、边写边镜像到后端文件；损坏/缺失时回退空列表，绝不抛到请求层。
只存 {id, title, turns, at} 结构，外层做长度与条数钳制防滥用。
"""
from __future__ import annotations

import json
import pathlib
import tempfile
import threading

REPO = pathlib.Path(__file__).resolve().parents[2]
STORE_PATH = REPO / "data" / "sessions.json"

_LOCK = threading.Lock()
MAX_SESSIONS = 30
MAX_TURNS_PER_SESSION = 200


def _clean(sessions):
    out = []
    for s in (sessions or [])[:MAX_SESSIONS]:
        if not isinstance(s, dict) or not s.get("id"):
            continue
        turns = s.get("turns") if isinstance(s.get("turns"), list) else []
        out.append({
            "id": str(s["id"]),
            "title": str(s.get("title") or "")[:200],
            "turns": turns[:MAX_TURNS_PER_SESSION],
            "at": s.get("at") or 0,
        })
    return out


def load_sessions(path=None):
    p = pathlib.Path(path) if path else STORE_PATH
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001  缺文件/损坏都当空，首次启动走前端迁移
        return []
    return _clean(data if isinstance(data, list) else [])


def save_sessions(sessions, path=None):
    """整表替换保存（前端边写边镜像）；返回保存的条数。原子写入防半截文件。"""
    clean = _clean(sessions)
    p = pathlib.Path(path) if path else STORE_PATH
    p.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(clean, ensure_ascii=False)
    with _LOCK:
        fd, tmp = tempfile.mkstemp(prefix="sessions-", suffix=".tmp", dir=str(p.parent))
        try:
            with open(fd, "w", encoding="utf-8") as f:
                f.write(text)
            pathlib.Path(tmp).replace(p)
        except BaseException:
            try:
                pathlib.Path(tmp).unlink(missing_ok=True)
            except Exception:  # noqa: BLE001
                pass
            raise
    return len(clean)
