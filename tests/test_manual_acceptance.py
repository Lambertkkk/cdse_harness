# -*- coding: utf-8 -*-
"""手册 §15 验收题库（可编码部分）回归测试。

覆盖：高保持率但膜绝对 PLQY 不足 → 不达标；保持率>100% 触发复核标记；
门槛单一来源 thresholds；归一化光谱结果不含 PLQY；缺滤色片拒做整机色域；
未知工具被拒；可选任务信息不再追问（直接跑完并标注缺省）。
"""
import sys
import pathlib
import unittest

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))


def _row(group, q0, q1, nm=530.0, width=25.0, md=-0.08, td=-0.05):
    return {"group": group, "q0": q0, "q1": q1, "nm": nm, "width": width,
            "md": md, "td": td, "kind": "synthetic"}


class TestManualGate(unittest.TestCase):
    def test_high_retention_low_film_plqy_fails_gate(self):
        from cdse_harness import plots
        rows = ([_row("A1", 96, 90.0)] * 3          # 保持率 93.75% 但膜 PLQY 90 < 92
                + [_row("A2", 96, 93.0)] * 3)       # 达标
        summary, front = plots.summarize_screen(rows)
        by = {x["group"]: x for x in summary}
        self.assertEqual(by["A1"]["status"], "fail")
        self.assertFalse(by["A1"]["front"])
        self.assertEqual(by["A2"]["status"], "pass")
        self.assertNotIn("A1", front)

    def test_gate_edges_use_shared_thresholds(self):
        from cdse_harness import plots, thresholds
        rows = [_row("E1", 96, 93.0, nm=thresholds.GREEN_PEAK_MAX_NM)] * 3
        summary, _ = plots.summarize_screen(rows)
        self.assertEqual(summary[0]["status"], "pass")
        rows = [_row("E1", 96, 93.0, nm=thresholds.GREEN_PEAK_MAX_NM + 1)] * 3
        summary, _ = plots.summarize_screen(rows)
        self.assertEqual(summary[0]["status"], "fail")

    def test_retention_over_100_flagged_for_review(self):
        from cdse_harness import plots
        rows = [_row("R1", 50, 55.0)] * 3  # 保持率 110%
        summary, _ = plots.summarize_screen(rows)
        self.assertIn("retention_over_100", summary[0]["review_flags"])


