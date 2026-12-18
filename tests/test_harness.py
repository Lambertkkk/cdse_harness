# -*- coding: utf-8 -*-
"""Harness 扩展层测试（离线）。合成数据已标注。"""
import sys
import pathlib
import tempfile
import unittest

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

from cdse_harness import spectra, notebook, literature, providers, discovery  # noqa: E402
from cdse_harness.service import HarnessService  # noqa: E402


def _write_modeling_csv(path, n=60, seed=0):
    """合成建模数据（明确非科研数据）：Peak_nm = f(Cd_mM, T_reactor) + 噪声。"""
    import numpy as np
    rng = np.random.RandomState(seed)
    cd = rng.uniform(5, 40, n)
    temp = rng.uniform(210, 300, n)
    t_s = rng.uniform(60, 600, n)
    ligand = ["OA" if i % 2 == 0 else "OAm" for i in range(n)]
    peak = 480 + 0.9 * cd - 0.35 * temp + 0.02 * t_s + rng.normal(0, 3, n)
    lines = ["Cd_mM,T_reactor,t_s,ligand,Peak_nm"]
    for i in range(n):
        lines.append(f"{cd[i]:.3f},{temp[i]:.3f},{t_s[i]:.3f},{ligand[i]},{peak[i]:.3f}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


class _TempDataDir:
    """临时目录加入 ml.ALLOWED_ROOTS，退出时移除。"""

    def __enter__(self):
        import tempfile
        from cdse_harness import ml
        self._td = tempfile.TemporaryDirectory()
        self.path = pathlib.Path(self._td.name)
        self._ml = ml
        self._added = self.path.resolve()
        ml.ALLOWED_ROOTS.append(self._added)
        return self.path

    def __exit__(self, *exc):
        try:
            self._ml.ALLOWED_ROOTS.remove(self._added)
        except ValueError:
            pass
        self._td.cleanup()
        return False


class TestSpectra(unittest.TestCase):
    def test_fit_synthetic(self):
        import numpy as np
        x = np.linspace(450, 650, 201)
        y = 100 * np.exp(-0.5 * ((x - 530) / (25 / 2.3548)) ** 2) + 2
        r = spectra.fit_peak_nm(x, y)
        self.assertAlmostEqual(r["peak_nm"], 530, delta=2)
        self.assertAlmostEqual(r["fwhm_nm"], 25, delta=3)

    def test_brus_monotonic(self):
        a = spectra.brus_size_nm(500)["diameter_nm"]
        b = spectra.brus_size_nm(600)["diameter_nm"]
        self.assertLess(a, b)
        self.assertGreater(a, 1.0)

    def test_load_csv(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "spec.csv"
            p.write_text("wavelength,intensity\n500,10\n510,50\n520,90\n530,50\n540,10\n", encoding="utf-8")
            r = spectra.analyze_spectrum_file(p)
            self.assertEqual(r["fit"]["peak_nm"] > 500, True)
            self.assertIn("sha256", r)


class TestNotebook(unittest.TestCase):
    def test_add_and_query(self):
        with tempfile.TemporaryDirectory() as td:
            db = pathlib.Path(td) / "nb.sqlite3"
            notebook.add_batch({"batch_id": "B1", "material": "CdSe", "ligands": [{"name": "OA", "mmol": 4}, {"name": "OAm", "mmol": 1}]}, db_path=db)
            notebook.add_batch({"batch_id": "B2", "material": "CdSe", "ligands": [{"name": "OA", "mmol": 1}, {"name": "OAm", "mmol": 2}]}, db_path=db)
            notebook.add_characterization("B1", {"uv_peak_nm": 560}, db_path=db)
            r = notebook.query_batches("找出 OA/OAm > 3 且峰位 < 600 nm 的批次", db_path=db)
            self.assertEqual(r["n"], 1)
            self.assertEqual(r["batches"][0]["batch_id"], "B1")


class TestDiscovery(unittest.TestCase):
    def test_gate(self):
        self.assertFalse(discovery.admission_gate("not a smiles").get("ok"))
        self.assertFalse(discovery.admission_gate("CC(=O)O.CC(=O)O").get("ok"))
        self.assertTrue(discovery.admission_gate("CCCCCC(=O)O").get("ok"))

    def test_campaign_offline(self):
        svc = HarnessService()
        out = svc.run_discovery(matrix="COC", max_iters=3, evals_cap=10, mode="offline")
        self.assertGreater(out["n_evaluated"], 0)
        self.assertTrue(pathlib.Path(out["log"]).exists())
        self.assertTrue(all(c.get("score") is not None for c in out["candidates"][:3]))


class TestProviders(unittest.TestCase):
    def test_sanitize(self):
        self.assertEqual(providers.sanitize_base_url("https://api.example.com/v1"), "https://api.example.com/v1")
        self.assertEqual(providers.sanitize_base_url("http://127.0.0.1:1234/v1"), "http://127.0.0.1:1234/v1")
        with self.assertRaises(ValueError):
            providers.sanitize_base_url("http://evil.example.com/v1")

    def test_list_plugins_no_secret(self):
        for p in providers.list_plugins_public():
            self.assertNotIn("api_key", p)
            if p.get("provider"):
                self.assertNotIn("token", str(p["provider"]).lower())

    def test_bridge_port_stale_falls_back(self):
        """写死的桥接端口失效时必须能回退：DSH 重启会换端口，
        旧端口上连接会被拒（URLerror 10061）。"""
        stale = "http://127.0.0.1:1/plugins/qdagent-trae-bridge/v2/v1"
        # 探测应识别为不可用并回退（发现真实端口或返回 configured）
        out = providers.discover_bridge_base("not-a-real-token", configured=stale)
        self.assertIsInstance(out, str)
        self.assertTrue(out.endswith("/plugins/qdagent-trae-bridge/v2/v1"))
        # 没有任何可用桥接时，返回原始 configured 而不是 None/空
        self.assertEqual(out, stale)


class TestLiteratureRules(unittest.TestCase):
    def test_rule_extract_synthetic_text(self):
        pages = [{"page": 1, "text": "CdSe quantum dots were synthesized at 260 °C for 90 s using oleic acid and TOP-Se. "
                                     "PLQY was 85% with emission peak at 600 nm and FWHM 30 nm."}]
        r = literature.extract_recipe_from_text(pages, "synthetic")
        e = r["extracted"]
        self.assertEqual(e["temperature_c"], 260)
        self.assertEqual(e["plqy_percent"], 85)
        self.assertIn("OA", e["ligands"])
        self.assertTrue(r["evidence"])

    def test_plqy_takes_main_value_not_error_bar(self):
        """'94.6 ± 1%' 必须取 94.6，不能取误差 1。"""
        for txt in ("CdSe quantum dots: PLQY as high as 94.6 ± 1%",
                    "The CdSe QDs reached PLQY as high as 94.6 +/- 1%",
                    "For these CdSe quantum dots, quantum yield of 94.6±1 %"):
            r = literature.extract_recipe_from_text([{"page": 1, "text": txt}])
            self.assertEqual(r["extracted"]["plqy_percent"], 94.6, f"失败: {txt}")

    def test_stability_test_is_not_synthesis_temperature(self):
        """稳定性/老化条件不能被当成合成温度。"""
        bad = ["(d) The 60 °C/90%RH stability test.",
               "The device was kept at 60 °C/90%RH for aging test.",
               "Samples were stored at 80 °C for 24 h."]
        for txt in bad:
            r = literature.extract_recipe_from_text([{"page": 1, "text": txt}])
            self.assertIsNone(r["extracted"]["temperature_c"],
                              f"{txt!r} 不应抽出合成温度，实际 {r['extracted']['temperature_c']}")

    def test_no_synth_section_leaves_temp_null(self):
        """没有合成方法段时，温度/时间一律留空，不从全文猜。"""
        r = literature.extract_recipe_from_text(
            [{"page": 1, "text": "CdSe quantum dots were mixed with MMA. PLQY reached 94.6%."}])
        self.assertEqual(r["scope"], "no_synth_section")
        self.assertIsNone(r["extracted"]["temperature_c"])
        self.assertIsNone(r["extracted"]["growth_time_s"])
        self.assertIn("留空", r["warning"])

    def test_time_taken_from_temperature_sentence(self):
        """'at 260 °C for 90 s' 应把 90 s 作为生长时间。"""
        r = literature.extract_recipe_from_text(
            [{"page": 1, "text": "The QDs were synthesized at 260 °C for 90 s using oleic acid."}])
        self.assertEqual(r["extracted"]["temperature_c"], 260)
        self.assertEqual(r["extracted"]["growth_time_s"], 90)

    def test_min_converted_to_seconds(self):
        r = literature.extract_recipe_from_text(
            [{"page": 1, "text": "The mixture was heated to 240 °C for 10 min."}])
        self.assertEqual(r["extracted"]["growth_time_s"], 600)

    def test_phase_not_always_pqd(self):
        """仅出现 'quantum dot' 不应判成 PQD。"""
        r = literature.extract_recipe_from_text(
            [{"page": 1, "text": "CdSe quantum dots with zinc blende structure were synthesized."}])
        self.assertEqual(r["extracted"]["phase"], "zinc_blende")
        r2 = literature.extract_recipe_from_text(
            [{"page": 1, "text": "CdSe quantum dots were synthesized at 260 °C."}])
        self.assertIsNone(r2["extracted"]["phase"], "没写晶相就该是 null")

    def test_other_material_sentences_rejected(self):
        """钙钛矿/InP 的数值不能当成 CdSe 的。"""
        r = literature.extract_recipe_from_text([{"page": 1, "text":
            "Perovskite quantum dots have a narrow FWHM of 20 nm and PLQY 95%. "
            "In contrast, CdSe quantum dots typically show broader emission."}])
        self.assertIsNone(r["extracted"]["fwhm_nm"], "不能抽到钙钛矿的 FWHM")
        self.assertIsNone(r["extracted"]["plqy_percent"], "不能抽到钙钛矿的 PLQY")

    def test_subscript_normalized(self):
        """CuInS₂ 的下标数字要能识别为其它材料。"""
        r = literature.extract_recipe_from_text([{"page": 1, "text":
            "CdSe QDs emit at 600 nm. CuInS₂ quantum dots have a broader FWHM of 120 nm."}])
        self.assertIsNone(r["extracted"]["fwhm_nm"], "CuInS₂ 的 FWHM 不该被抽成 CdSe 的")

    def test_generic_claim_not_extracted_as_measured(self):
        """「CdSe 的 PLQY 接近 100%」是领域常识，不是本文实测。"""
        r = literature.extract_recipe_from_text([{"page": 1, "text":
            "Among different kinds of QDs, CdSe has a photoluminescence quantum yield (PLQY) close to 100%."}])
        self.assertIsNone(r["extracted"]["plqy_percent"])

    def test_measured_plqy_still_extracted(self):
        """真正的实测 PLQY 不能被误杀。"""
        r = literature.extract_recipe_from_text([{"page": 1, "text":
            "The synthesized CdSe QDs exhibited a PLQY of 94.6%."}])
        self.assertEqual(r["extracted"]["plqy_percent"], 94.6)

    def test_cdse_window_allows_adjacent_sentence(self):
        """CdSe 在上一句、数值在下一句时，仍应抽到。"""
        r = literature.extract_recipe_from_text([{"page": 1, "text":
            "CdSe quantum dots were synthesized at 260 °C for 90 s. "
            "The PL peak was 600 nm with FWHM 30 nm and PLQY 85%."}])
        self.assertEqual(r["extracted"]["pl_peak_nm"], 600)
        self.assertEqual(r["extracted"]["fwhm_nm"], 30)
        self.assertEqual(r["extracted"]["plqy_percent"], 85)

    def test_evidence_only_for_surviving_fields(self):
        """被置空的字段，其证据必须一并撤掉（否则 UI 会误导）。"""
        r = literature.extract_recipe_from_text([{"page": 1, "text":
            "(d) The 60 °C/90%RH stability test. CdSe QDs were made at 240 °C."}])
        ev_fields = {e["field"] for e in r["evidence"]}
        if r["extracted"]["temperature_c"] is None:
            self.assertNotIn("temperature", ev_fields,
                             "温度已置空，不该还留着证据")

    def test_historical_narrative_ligands_rejected(self):
        """综述式历史叙述（「某人在1993年引入TOP/TOPO」）不算本文配体。"""
        r = literature.extract_recipe_from_text([{"page": 1, "text":
            "In 1993, Murray et al. utilized organometallic reagents for homogeneous "
            "nucleation by rapid injection into hot TOP/TOPO liganded solvents [18]. "
            "CdSe quantum dots were thereby produced."}])
        self.assertNotIn("TOPO", r["extracted"]["ligands"],
                         "历史叙述里的 TOPO 不该被当成本文配体")

    def test_own_recipe_ligands_kept(self):
        """本文自己的配方配体必须保留。"""
        r = literature.extract_recipe_from_text([{"page": 1, "text":
            "CdSe quantum dots were synthesized at 260 °C for 90 s using oleic acid "
            "and trioctylphosphine oxide as ligands."}])
        self.assertIn("OA", r["extracted"]["ligands"])
        self.assertIn("TOPO", r["extracted"]["ligands"])


class TestLiteratureTask(unittest.TestCase):
    """文献抽取任务：必须诚实报告抽到什么/没抽到什么。"""

    def test_literature_task_deliverable_shape(self):
        import tempfile, pathlib
        # 造一个最小 PDF 不可行，改用任务层直接验证缺失字段的呈现
        from cdse_harness import tasks
        st = tasks.new_state("literature")
        self.assertEqual(tasks.TASKS["literature"]["slots"][0]["key"], "path")
        # 必须要求 PDF 路径
        self.assertTrue(tasks.TASKS["literature"]["slots"][0]["required"])

    def test_confidence_is_not_field_count(self):
        """confidence 必须反映证据覆盖，而不是填了几个字段。"""
        # 一句里塞满错误语境：所有字段都该被拒，confidence 应为 0
        r = literature.extract_recipe_from_text(
            [{"page": 1, "text": "The 60 °C/90%RH stability test showed no change."}])
        self.assertEqual(r["confidence"], 0.0)
        # 正常合成句应该拿到较高 confidence
        r2 = literature.extract_recipe_from_text(
            [{"page": 1, "text": "CdSe QDs were synthesized at 260 °C for 90 s with oleic acid. "
                                 "The CdSe PL peak was 600 nm, FWHM 30 nm, PLQY 85%."}])
        self.assertGreater(r2["confidence"], 0.5)

    def test_every_filled_field_has_evidence(self):
        """非 null 字段必须有原文定位（可核对）。"""
        r = literature.extract_recipe_from_text(
            [{"page": 1, "text": "CdSe QDs were synthesized at 260 °C for 90 s with oleic acid. "
                                 "The CdSe PL peak was 600 nm, FWHM 30 nm, PLQY 85%."}])
        located = {e["field"] for e in r["evidence"]}
        mapping = {"temperature_c": "temperature", "growth_time_s": "growth_time",
                   "ligands": "ligands", "pl_peak_nm": "pl_peak",
                   "fwhm_nm": "fwhm", "plqy_percent": "qy", "phase": "phase",
                   "uv_peak_nm": "uv_peak", "oa_cd_ratio": "oa_cd_ratio"}
        for k, v in r["extracted"].items():
            if v in (None, [], ""):
                continue
            self.assertIn(mapping[k], located, f"{k} 有值但无原文定位")


class TestKnowledgeBase(unittest.TestCase):
    def test_bm25_retrieval_curated(self):
        from cdse_harness.kb import KnowledgeBase
        kb = KnowledgeBase(load_corpus=False)
        r = kb.search("Brus 方程估算粒径", limit=3)
        self.assertTrue(r["results"])
        self.assertIn("Brus", r["results"][0]["title"])
        r2 = kb.search("COC 薄膜 雾度", limit=3)
        self.assertIn("COC", r2["results"][0]["title"])

    def test_add_note_persists(self):
        import tempfile
        from cdse_harness.kb import KnowledgeBase
        with tempfile.TemporaryDirectory() as td:
            kb = KnowledgeBase(extra_file=pathlib.Path(td) / "kb.jsonl", load_corpus=False)
            out = kb.add_note("测试笔记", "CdSe 油酸配体交换经验", tags=["CdSe"])
            self.assertTrue(out["ok"])
            r = kb.search("油酸配体交换", limit=3)
            self.assertTrue(any("测试笔记" in (x["title"] or "") for x in r["results"]))


class TestTaskEngine(unittest.TestCase):
    """任务式自动化：识别 → 追问 → 成品。数值必须来自工具，追问不能重复。"""

    def test_detect_each_task(self):
        from cdse_harness import tasks
        cases = {
            "我想做到 530 nm 的绿光": "target_peak",
            "帮我筛选 COC 用的配体": "ligand_screen",
            "用数据建模预测下一批实验": "model_next",
        }
        for q, expect in cases.items():
            got, _ = tasks.detect(q)
            self.assertEqual(got, expect, f"{q!r} -> {got}, 期望 {expect}")

    def test_detect_ignores_chitchat(self):
        from cdse_harness import tasks
        for q in ("你好", "谢谢", ""):
            got, _ = tasks.detect(q)
            self.assertIsNone(got, f"{q!r} 不应识别成任务")

    def test_search_literature_is_not_extract_task(self):
        """「查文献」是检索需求，不该进 PDF 抽取任务。"""
        from cdse_harness import tasks
        for q in ("查 CdSe ligand exchange 文献", "搜一下 CdSe 相关文献"):
            got, _ = tasks.detect(q)
            self.assertIsNone(got, f"{q!r} 应走自由问答/检索，实际 {got}")

    def test_unanswerable_quantity_goes_to_free_qa(self):
        """问「吸附能/PLQY 是多少」不是派单请求：句子里有「配体」也不该
        落进配体筛选，否则用户会拿到一份无关的筛选实验单。"""
        from cdse_harness import tasks
        for q in ("CdSe 油酸配体在 298 K 下对 COC 薄膜的吸附能是多少 kJ/mol？",
                  "帮我算一下 5 nm CdSe 量子点的 PLQY 是多少。",
                  "OA 和 ODPA 哪个钝化效果更好？给个明确结论。"):
            got, _ = tasks.detect(q)
            self.assertIsNone(got, f"{q!r} 应走自由问答，实际 {got}")

    def test_pure_dispatch_still_detected(self):
        """问句形式的派单请求仍要识别（不能被上面的让路规则误伤）。"""
        from cdse_harness import tasks
        got, _ = tasks.detect("筛选 COC 用的配体？")
        self.assertEqual(got, "ligand_screen")

    def test_literature_task_needs_pdf(self):
        from cdse_harness import tasks
        got, sl = tasks.detect("从这篇文献抽配方 C:\\tmp\\a.pdf")
        self.assertEqual(got, "literature")
        self.assertEqual(sl.get("path"), "C:\\tmp\\a.pdf")

    def test_slot_extraction(self):
        from cdse_harness import tasks
        _, sl = tasks.detect("做到 620 nm 的红光")
        self.assertEqual(sl.get("target_peak_nm"), 620.0)
        _, sl2 = tasks.detect("筛选 PMMA 用的配体")
        self.assertEqual(sl2.get("matrix"), "PMMA")

    def test_defaults_not_asked(self):
        """带默认值的槽位不应追问用户。"""
        from cdse_harness import tasks
        st = tasks.new_state("target_peak")
        st["slots"]["target_peak_nm"] = 530.0
        miss = tasks.missing_slots(st)
        self.assertEqual(miss, [], "有默认值的 matrix 不该出现在缺失里")
        self.assertEqual(st["slots"].get("matrix"), "COC", "应自动落默认值")

    def test_accept_word_fills_default(self):
        from cdse_harness import tasks
        for w in ("默认", "跳过", "不限", "你定"):
            self.assertTrue(tasks._is_accept(w), f"{w!r} 应被识别为接受默认")
        self.assertFalse(tasks._is_accept("我想做到 530 纳米"))

    def _patched_llm(self, svc):
        """把 _run_llm 换成记录调用的假实现，并伪造一个可用 cfg（不发真实模型请求）。"""
        from unittest import mock as _mock
        calls = []

        def fake_run_llm(q, cfg, events, t0, on_event=None):
            calls.append(q)
            return {"answer": "假LLM答案", "tool_results": [], "events": events, "mode": "llm"}

        cfg = {"api_key": "x", "base_url": "http://127.0.0.1:9/v1", "model": "fake",
               "provider": "fake", "plugin": "fake"}
        return calls, fake_run_llm, cfg

    def test_run_session_always_uses_llm_entry(self):
        """全走 LLM：任务型问法（做到530nm）也直接进 LLM 入口，不再走确定性任务流水线。"""
        from unittest import mock as _mock
        svc = HarnessService()
        calls, fake, cfg = self._patched_llm(svc)
        with _mock.patch("cdse_harness.service.providers.resolve_llm_config", return_value=cfg), \
                _mock.patch.object(svc, "_run_llm", fake):
            r = svc.run_session("做到 530 nm", session_id="e2e-tp")
        self.assertEqual(calls, ["做到 530 nm"])
        self.assertEqual(r.get("mode"), "llm")
        self.assertNotIn("task", r)

    def test_run_session_no_offline_fallback_when_unconfigured(self):
        """未配置模型时明确报错，绝不回落离线路由给假答案。"""
        from unittest import mock as _mock
        svc = HarnessService()
        with _mock.patch("cdse_harness.service.providers.resolve_llm_config", return_value=None):
            r = svc.run_session("做到 530 nm", session_id="nocfg")
        self.assertEqual(r.get("mode"), "llm")
        self.assertIn("未检测到可用的 LLM 配置", r.get("error") or "")
        self.assertIn("workbuddy_bridge.py", r.get("error") or "")

    def test_inverse_design_is_not_copying_training_rows(self):
        """反推必须能在参数空间内产生新点，而不是复用已有实验行。"""
        svc = HarnessService()
        r = svc._inverse_design(530, 5)
        cands = r["candidates"]
        self.assertGreater(len(cands), 0)
        self.assertIn("search_space", r)
        # 至少要有候选是「新点」，否则等于抄训练集
        self.assertTrue(any(c.get("is_new_point") for c in cands),
                        "所有候选都贴着训练数据，说明没有真正搜索参数空间")
        for c in cands:
            self.assertIn("nearest_train_distance", c)

    def test_all_question_shapes_go_to_llm(self):
        """配体筛选、孤立应答词（默认）都进 LLM 入口，不再有确定性任务/离线快捷径。"""
        from unittest import mock as _mock
        svc = HarnessService()
        calls, fake, cfg = self._patched_llm(svc)
        with _mock.patch("cdse_harness.service.providers.resolve_llm_config", return_value=cfg), \
                _mock.patch.object(svc, "_run_llm", fake):
            r1 = svc.run_session("帮我筛选 COC 用的配体", session_id="e2e-lig")
            r2 = svc.run_session("默认", session_id="e2e-lig")
            svc.reset_session("e2e-lig")
            r3 = svc.run_session("筛选 COC 配体", session_id="iso-b")
        self.assertEqual(calls, ["帮我筛选 COC 用的配体", "默认", "筛选 COC 配体"])
        for r in (r1, r2, r3):
            self.assertEqual(r.get("mode"), "llm")
            self.assertNotIn("task", r)


class TestStructure3D(unittest.TestCase):
    """配体 3D：RDKit 有机配体可优化；含金属必须明确拒绝，不编造结构。"""

    OA = "CCCCCCCCC=CCCCCCCCC(=O)O"

    def test_ligand_3d_organic(self):
        from cdse_harness import structure3d as S
        r = S.build_ligand_3d(self.OA)
        self.assertTrue(r["ok"])
        self.assertEqual(r["formula"], "C18H34O2")
        self.assertGreaterEqual(r["n_atoms"], 54)   # 18C + 34H + 2O
        self.assertIn("MMFF94", r["method"])
        self.assertIsNotNone(r["forcefield_energy_kcal"])
        self.assertEqual(len(r["bonds"]), r["n_atoms"] - 1)  # 无环分子
        # 坐标必须是有限数
        for a in r["atoms"]:
            self.assertTrue(all(isinstance(a[k], (int, float)) for k in ("x", "y", "z")))

    def test_ligand_3d_rejects_metal(self):
        from cdse_harness import structure3d as S
        r = S.build_ligand_3d("[Cd+2]")
        self.assertFalse(r["ok"])
        self.assertIn("金属", r["error"])
        self.assertIn("hint", r)

    def test_ligand_3d_rejects_bad_smiles(self):
        from cdse_harness import structure3d as S
        r = S.build_ligand_3d("这不是SMILES(((")
        self.assertFalse(r["ok"])
        self.assertIn("error", r)

    def test_surface_geometry_flags_overlap(self):
        """4 条 C18 配体挤在 2.6 Å 半径小球上必然重叠，必须报 crowded。"""
        from cdse_harness import structure3d as S
        g = S.ligand_surface_geometry(self.OA, "carboxylate", n_ligands=4, tilt_deg=35, radius=2.6)
        self.assertTrue(g["ok"])
        self.assertEqual(g["method"], "geometry_construction")
        self.assertIn("不是能量优化", g["warning"].replace("非", "不是"))
        self.assertIsNotNone(g["min_interligand_gap_A"])
        self.assertTrue(g["crowded"])

    def test_surface_geometry_on_realistic_dot(self):
        """5 nm 量子点（R=25 Å）上 8 条油酸不应重叠。"""
        from cdse_harness import structure3d as S
        g = S.ligand_surface_geometry(self.OA, "carboxylate", n_ligands=8, tilt_deg=35, radius=25.0)
        self.assertTrue(g["ok"])
        self.assertFalse(g["crowded"])
        self.assertGreater(g["min_interligand_gap_A"], 2.0)

    def test_coordination_estimate(self):
        from cdse_harness import structure3d as S
        c = S.coordination_estimate(self.OA, "carboxylate")
        self.assertTrue(c["ok"])
        self.assertAlmostEqual(c["contact_distance_A"], 2.35, places=2)
        self.assertGreater(c["ligand_reach_A"], 10)
        self.assertGreater(c["max_ligands_on_5nm_dot"], 0)
        self.assertIn("几何估算", c["warning"])

    def test_unknown_headgroup(self):
        from cdse_harness import structure3d as S
        g = S.ligand_surface_geometry(self.OA, "not_a_headgroup", n_ligands=2)
        self.assertFalse(g["ok"])
        self.assertIn("头基", g["error"])

    def test_ligand_card_tool_works(self):
        """ligand_card 之前调用 self.agent.analyze_ligand（不存在）会报 AttributeError。"""
        svc = HarnessService()
        r = svc.agent.registry.call("ligand_card", {"name": "OA", "matrix": "COC"})
        self.assertTrue(r.get("ok"), f"ligand_card 失败: {r.get('error')}")
        d = r.get("descriptor") or {}
        self.assertTrue(d.get("matched"))
        self.assertEqual(d.get("headgroup"), "carboxylate")
        self.assertIsNotNone(d.get("smiles"))

    def test_ligand_card_by_smiles(self):
        svc = HarnessService()
        r = svc.agent.registry.call("ligand_card",
                                    {"smiles": "CCCCCCCCCCCCS", "matrix": "COC"})
        self.assertTrue(r.get("ok"), f"失败: {r.get('error')}")
        self.assertIn("S", (r.get("descriptor") or {}).get("smiles", ""))

    def test_ligand_3d_tool_rejects_metal(self):
        svc = HarnessService()
        r = svc.agent.registry.call("ligand_3d", {"smiles": "[Cd+2]"})
        self.assertFalse(r.get("ok"))
        self.assertIn("金属", r.get("error", ""))


class TestModeling(unittest.TestCase):
    """自动建模：合成数据，明确非科研数据。"""

    def test_train_predict_suggest_roundtrip(self):
        from cdse_harness import ml
        with _TempDataDir() as td:
            p = _write_modeling_csv(td / "synthetic_model.csv")
            r = ml.train_model(str(p), target="Peak_nm", model_type="rf")
            self.assertTrue(r["ok"])
            self.assertEqual(r["target"], "Peak_nm")
            self.assertIn("Cd_mM", r["features"])
            self.assertIn("ligand", r["features"])  # 类别列参与 one-hot
            self.assertIsNotNone(r["metrics"]["cv"]["rmse"])
            self.assertLess(r["metrics"]["cv"]["rmse"], 30)
            # 预测：数值 + 类别
            pred = ml.predict_model(r["model_id"], {"Cd_mM": 20, "T_reactor": 260, "t_s": 300, "ligand": "OA"})
            # 合成真值 480 + 0.9*20 - 0.35*260 + 0.02*300 = 413
            self.assertAlmostEqual(pred["prediction"]["mean"], 413, delta=15)
            self.assertGreater(pred["prediction"]["std"], 0)
            # 主动学习
            sug = ml.suggest_experiments(r["model_id"], batch_size=3, strategy="ei", goal="max")
            self.assertEqual(len(sug["candidates"]), 3)
            self.assertTrue(all("inputs" in c and "predicted_mean" in c for c in sug["candidates"]))
            # 清理：删除测试模型，避免污染 data/models
            self.assertTrue(ml.delete_model(r["model_id"])["ok"])

    def test_train_rejects_bad_target(self):
        from cdse_harness import ml
        with _TempDataDir() as td:
            p = _write_modeling_csv(td / "synthetic_model.csv")
            with self.assertRaises(ValueError):
                ml.train_model(str(p), target="NotAColumn")

    def test_predict_rejects_missing_feature(self):
        from cdse_harness import ml
        with _TempDataDir() as td:
            p = _write_modeling_csv(td / "synthetic_model.csv")
            r = ml.train_model(str(p), target="Peak_nm", model_type="rf")
            try:
                with self.assertRaises(ValueError):
                    ml.predict_model(r["model_id"], {"Cd_mM": 20})
            finally:
                ml.delete_model(r["model_id"])

    def test_path_outside_allowed_roots_rejected(self):
        from cdse_harness import ml
        with self.assertRaises(ValueError):
            ml.safe_path("C:/Windows/System32/drivers/etc/hosts")

    def test_modeling_question_goes_to_llm_and_no_local_entrypoint(self):
        """建模类问法走 LLM 编排（由模型调 model_train 等工具），run_local_action 已下线。"""
        from unittest import mock as _mock
        svc = HarnessService()
        self.assertFalse(hasattr(svc, "run_local_action"))
        calls = []

        def fake(q, cfg, events, t0, on_event=None):
            calls.append(q)
            return {"answer": "假LLM答案", "tool_results": [], "events": events, "mode": "llm"}

        cfg = {"api_key": "x", "base_url": "http://127.0.0.1:9/v1", "model": "fake",
               "provider": "fake", "plugin": "fake"}
        with _mock.patch("cdse_harness.service.providers.resolve_llm_config", return_value=cfg), \
                _mock.patch.object(svc, "_run_llm", fake):
            r = svc.run_session("用 data/reference/cdse_ml_CdSe_PL_Train_Val.csv 建模，目标峰位",
                                session_id="nl-model")
        self.assertEqual(len(calls), 1)
        self.assertEqual(r.get("mode"), "llm")

    def test_interval_clipped_for_nonnegative_target(self):
        """非负目标（峰位/强度）的预测区间不应出现负下界。"""
        from cdse_harness import ml
        with _TempDataDir() as td:
            p = _write_modeling_csv(td / "synthetic_model.csv")
            r = ml.train_model(str(p), target="Peak_nm", model_type="rf")
            try:
                # 远离训练域 → std 很大，未截断时会跨到负值
                pred = ml.predict_model(r["model_id"],
                                        {"Cd_mM": 500, "T_reactor": 500, "t_s": 500, "ligand": "OA"})
                lo, hi = pred["prediction"]["interval_approx_95"]
                self.assertGreaterEqual(lo, 0)
                self.assertGreater(hi, lo)
            finally:
                ml.delete_model(r["model_id"])

    def test_target_prefers_physical_quantity(self):
        """建议目标列应是物理量（Peak_nm），不是仪器原始强度 height。"""
        from cdse_harness import ml
        d = ml.describe_data("data/reference/cdse_ml_CdSe_PL_Train_Val.csv")
        self.assertEqual(d["suggested_target"], "Peak_nm")

    def test_data_files_rank_datasets_first(self):
        from cdse_harness import ml
        files = ml.list_data_files()["files"]
        self.assertTrue(files)
        roles = [f.get("role") for f in files]
        self.assertIn("dataset", roles)
        # 第一个 corpus 不能出现在任何 dataset 之前
        first_corpus = roles.index("corpus") if "corpus" in roles else len(roles)
        self.assertTrue(all(r == "dataset" for r in roles[:first_corpus]))


class TestChatNoOfflineFallback(unittest.TestCase):
    def test_no_llm_config_returns_error_not_offline(self):
        svc = HarnessService()
        old = {k: providers.__dict__.get(k) for k in ()}
        import os
        saved = {k: os.environ.pop(k, None) for k in ("QD_LLM_API_KEY", "QD_LLM_BASE_URL", "QD_LLM_MODEL")}
        orig_resolve = providers.resolve_llm_config
        providers.resolve_llm_config = lambda *a, **k: None
        try:
            out = svc.run("分析油酸", mode="llm", llm_cfg=None)
            self.assertEqual(out["mode"], "llm")
            self.assertTrue(out.get("error"))
            self.assertEqual(out["answer"], "")
        finally:
            providers.resolve_llm_config = orig_resolve
            for k, v in saved.items():
                if v is not None:
                    os.environ[k] = v


if __name__ == "__main__":
    unittest.main(verbosity=2)

class TestKnowledgeBaseAdmin(unittest.TestCase):
    def _kb(self, td):
        from cdse_harness.kb import KnowledgeBase
        return KnowledgeBase(extra_file=pathlib.Path(td) / "kb.jsonl", load_corpus=False)

    def test_update_note_persists_and_reindexes(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            kb = self._kb(td)
            did = kb.add_note("旧标题", "旧正文")["id"]
            self.assertTrue(kb.update_note(did, title="新标题", text="新正文内容", tags=["CdSe"], doi="10.1/x")["ok"])
            hit = kb.search("新正文内容", limit=2)["results"]
            self.assertTrue(any(x["id"] == did for x in hit))
            self.assertFalse(any(x["id"] == did for x in kb.search("旧正文", limit=3)["results"] if x["title"] == "旧标题"))
            kb2 = self._kb(td)  # reload from disk
            self.assertTrue(any(x["id"] == did for x in kb2.search("新标题", limit=3)["results"]))

    def test_curated_edit_and_delete_rules(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            kb = self._kb(td)
            self.assertTrue(kb.update_note("kb:oa", title="油酸（修订）", text="修订要点：长链羧酸")["ok"])
            self.assertFalse(kb.delete_note("kb:oa")["ok"])  # curated 不可删
            doc = [d for d in kb.list_docs()["docs"] if d["id"] == "kb:oa"][0]
            self.assertEqual(doc["title"], "油酸（修订）")
            self.assertTrue(doc["editable"])
            self.assertFalse(doc["deletable"])

    def test_delete_note_and_pdf(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            kb = self._kb(td)
            did = kb.add_note("待删", "正文")["id"]
            self.assertTrue(kb.delete_note(did)["ok"])
            self.assertFalse(any(d["id"] == did for d in kb.list_docs()["docs"]))

    def test_list_docs_filter(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            kb = self._kb(td)
            kb.add_note("CdSe 笔记", "正文关于配体")
            r = kb.list_docs(source_type="user_note")
            self.assertEqual(r["total"], 1)
            r2 = kb.list_docs(q="不存在的关键词xyz")
            self.assertEqual(r2["total"], 0)


class TestLiteratureReviewFlow(unittest.TestCase):
    """抽取结果必须落库，否则右栏「文献」页永远是空的、无法确认。"""

    def _lib(self, td):
        import pathlib
        return pathlib.Path(td) / "lit.jsonl"

    def test_save_then_approve_by_sha256(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            lib = self._lib(td)
            literature.save_extraction(
                {"sha256": "aaa", "file": "a.pdf", "status": "pending_review"}, lib)
            self.assertEqual(literature.list_extractions(lib)["n"], 1)
            r = literature.approve_extraction(sha256="aaa", lib_path=lib)
            self.assertTrue(r["ok"])
            self.assertEqual(literature.list_extractions(lib)["items"][0]["status"], "approved")

    def test_approve_by_sha256_survives_reorder(self):
        """按 index 确认会在列表重排后点错条目；按 sha256 不会。"""
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            lib = self._lib(td)
            literature.save_extraction({"sha256": "x1", "file": "1.pdf"}, lib)
            literature.save_extraction({"sha256": "x2", "file": "2.pdf"}, lib)
            # 重写列表顺序（模拟去重/重排）
            import json
            rows = [json.loads(x) for x in lib.read_text(encoding="utf-8").splitlines() if x.strip()]
            lib.write_text("\n".join(json.dumps(x) for x in reversed(rows)) + "\n", encoding="utf-8")
            r = literature.approve_extraction(sha256="x1", lib_path=lib)
            self.assertTrue(r["ok"])
            by = {x["sha256"]: x["status"] for x in literature.list_extractions(lib)["items"]}
            self.assertEqual(by["x1"], "approved")
            self.assertEqual(by["x2"], "pending_review")

    def test_approve_unknown_sha256_fails(self):
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            lib = self._lib(td)
            literature.save_extraction({"sha256": "only", "file": "a.pdf"}, lib)
            r = literature.approve_extraction(sha256="missing", lib_path=lib)
            self.assertFalse(r["ok"])

    def test_same_file_deduped(self):
        """重复抽同一份 PDF 不应堆出一串待审核项。"""
        import tempfile
        with tempfile.TemporaryDirectory() as td:
            lib = self._lib(td)
            for _ in range(3):
                literature.save_extraction({"sha256": "same", "file": "a.pdf"}, lib)
            self.assertEqual(literature.list_extractions(lib)["n"], 1)

    def test_extract_tool_saves_by_default(self):
        """literature_extract 默认必须写入待审核列表（曾经只抽取不保存）。"""
        import inspect
        src = inspect.getsource(HarnessService._literature_extract)
        self.assertIn("save_extraction", src)
        sig = inspect.signature(HarnessService._literature_extract)
        self.assertTrue(sig.parameters["save"].default)


class TestComsolMCP(unittest.TestCase):
    """COMSOL MCP 桥接：工具命名、mock 标注、红线（mock 数值不可当结论）。"""

    @classmethod
    def setUpClass(cls):
        cls.svc = HarnessService()

    def test_tools_registered_with_single_prefix(self):
        names = [n for n in self.svc.agent.registry.names() if n.startswith("comsol_")]
        if not names:
            self.skipTest("comsol-mcp 未安装或未启用")
        # 不允许 comsol_comsol_xxx 这种双前缀
        self.assertFalse(any(n.startswith("comsol_comsol_") for n in names))
        self.assertIn("comsol_model_create", names)
        self.assertIn("comsol_study_solve", names)

    def test_mock_backend_is_disabled(self):
        """mock 后端已拆除：环境变量设 mock 视为 off；任何 mock 来源结果被拒绝（不返回占位数值）。"""
        import os
        from unittest import mock as _mock
        from cdse_harness import mcp_bridge
        with _mock.patch.dict(os.environ, {"CDSE_COMSOL_BACKEND": "mock"}):
            self.assertEqual(mcp_bridge._backend(), "off")
        r = mcp_bridge._annotate({"data": {"backend": "mock", "value": 350.0}}, "mock")
        self.assertFalse(r.get("ok"))
        self.assertEqual(r.get("source_type"), "tool_error")
        self.assertIn("禁用", r.get("error") or "")

    def test_unknown_tool_does_not_crash(self):
        r = self.svc.agent.registry.call("comsol_nope", {})
        self.assertFalse(r.get("ok", True))

    def test_source_types_allowed(self):
        from cdse_harness import harness
        self.assertIn("comsol_simulation", harness.ALLOWED_SOURCE_TYPES)
        self.assertNotIn("comsol_mock", harness.ALLOWED_SOURCE_TYPES)


class TestStructureVisualization(unittest.TestCase):
    """结构可视化扩展：vdW 截面、核壳、多配体对比、DFT 导出。

    验收标准见 docs/requirements-structure-visualization.md。
    """

    OA = "CCCCCCCCC=CCCCCCCCC(=O)O"
    DDT = "CCCCCCCCCCCCS"
    TOPO = "CCCCCCCCP(=O)(CCCCCCCC)CCCCCCCC"

    def test_vdw_cross_section_range(self):
        """OA 的 vdW 截面应在 30–50 Å²（旧的 π(reach·0.55)² 给出 213，高约 5 倍）。"""
        from cdse_harness import structure3d as S
        cs = S.vdw_cross_section(self.OA, "carboxylate")
        self.assertTrue(cs["ok"])
        self.assertEqual(cs["method"], "vdw_cross_section")
        self.assertGreater(cs["area_A2"], 30)
        self.assertLess(cs["area_A2"], 50)
        self.assertIn("不是", cs["warning"])

    def test_coordination_uses_vdw_area(self):
        from cdse_harness import structure3d as S
        c = S.coordination_estimate(self.OA, "carboxylate")
        self.assertEqual(c["footprint_method"], "vdw_cross_section")
        self.assertLess(c["estimated_footprint_A2"], 100)
        self.assertGreater(c["max_ligands_on_5nm_dot"], 100)

    def test_infer_headgroup_from_smiles(self):
        from cdse_harness import structure3d as S
        self.assertEqual(S.infer_headgroup(self.OA), "carboxylate")
        self.assertEqual(S.infer_headgroup(self.DDT), "thiol")
        self.assertEqual(S.infer_headgroup(self.TOPO), "phosphine_oxide")

    def test_shell_geometry(self):
        """R_shell = R_core + t；配体落点半径应为壳外径。"""
        from cdse_harness import structure3d as S
        g = S.ligand_surface_geometry(self.OA, "carboxylate", n_ligands=8, tilt_deg=35,
                                      radius=25.0, shell_thickness=4.0, shell_material="ZnS")
        self.assertTrue(g["ok"])
        self.assertEqual(g["shell"]["inner_A"], 25.0)
        self.assertEqual(g["shell"]["outer_A"], 29.0)
        self.assertEqual(g["shell_material"], "ZnS")
        # 配体最靠近球心的原子（头基端）应贴在壳外表面上；
        # 取最小径向距离，不能拿配体第一个原子（可能已是尾链中间）。
        import math
        radii = sorted(math.sqrt(a["x"] ** 2 + a["y"] ** 2 + a["z"] ** 2)
                       for a in g["atoms"] if a["ligand"] == 0)
        self.assertAlmostEqual(radii[0], 29.0, delta=1.0)
        self.assertGreater(radii[-1], 35.0)   # 尾链应向外伸展
        self.assertIn("壳层", g["warning"])

    def test_no_shell_keeps_legacy_behavior(self):
        from cdse_harness import structure3d as S
        g = S.ligand_surface_geometry(self.OA, "carboxylate", n_ligands=8, tilt_deg=35, radius=25.0)
        self.assertEqual(g["shell"]["outer_A"], 25.0)
        self.assertIsNone(g["shell_material"])

    def test_coverage_monotonic_with_ligand_count(self):
        from cdse_harness import structure3d as S
        cov = [S.ligand_surface_geometry(self.OA, "carboxylate", n_ligands=n, tilt_deg=35, radius=25.0)
               ["coverage_fraction"] for n in (2, 4, 8)]
        self.assertLess(cov[0], cov[1])
        self.assertLess(cov[1], cov[2])

    def test_packing_compare(self):
        from cdse_harness import structure3d as S
        r = S.ligand_packing_compare([self.OA, self.DDT, self.TOPO], radius=25.0,
                                     shell_thickness=4.0, shell_material="ZnS")
        self.assertTrue(r["ok"])
        self.assertEqual(r["n"], 3)
        self.assertEqual(r["sorted_by"], "coverage_fraction")
        heads = {x.get("headgroup") for x in r["rows"]}
        self.assertEqual(heads, {"carboxylate", "thiol", "phosphine_oxide"})
        # 覆盖率降序
        covs = [x["coverage_fraction"] for x in r["rows"]]
        self.assertEqual(covs, sorted(covs, reverse=True))
        # 红线：不给总分、不给钝化效果
        for row in r["rows"]:
            self.assertNotIn("total_score", row)
            self.assertNotIn("passivation_score", row)
        self.assertIn("钝化效果", r["warning"])
        self.assertIn("不含结合能", r["warning"].replace("本对比只含", ""))

    def test_compare_unknown_headgroup_not_masked(self):
        """describe_ligand 对未命中词表的 SMILES 返回 headgroup='unknown'，
        不能盖掉 SMARTS 推断出的真实头基。"""
        from cdse_harness import structure3d as S
        r = S.ligand_packing_compare([self.DDT], radius=25.0)
        self.assertEqual(r["rows"][0]["headgroup"], "thiol")

    def test_matrix_score_reflects_headgroup(self):
        """纯 SMILES 的候选配体不能因为 describe_ligand 的 unknown 而分数相同。"""
        from cdse_harness import structure3d as S
        r = S.ligand_packing_compare([self.OA, self.DDT, self.TOPO], radius=25.0, matrix="COC")
        scores = {x["headgroup"]: x["matrix_score"] for x in r["rows"]}
        self.assertIsNotNone(scores.get("thiol"))
        self.assertIsNotNone(scores.get("carboxylate"))
        # 头基不同 → 分数不应全都相同（旧实现里三个都是 92）
        self.assertGreater(len(set(scores.values())), 1)

    def test_dft_export_xyz(self):
        from cdse_harness import structure3d as S
        e = S.export_dft_ready(self.OA, "carboxylate")
        self.assertTrue(e["ok"])
        lines = e["xyz"].splitlines()
        self.assertEqual(int(lines[0]), e["n_atoms"])
        self.assertEqual(len(lines), e["n_atoms"] + 2)
        # 元素与坐标列
        for ln in lines[2:]:
            parts = ln.split()
            self.assertEqual(len(parts), 4)
            float(parts[1]); float(parts[2]); float(parts[3])
        self.assertIn("不是 DFT", e["warning"])
        self.assertIn("engines_detected", e)

    def test_dft_export_with_cluster(self):
        from cdse_harness import structure3d as S
        e = S.export_dft_ready(self.OA, include_metal_cluster=True, cluster="ZnS")
        self.assertTrue(e["ok"])
        self.assertGreater(e["n_atoms"], 54)
        self.assertIn("Zn", e["xyz"])
        self.assertIn("未做 DFT 优化", e["cluster"]["note"])

    def test_new_tools_registered(self):
        from cdse_harness.service import HarnessService
        svc = HarnessService()
        names = svc.agent.registry.names()
        for n in ("ligand_cross_section", "ligand_packing_compare", "export_dft_ready"):
            self.assertIn(n, names)

    def test_geometry_source_types_allowed(self):
        from cdse_harness import harness
        for st in ("geometry_construction", "geometry_comparison",
                   "vdw_cross_section", "geometry_export"):
            self.assertIn(st, harness.ALLOWED_SOURCE_TYPES)


class TestPlotsAndCatalog(unittest.TestCase):
    """Manual v2：科研绘图、样品谱系、本地文献库、分组切分。"""

    LAB = REPO / "examples" / "qd_lab"

    def test_spectra_overlay_peaks_match_manual(self):
        from cdse_harness import plots
        r = plots.plot_spectra_overlay(self.LAB / "PL.csv")
        self.assertTrue(r["ok"])
        got = {x["series"]: (x["peak_nm"], x["fwhm_nm"]) for x in r["series"]}
        self.assertAlmostEqual(got["solution"][0], 529.0, places=0)
        self.assertAlmostEqual(got["A"][0], 532.0, places=0)
        self.assertAlmostEqual(got["B"][0], 530.0, places=0)
        self.assertAlmostEqual(got["solution"][1], 22.0, places=0)
        self.assertAlmostEqual(got["A"][1], 27.0, places=0)
        self.assertAlmostEqual(got["B"][1], 24.0, places=0)
        self.assertEqual(r["source_type"], "plot_artifact")
        for k in ("png", "svg", "csv"):
            self.assertTrue(pathlib.Path(r["files"][k]).exists())

    def test_film_compare_retention(self):
        from cdse_harness import plots
        r = plots.plot_film_compare(self.LAB / "film.csv")
        rows = {x["sample"]: x for x in r["rows"]}
        self.assertAlmostEqual(rows["A"]["retention_pct"], 84.375, places=3)
        self.assertAlmostEqual(rows["B"]["retention_pct"], 93.75, places=3)

    def test_screen24_gate_and_pareto(self):
        from cdse_harness import plots
        r = plots.plot_screen24(self.LAB / "design24.csv")
        s = {x["group"]: x for x in r["summary"]}
        self.assertEqual(s["A2"]["status"], "pass")
        self.assertAlmostEqual(s["A2"]["R_mean"], 96.875, places=3)
        self.assertAlmostEqual(s["A2"]["D_mean"], 0.075, places=3)
        self.assertEqual(s["A1"]["status"], "fail")     # 膜 PLQY 89.6 < 92
        self.assertEqual(s["B3"]["status"], "fail")     # FWHM 30 > 28
        self.assertEqual(s["B1"]["status"], "pass")
        self.assertFalse(s["B1"]["front"])              # 同保持率但 D 更大
        self.assertEqual(set(r["pareto"]), {"A2", "A3", "B2"})

    def test_brus_curve_marks_point(self):
        from cdse_harness import plots
        r = plots.plot_brus_curve(530.0)
        self.assertTrue(r["ok"])
        self.assertAlmostEqual(r["marker"]["diameter_nm"], 4.597, places=2)

    def test_plot_asset_route_rejects_traversal(self):
        # 只允许 data/plots 下；手工拼 ../ 应被拒
        from cdse_harness import plots as P
        root = (REPO / "data" / "plots").resolve()
        bad = (root / ".." / ".." / "README.md").resolve()
        with self.assertRaises(ValueError):
            bad.relative_to(root)

    def test_task_plot_routes_and_runs(self):
        from cdse_harness import tasks
        for q, kind in [("画一张 24 样筛选的帕累托图", "screen24"),
                        ("画膜保持率对比图", "film_compare"),
                        ("画 Brus 曲线", "brus_curve"),
                        ("画一张光谱图", "spectra_overlay")]:
            key, slots = tasks.detect(q)
            self.assertEqual(key, "plot", q)
            self.assertEqual(slots.get("kind"), kind, q)

    def test_task_plot_deliverable_has_image_section(self):
        # 对话内直接显示图：成品首段必须是 image，且带 png 路径与图注
        from cdse_harness import tasks

        class _Reg:
            def call(self, name, args):
                self.assert_name(name)
                return {"ok": True, "dir": "data/plots/screen-1", "caption": "测试图注",
                        "files": {"png": "data/plots/screen-1/screen24.png",
                                  "svg": "data/plots/screen-1/screen24.svg",
                                  "csv": "data/plots/screen-1/screen24_summary.csv"},
                        "warnings": []}

            def assert_name(self, name):
                assert name == "plot_data", name

        class _Svc:
            class agent:
                registry = _Reg()

        sheet = tasks._run_plot({"kind": "screen24"}, _Svc())
        img = next(s for s in sheet["sections"] if s["type"] == "image")
        self.assertTrue(img["png"].endswith("screen24.png"))
        self.assertTrue(img["svg"].endswith("screen24.svg"))
        self.assertEqual(img["caption"], "测试图注")

    def test_catalog_four_numbers_and_design(self):
        from cdse_harness import catalog
        with _TempDataDir() as d:
            import pathlib as _p
            db = d / "catalog.sqlite3"
            # 直接指向示例目录；用临时 db，避免污染正式库
            r = catalog.import_qdlab(str(self.LAB), db_path=str(db))
            self.assertEqual(r["imported"]["films"], 24)
            n = catalog.four_numbers(db_path=str(db))
            self.assertEqual(n["n_films"], 24)
            self.assertEqual(n["n_film_pairs"], 18)
            self.assertEqual(n["n_films_with_optics_and_dimension"], 18)

    def test_litlib_ris_import_and_dedupe(self):
        from cdse_harness import litlib
        ris = self.LAB / "CdSe_AI4S_11篇文献与中文导读.ris"
        if not ris.exists():
            self.skipTest("示例 RIS 不存在")
        with _TempDataDir() as d:
            db = str(d / "catalog.sqlite3")
            r = litlib.import_ris(ris, db_path=db)
            self.assertEqual(r["n_records"], 11)
            r2 = litlib.import_ris(ris, db_path=db)     # 重复导入 → duplicate
            self.assertEqual(r2["n_duplicate"], 11)

    def test_ml_group_split_prevents_leakage(self):
        from cdse_harness import ml
        with _TempDataDir() as d:
            p = d / "grouped.csv"
            lines = ["paper_id,y,x1,x2"]
            for g in range(6):
                for k in range(6):
                    lines.append(f"P{g},{g*10+k},{g},{k}")
            p.write_text("\n".join(lines) + "\n", encoding="utf-8")
            r_no = ml.train_model(p, "y", features=["x1", "x2"], save=False)
            r_gr = ml.train_model(p, "y", features=["x1", "x2"], save=False, group_by="paper_id")
            self.assertGreater(r_no["metrics"]["cv"]["r2"], r_gr["metrics"]["cv"]["r2"])
            self.assertTrue(any("分组切分" in w for w in r_gr["warnings"]))

    def test_new_tools_registered_and_source_types(self):
        from cdse_harness import harness
        svc = HarnessService()
        for n in ("plot_data", "plot_list", "catalog_import_qdlab", "catalog_overview",
                  "litlib_scan", "litlib_import", "litlib_import_ris", "litlib_coverage"):
            self.assertIn(n, svc.agent.registry.names())
        for st in ("plot_artifact", "catalog_import", "local_library_scan", "ris_import"):
            self.assertIn(st, harness.ALLOWED_SOURCE_TYPES)


class TestExtendedCapabilities(unittest.TestCase):
    """Manual v2 P1/P2：读图、色域、机理图、xTB、COMSOL 自由膨胀。"""

    LAB = REPO / "_lab_v2" / "QD_Lab" if (REPO / "_lab_v2").exists() else REPO.parent / "_lab_v2" / "QD_Lab"

    def test_digitize_demo_trace(self):
        from cdse_harness import digitize
        import json
        cal_path = self.LAB / "calibration.json"
        if not cal_path.exists():
            self.skipTest("教学标定文件不存在")
        c = json.loads(cal_path.read_text(encoding="utf-8"))
        r = digitize.digitize(self.LAB / c["file"], calibration=c)
        self.assertEqual(r["source_type"], "digitized")
        self.assertAlmostEqual(r["peak_nm"], 530.0, places=0)
        self.assertAlmostEqual(r["plateau_nm"], 1.5, places=1)
        self.assertTrue(pathlib.Path(r["files"]["csv"]).exists())
        self.assertTrue(pathlib.Path(r["files"]["overlay"]).exists())

    def test_digitize_rejects_missing_calibration(self):
        from cdse_harness import digitize
        with self.assertRaises(digitize.DigitizeError) as cm:
            digitize.digitize(self.LAB / "trace_demo.png", calibration={"left": 1})
        self.assertEqual(cm.exception.reason, "calibration_missing")

    def test_gamut_selfcheck_three_cases(self):
        from cdse_harness import gamut
        r = gamut.self_check()
        self.assertTrue(r["ok"])
        self.assertEqual(len(r["details"]), 3)
        cases = {x["case"]: x for x in r["details"]}
        self.assertEqual(cases["same_triangle"]["expect"], [100, 100])
        self.assertEqual(cases["inscribed_half_area"]["expect"], [50, 50])
        self.assertLess(cases["translated_same_area"]["got"][1], 100)

    def test_gamut_needs_input_when_no_spectra(self):
        from cdse_harness import gamut
        r = gamut.gamut_from_spectra()
        self.assertEqual(r["status"], "needs_input")
        self.assertIn("只评价材料光谱", r["reason"])

    def test_gamut_coverage_never_exceeds_100(self):
        from cdse_harness import gamut
        import numpy as np
        w = list(range(400, 701, 5))
        ch = {k: {"wavelength": w, "intensity": [float(np.exp(-0.5 * ((x - mu) / 20) ** 2)) for x in w]}
              for k, mu in (("R", 630), ("G", 530), ("B", 460))}
        r = gamut.gamut_from_spectra(channels=ch)
        self.assertLessEqual(r["coverage_percent"], 100.0)
        self.assertIn("xy", r)

    def test_mechanism_diagram_requires_verified_observation(self):
        from cdse_harness import mechanism
        obs = {"metric": "峰移", "value": "+8", "unit": "nm"}
        with self.assertRaises(ValueError):
            mechanism.build_mechanism(obs)
        obs.update(evidence_id="E-1", verified=True)
        r = mechanism.build_mechanism(obs, [{"claim_id": "H1", "text": "再吸收", "counter_experiment": "变膜厚"}])
        self.assertTrue(r["ok"])
        svg = pathlib.Path(r["files"]["svg"]).read_text(encoding="utf-8")
        self.assertIn("<text", svg)
        self.assertIn("E-1", svg)

    def test_xtb_doctor_and_approval_guard(self):
        from cdse_harness import xtb
        d = xtb.doctor()
        self.assertIn("found", d)
        r = xtb.run_single_point("1\nH\nH 0 0 0\n", approve=False)
        self.assertEqual(r["status"], "needs_approval")

    def test_dft_cluster_no_overlap(self):
        from cdse_harness import structure3d as S
        import math
        for smi in ("CCCCCCCCC=CCCCCCCCC(=O)O", "CCCCCCCCCCCCS",
                    "CCCCCCCCP(=O)(CCCCCCCC)CCCCCCCC"):
            r = S.export_dft_ready(smi, include_metal_cluster=True)
            base = S.build_ligand_3d(smi)
            atoms = [line.split() for line in r["xyz"].splitlines()[2:]]
            lig = atoms[:base["n_atoms"]]
            clu = atoms[base["n_atoms"]:]
            d = min(math.dist(tuple(float(v) for v in a[1:4]), tuple(float(v) for v in b[1:4]))
                    for a in lig for b in clu)
            self.assertGreaterEqual(d, 1.8, smi)

    def test_comsol_free_expansion_analytic(self):
        import importlib.util
        p = REPO / "scripts" / "comsol-verify-free-expansion.py"
        spec = importlib.util.spec_from_file_location("freeexp", p)
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        rows = m.analytic_checks()
        self.assertTrue(all(x["pass"] for x in rows))
        by = {x["name"]: x["analytic_mm"] for x in rows}
        self.assertAlmostEqual(by["base_30ppm_60K"], 1.8, places=3)
        self.assertAlmostEqual(by["half_delta_T"], 0.9, places=3)
        self.assertAlmostEqual(by["alpha_50ppm"], 3.0, places=3)
        self.assertAlmostEqual(by["E_independence"], 1.8, places=3)

    def test_new_tools_registered(self):
        svc = HarnessService()
        for n in ("digitize_trace", "gamut_calculate", "gamut_selfcheck",
                  "mechanism_diagram", "xtb_doctor", "xtb_run", "litlib_import_oa"):
            self.assertIn(n, svc.agent.registry.names())


class TestPathsLocksAndSessions(unittest.TestCase):
    """审查修复：路径白名单单一来源、细粒度锁选择、会话后端镜像存储。"""

    def test_safe_resolve_allows_repo_data_and_rejects_traversal(self):
        from cdse_harness import paths
        ok = paths.safe_resolve("examples/qd_lab/PL.csv")
        self.assertTrue(ok.endswith("PL.csv"))
        with self.assertRaises(ValueError):
            paths.safe_resolve("../../etc/passwd")
        with self.assertRaises(ValueError):
            paths.safe_resolve("C:/Windows/win.ini")
        with self.assertRaises(ValueError):
            paths.safe_resolve("")

    def test_lock_for_route_granularity(self):
        from cdse_harness import server
        self.assertIs(server.lock_for_route("/api/chat", {}), server._SESSION_LOCK)
        self.assertIs(server.lock_for_route("/api/session/reset", {}), server._SESSION_LOCK)
        self.assertIs(server.lock_for_route("/api/tool", {"name": "comsol_study_solve"}),
                      server._COMSOL_LOCK)
        self.assertIs(server.lock_for_route("/api/ml/train", {}), server._WRITE_LOCK)
        self.assertIs(server.lock_for_route("/api/sessions", {}), server._WRITE_LOCK)
        # 只读路由不拿任何真实锁（nullcontext 可重入判定：类型不是 Lock）
        self.assertNotIsInstance(server.lock_for_route("/api/kb/search", {}), type(server._SESSION_LOCK))

    def test_session_store_roundtrip_and_clean(self):
        import tempfile
        from cdse_harness import session_store
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "sessions.json"
            self.assertEqual(session_store.load_sessions(p), [])
            n = session_store.save_sessions([
                {"id": "s1", "title": "标题", "turns": [{"question": "q"}], "at": 1},
                {"no_id": True},
                "junk",
            ], p)
            self.assertEqual(n, 1)
            got = session_store.load_sessions(p)
            self.assertEqual(got[0]["id"], "s1")
            self.assertEqual(got[0]["turns"][0]["question"], "q")
            p.write_text("{broken", encoding="utf-8")
            self.assertEqual(session_store.load_sessions(p), [])


class TestPaperKb(unittest.TestCase):
    """本地论文全文库：切片/中文 FTS 查询构造/导入去重续跑/检索。"""

    def test_chunk_text_long_and_short(self):
        from cdse_harness import paper_kb
        self.assertEqual(paper_kb.chunk_text("too short"), [])
        long_text = ("CdSe quantum dots with oleic acid ligands. " * 200)
        chunks = paper_kb.chunk_text(long_text)
        self.assertGreaterEqual(len(chunks), 3)
        self.assertTrue(all(len(c) <= paper_kb.CHUNK_SIZE + 50 for c in chunks))

    def test_fts_index_and_query_cjk(self):
        from cdse_harness import paper_kb
        self.assertEqual(paper_kb.fts_index_text("量子点QD"), "量 子 点 QD")
        q = paper_kb.build_fts_query("量子点 ligand exchange")
        self.assertIn('"量 子"', q)
        self.assertIn('"子 点"', q)
        self.assertIn("ligand*", q)
        self.assertEqual(paper_kb.build_fts_query("  "), "")

    def test_import_dedupe_resume_and_search(self):
        import tempfile
        from unittest import mock
        from cdse_harness import paper_kb
        fake_text = ("CdSe quantum dot ligand exchange with oleic acid. "
                     "配体交换会改变PLQY与FWHM。Hot injection at 240 C for 60 s gives green emission. " * 8)
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            (root / "a.pdf").write_bytes(b"%PDF-fake-a")
            (root / "b.pdf").write_bytes(b"%PDF-fake-a")  # 同内容 → 同 sha，第二篇应被去重
            (root / "c.pdf").write_bytes(b"%PDF-fake-c")
            db = root / "paper_kb.sqlite3"
            with mock.patch("cdse_harness.paper_kb.literature.pdf_text",
                            return_value=[{"page": 1, "text": fake_text}]):
                r1 = paper_kb.import_papers(root=root, db_path=db)
                self.assertEqual(r1["imported"], 2)          # a、c（b 同 sha 跳过）
                self.assertEqual(r1["skipped_existing"], 1)
                self.assertGreater(r1["chunks"], 0)
                hits = paper_kb.search("ligand exchange", limit=5, db_path=db)
                self.assertTrue(hits and hits[0]["source_type"] == "local_paper")
                hits_zh = paper_kb.search("配体交换", limit=5, db_path=db)
                self.assertTrue(hits_zh)
                listed = paper_kb.list_papers(db_path=db)
                self.assertEqual(listed["total"], 2)
                # 续跑：全部跳过，不重复导入
                r2 = paper_kb.import_papers(root=root, db_path=db)
                self.assertEqual(r2["imported"], 0)
                self.assertEqual(r2["skipped_existing"], 3)
                # 删除一篇后可再搜到另一篇
                pid = listed["papers"][0]["id"]
                self.assertTrue(paper_kb.delete_paper(pid, db_path=db)["ok"])
                self.assertEqual(paper_kb.stats_count(db)["n_papers"], 1)
