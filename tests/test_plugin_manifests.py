# -*- coding: utf-8 -*-
"""两个模型插件清单回归：Trae 并集名单、WorkBuddy 对话模型名单（无图像/视频类）。"""
import json
import pathlib

REPO = pathlib.Path(__file__).resolve().parents[1]


def _models(name):
    doc = json.loads((REPO / ".harness" / "plugins" / name / "plugin.json").read_text(encoding="utf-8"))
    return doc["provider"]["models"]


def test_trae_manifest_is_union_of_verified_ids():
    rows = _models("trae-dsh")
    ids = [r["id"] for r in rows]
    assert len(ids) == len(set(ids))
    assert len(ids) >= 35  # 实时目录约 38 个（solo.trae.cn /models 去重快照）
    for expected in ("deepseek-v4.1-flash", "DeepSeek-V4-Pro-Official", "glm-5.4", "kimi-k3",
                     "DeepSeek-V4-Flash-Official", "glm-5.2", "kimi-k2.6", "mimo-v2.6-flash",
                     "glm-5.3", "minimax-m3", "Doubao-Seed-2.1-Pro"):
        assert expected in ids, expected


def test_workbuddy_manifest_chat_models_only():
    rows = _models("workbuddy")
    ids = [r["id"] for r in rows]
    assert len(ids) == len(set(ids))
    assert len(ids) >= 40
    assert "deepseek-v4-flash" in ids and "glm-5.3" in ids
    assert not any("image" in i or i.startswith("kling") for i in ids)