class TestManualFailSafes(unittest.TestCase):
    def test_spectra_fit_never_outputs_plqy(self):
        from cdse_harness import spectra
        r = spectra.analyze_spectrum_file(str(REPO / "examples" / "qd_lab" / "PL.csv"))
        blob = str(r).lower()
        self.assertNotIn("plqy", blob)
        self.assertIn("peak_nm", r["fit"])

    def test_gamut_needs_input_without_filters(self):
        from cdse_harness import gamut
        r = gamut.gamut_from_spectra()
        self.assertEqual(r["status"], "needs_input")

    def test_unknown_tool_rejected(self):
        from cdse_harness.service import HarnessService
        svc = HarnessService()
        r = svc.agent.registry.call("no_such_tool_manual_test", {})
        self.assertFalse(r.get("ok"))

    def test_plot_without_data_path_refused(self):
        """不再用教学合成数据兜底：非 Brus 图缺文件必须明确报错（needs_input）。"""
        from cdse_harness.service import HarnessService
        svc = HarnessService()
        with self.assertRaises(ValueError) as cm:
            svc._plot_data("spectra_overlay", path=None)
        self.assertIn("needs_input", str(cm.exception))

    def test_discovery_render_is_human_readable(self):
        """配体发现文本不得摊裸 SMILES / 本机绝对路径；结论词须中文可读（截图问题回归）。"""
        from cdse_harness.service import HarnessService
        svc = HarnessService()
        r = {"campaign_id": "DTEST", "mode": "offline", "matrix": "COC",
             "n_evaluated": 12, "n_rejected": 0, "elapsed_s": 1.61,
             "objective": {"label": "启发式相容性代理分数（非结合能、非实测）"},
             "candidates": [
                 {"smiles": "CCCCCCCCC=CCCCCCCCC(=O)O", "name": "OA", "score": 97.0,
                  "grade": "A", "anchor": "carboxyl", "heavy_atoms": 20},
                 {"smiles": "CCCCCCCCCC(=O)O", "score": 97.0, "grade": "A",
                  "anchor": "carboxyl", "heavy_atoms": 12}],
             "principles": [{"id": "P1", "verdict": "insufficient_data", "smarts": "[SX2H]",
                             "p_value": None, "delta": None, "n_with": 1, "n_without": 5}],
             "log": "D:/CdSe/data/discovery_runs/DTEST.jsonl", "warning": "边界文本"}
        txt = svc._render_discovery(r)
        self.assertNotIn("CCCCCCCC", txt)
        self.assertNotIn("D:\\", txt)
        self.assertNotIn("D:/", txt)
        self.assertIn("OA", txt)
        self.assertIn("样本不足", txt)
        self.assertIn("同为 97.0 分", txt)
        self.assertIn("data/discovery_runs/DTEST.jsonl", txt)

    def test_packing_compare_rows_named_and_rendered_readably(self):
        """多配体对比：行内带中文名（不摊裸 SMILES），渲染含极值点名与几何免责。"""
        from cdse_harness import structure3d
        from cdse_harness.service import HarnessService
        r = structure3d.ligand_packing_compare(
            ["CCCCCCCCC=CCCCCCCCC(=O)O", "CCCCCCCCP(=O)(CCCCCCCC)CCCCCCCC"], matrix="COC")
        names = [x.get("name") for x in r["rows"]]
        self.assertTrue(any(names), r["rows"])
        txt = HarnessService()._render_ext("ligand_packing_compare", r)
        self.assertNotIn("CCCCCCCCC", txt)
        self.assertIn("最拥挤", txt)
        self.assertIn("几何覆盖", txt)

    def test_recommend_render_pairwise_delta(self):
        from cdse_harness.service import HarnessService
        res = {"ok": True, "matrix": "COC", "disclaimer": "启发式初筛，非实测。",
               "ranking": [{"candidate": "OA", "score": 97.0, "grade": "A", "rationale": ["头基匹配"]},
                           {"candidate": "OAm", "score": 92.0, "grade": "A", "rationale": ["链长合适"]}]}
        txt = HarnessService()._render_ext("recommend_ligands", res)
        self.assertIn("OA 比 OAm 高 5.0 分", txt)
        self.assertIn("启发式初筛", txt)

    def test_catalog_import_requires_explicit_dir(self):
        """样品导入必须显式给真实数据目录，不默认导教学包。"""
        from cdse_harness.service import HarnessService
        svc = HarnessService()
        r = svc.agent.registry.call("catalog_import_qdlab", {})
        self.assertFalse(r.get("ok"))


class TestDetectGoldenPairs(unittest.TestCase):
    """任务触发回归对：该触发的触发、不该触发的必须走 LLM（防关键词路由退化）。"""

    def test_positive_triggers(self):
        from cdse_harness import tasks
        cases = {
            "绿光做到 530 nm，FWHM≤28 nm，反推配方": ("target_peak", {"target_peak_nm": 530.0}),
            "筛选 COC 用配体：成膜保持率优先": ("ligand_screen", {"matrix": "COC"}),
            "画一张 24 样筛选的帕累托图（过门才进前沿）": ("plot", {"kind": "screen24"}),
            "画 Brus 曲线": ("plot", {"kind": "brus_curve"}),
        }
        for q, (key, slots) in cases.items():
            got_key, got_slots = tasks.detect(q)
            self.assertEqual(got_key, key, q)
            for k, v in slots.items():
                self.assertEqual(got_slots.get(k), v, f"{q} slot {k}")

    def test_negative_does_not_trigger(self):
        from cdse_harness import tasks
        for q in ["介绍一下量子点的基本概念", "你好", "COC 是什么材料", "帮我总结一下这篇论文的结论"]:
            key, _ = tasks.detect(q)
            self.assertIsNone(key, q)

    def test_ligand_screen_deliverable_structure(self):
        """Golden task：配体筛选端到端——实验单须含条件/排序/风险与来源标记。"""
        from cdse_harness import tasks
        from cdse_harness.service import HarnessService
        svc = HarnessService()
        st = tasks.new_state("ligand_screen")
        out = tasks.advance(st, "筛选 COC 用配体：成膜保持率优先", svc)
        self.assertEqual(out.get("status"), "done", out.get("error"))
        d = out["deliverable"]
        titles = [s["title"] for s in d["sections"]]
        self.assertTrue(any("排序" in x for x in titles), titles)
        self.assertTrue(any("风险" in x for x in titles), titles)
        src_types = {s.get("type") for s in d.get("sources") or []}
        self.assertIn("heuristic_screening", src_types)


