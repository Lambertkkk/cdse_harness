# -*- coding: utf-8 -*-
"""证据源回归：默认必须走知识库（禁止 sample_evidence 演示子集默认），显式 rows 才走旧 CSV 索引。"""
import sys
import pathlib

import pytest

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

from cdse_harness import evidence  # noqa: E402


@pytest.fixture(autouse=True)
def _no_env_csv(monkeypatch):
    monkeypatch.delenv("QD_EVIDENCE_CSV", raising=False)


def test_default_search_uses_knowledge_base():
    out = evidence.search_evidence("油酸 COC 相容性", limit=5)
    assert out["source_csv"] == "knowledge_base"
    assert out["results"], "知识库应有油酸/COC 相关条目"
    assert all(r["source_type"] != "sample_evidence" for r in out["results"])
    assert all(r["title"] for r in out["results"])


def test_explicit_rows_still_use_legacy_index():
    rows = [{"title": "CdSe ligand exchange study", "abstract": "ligand exchange changes PLQY",
             "doi": "10.0000/x", "paper_id": "p1", "year": "2024", "venue": "TestJ"}]
    out = evidence.search_evidence("ligand exchange", rows=rows, limit=5)
    assert out["source_csv"] == "(in-memory)"
    assert out["results"] and out["results"][0]["doi"] == "10.0000/x"


def test_data_files_mark_examples_synthetic(monkeypatch):
    # 隔离根目录只看标记逻辑（完整扫描时示例文件可能被 150 条上限挤掉，与标记无关）
    from cdse_harness import ml
    monkeypatch.setattr(ml, "ALLOWED_ROOTS", [REPO / "examples"])
    files = ml.list_data_files()["files"]
    examples = [f for f in files if "/examples/" in f["path"].replace("\\", "/")]
    assert examples, "examples/ 数据应仍可列出"
    assert all(f.get("synthetic") for f in examples)