class TestReasoningVisibility(unittest.TestCase):
    def test_reasoning_and_tool_events_are_streamed(self):
        """思维链可见性：reasoning_content 与工具调用都进入事件流（前端时间线数据源）。"""
        from cdse_harness.service import HarnessService
        svc = HarnessService()
        steps = [
            {"content": "我先查一下知识库确认头基。",
             "reasoning_content": "需要比较羧酸与胺头基在 COC 中的结合。",
             "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "kb_search",
                            "arguments": '{"query": "CdSe ligand exchange"}'}}]},
            {"content": "最终回答"},
        ]

        def fake_stream(cfg, messages, tools, events, on_event):  # 测试替身：模拟逐 token emit
            item = steps.pop(0)
            if item.get("reasoning_content"):
                svc._emit(events, "reasoning_delta", on_event=on_event, delta=item["reasoning_content"])  # noqa: SLF001
            if item.get("content"):
                svc._emit(events, "message_delta", on_event=on_event, channel="text", delta=item["content"])  # noqa: SLF001
            return {"choices": [{"message": item}]}

        svc._call_llm_stream = fake_stream  # noqa: SLF001
        events = []
        r = svc._run_llm("配体交换要注意什么", {"model": "test-model"}, [], 0, on_event=events.append)  # noqa: SLF001
        types = [e["type"] for e in events]
        self.assertIn("reasoning_delta", types)
        self.assertIn("tool_call_start", types)
        self.assertIn("tool_call_end", types)
        self.assertEqual(r["answer"], "最终回答")
        self.assertTrue(any("羧酸" in str(e.get("delta") or "") for e in events if e["type"] == "reasoning_delta"))
        # 流式已 emit 过的内容不重复 emit（最终答案的 message_delta 只出现一次）
        final_deltas = [e for e in events if e["type"] == "message_delta" and e.get("delta") == "最终回答"]
        self.assertEqual(len(final_deltas), 1)

    def test_llm_stream_assembles_tool_call_deltas(self):
        """_call_llm_stream 真实解析 SSE：reasoning/content/tool_calls 分片拼装正确。"""
        import json as _json
        from unittest import mock as _mock
        from cdse_harness.service import HarnessService

        class _Headers:
            def get_content_type(self):
                return "text/event-stream"

        class _Resp:
            headers = _Headers()

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

            def __iter__(self):
                frames = [
                    {"choices": [{"delta": {"reasoning_content": "先查"}}]},
                    {"choices": [{"delta": {"content": "好的"}}]},
                    {"choices": [{"delta": {"tool_calls": [
                        {"index": 0, "id": "c9", "function": {"name": "kb_sear", "arguments": ""}}]}}]},
                    {"choices": [{"delta": {"tool_calls": [
                        {"index": 0, "function": {"name": "ch", "arguments": '{"query": "x"}'}}]}}]},
                ]
                for f in frames:
                    yield f"data: {_json.dumps(f)}\n\n".encode()
                yield b"data: [DONE]\n\n"

        svc = HarnessService()
        events = []
        cfg = {"model": "m", "base_url": "http://127.0.0.1:9/v1", "api_key": "t"}
        with _mock.patch("cdse_harness.service.urllib.request.urlopen", return_value=_Resp()):
            data = svc._call_llm_stream(cfg, [], [], events, events.append)  # noqa: SLF001
        msg = data["choices"][0]["message"]
        self.assertEqual(msg["reasoning_content"], "先查")
        self.assertEqual(msg["content"], "好的")
        self.assertEqual(msg["tool_calls"][0]["function"]["name"], "kb_search")
        self.assertIn('"x"', msg["tool_calls"][0]["function"]["arguments"])
        self.assertIn("reasoning_delta", [e["type"] for e in events])


class TestPaperCheckAndKbDedupe(unittest.TestCase):
    def test_paper_check_task_end_to_end(self):
        """Golden task：发论文前自检走确定性任务，产物含四个数字/清单/结论三句话。"""
        from cdse_harness import tasks
        from cdse_harness.service import HarnessService
        svc = HarnessService()
        st = tasks.new_state("paper_check")
        out = tasks.advance(st, "发论文前自检：我的数据够不够发一篇？", svc)
        self.assertEqual(out.get("status"), "done", out.get("error"))
        d = out["deliverable"]
        titles = [s["title"] for s in d["sections"]]
        self.assertTrue(any("四个数字" in x for x in titles), titles)
        self.assertTrue(any("自检清单" in x for x in titles), titles)
        self.assertTrue(any("结论三句话" in x for x in titles), titles)
        self.assertTrue(any("不构成投稿" in c for c in d.get("caveats") or []))

    def test_detect_paper_check_not_hijacking_summary(self):
        from cdse_harness import tasks
        key, _ = tasks.detect("发论文前自检：我的数据够不够发一篇？")
        self.assertEqual(key, "paper_check")
        key2, _ = tasks.detect("帮我总结一下这篇论文的结论")
        self.assertIsNone(key2)

    def test_kb_search_dedupes_same_paper_chunks(self):
        """合并检索：同一论文（同 DOI）最多保留 2 个切片，避免一本书占满结果。"""
        from unittest import mock as _mock
        from cdse_harness.service import HarnessService
        from cdse_harness import paper_kb
        svc = HarnessService()

        def _hit(i):
            return {"id": f"paper:x:p{i}", "title": "Paper X", "doi": "10.1/x",
                    "source_type": "local_paper", "snippet": f"片段{i}"}

        with _mock.patch.object(paper_kb, "search", return_value=[_hit(1), _hit(2), _hit(3), _hit(4)]):
            r = svc._kb_search("某个查询词条", limit=6)  # noqa: SLF001
        pk = [x for x in r["results"] if x.get("source_type") == "local_paper"]
        self.assertEqual(len(pk), 2)


class TestRetrievalImprovements(unittest.TestCase):
    """检索改进回归：同义词扩展、片段最佳窗口、RRF 融合排序、FTS 查询扩展。"""

    def test_chinese_query_expands_to_english_synonyms(self):
        from cdse_harness import kb
        toks = kb.expand_query_tokens("油酸配体交换后 PLQY", kb.tokenize("油酸配体交换后 PLQY"))
        for w in ("oleic", "ligand", "exchange"):
            self.assertIn(w, toks)

    def test_snippet_picks_densest_window(self):
        from cdse_harness.kb import _snippet
        text = ("quantum appears once here. " + "filler words without hits. " * 20
                + "ligand exchange changes quantum yield here.")
        snip = _snippet(text, ["ligand", "exchange", "quantum"])
        self.assertIn("ligand exchange", snip)

    def test_fts_query_includes_synonyms(self):
        from cdse_harness import paper_kb
        q = paper_kb.build_fts_query("油酸配体")
        self.assertIn("oleic*", q)

    def test_rrf_fusion_interleaves_both_sources(self):
        from unittest import mock as _mock
        from cdse_harness.service import HarnessService
        from cdse_harness import paper_kb
        svc = HarnessService()
        bm = {"results": [{"id": "bm1", "source_type": "literature_evidence", "title": "B1"},
                          {"id": "bm2", "source_type": "literature_evidence", "title": "B2"}], "note": ""}
        pk = [{"id": "pk1", "source_type": "local_paper", "title": "P1", "doi": "10.1/p"}]
        with _mock.patch.object(svc.kb(), "search", return_value=bm), \
                _mock.patch.object(paper_kb, "search", return_value=pk):
            r = svc._kb_search("任意查询", limit=6)  # noqa: SLF001
        ids = [x["id"] for x in r["results"]]
        self.assertEqual(ids[:3], ["bm1", "pk1", "bm2"])


class TestPaperValuesAndRefs(unittest.TestCase):
    """按需数值抽取 + 参考文献降权（临时全文库，不依赖本机 941 篇库）。"""

    def _make_db(self, td):
        import tempfile  # noqa: F401  (td 由调用方传入)
        from unittest import mock as _mock
        from cdse_harness import paper_kb
        root = pathlib.Path(td)
        (root / "a.pdf").write_bytes(b"%PDF-fake-values")
        pages = [
            {"page": 1, "text": ("The CdSe/ZnS quantum dots showed a photoluminescence quantum yield of 92%. "
                                 "The film retention reached 96.5% after ligand exchange. "
                                 "Emission peak wavelength was 530 nm with FWHM of 24 nm. " * 4)},
            {"page": 2, "text": ("References\n"
                                 "1. Quantum yield ligand exchange CdSe quantum dots study. J. Phys. Chem. 2020.\n"
                                 "2. Quantum yield ligand exchange retention film quantum dots. 2021.\n" * 3)},
        ]
        db = root / "pk.sqlite3"
        with _mock.patch("cdse_harness.paper_kb.literature.pdf_text", return_value=pages):
            paper_kb.import_papers(root=root, db_path=db)
        return db

    def test_extract_values_with_page_locators(self):
        import tempfile
        from cdse_harness import paper_kb
        with tempfile.TemporaryDirectory() as td:
            db = self._make_db(td)
            r = paper_kb.extract_values("quantum yield ligand exchange retention", limit=10, db_path=db)
            self.assertTrue(r["ok"])
            by_metric = {}
            for rec in r["records"]:
                by_metric.setdefault(rec["metric"], rec)
            self.assertIn("plqy", by_metric)
            self.assertEqual(by_metric["plqy"]["value"], 92.0)
            self.assertEqual(by_metric["plqy"]["page"], 1)
            self.assertEqual(by_metric["plqy"]["kind"], "reported")
            self.assertIn("retention", by_metric)
            self.assertAlmostEqual(by_metric["retention"]["value"], 96.5)
            self.assertIn("fwhm", by_metric)

    def test_reference_chunks_ranked_last_and_not_extracted(self):
        import tempfile
        from cdse_harness import paper_kb
        with tempfile.TemporaryDirectory() as td:
            db = self._make_db(td)
            hits = paper_kb.search("quantum yield ligand exchange", limit=5, db_path=db)
            self.assertTrue(hits)
            self.assertEqual(hits[0]["page"], 1)
            r = paper_kb.extract_values("quantum yield ligand exchange", limit=10, db_path=db)
            self.assertTrue(all(rec["page"] == 1 for rec in r["records"]))

    def test_before_references_truncates(self):
        from cdse_harness.paper_kb import _before_references
        text = "Body text. " * 30 + "\nReferences\n1. Smith 2020 quantum yield."
        cut = _before_references(text)
        self.assertNotIn("Smith", cut)
        self.assertIn("Body text", cut)


class TestOptionalSlotDoesNotBlock(unittest.TestCase):
    def test_brus_plot_runs_without_asking_peak(self):
        from cdse_harness import tasks

        class _Reg:
            def call(self, name, args):
                assert name == "plot_data"
                return {"ok": True, "dir": "data/plots/brus-1", "caption": "Brus 曲线",
                        "files": {"png": "data/plots/brus-1/brus_curve.png",
                                  "svg": "data/plots/brus-1/brus_curve.svg",
                                  "csv": "data/plots/brus-1/brus_curve.csv"},
                        "warnings": []}

        class _Svc:
            class agent:
                registry = _Reg()

        key, slots = tasks.detect("画 Brus 曲线")
        self.assertEqual(key, "plot")
        state = tasks.new_state(key)
        state["slots"].update(slots)
        out = tasks.advance(state, "画 Brus 曲线", _Svc())
        # 旧行为：need_info 追问峰位；新行为：直接 done 并标注可选缺省
        self.assertEqual(out["status"], "done")
        caveats = out["deliverable"].get("caveats") or []
        self.assertTrue(any("可选信息未提供" in c for c in caveats), caveats)


if __name__ == "__main__":
    unittest.main()
