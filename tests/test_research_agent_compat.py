# -*- coding: utf-8 -*-
"""研究 agent（离线路由 + 工具注册表 + 黑板 + 配方代理模型）自检。"""
import pathlib
import sys
import tempfile
import unittest

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "src"))

from qdagent.agent import Blackboard, CdSeResearchAgent  # noqa: E402
from qdagent.recipe_model import train_recipe_models, predict_recipe, evaluate_on_test  # noqa: E402

REF_DIR = REPO / "data" / "reference"


class TestOfflineAgent(unittest.TestCase):
    def setUp(self):
        self.agent = CdSeResearchAgent()

    def test_analyze_ligand_routing(self):
        out = self.agent.run_offline("帮我分析一下油酸对COC的相容性")
        self.assertEqual(out["board"]["tools_called"], ["analyze_ligand"])
        res = out["tool_results"][0]["result"]
        self.assertEqual(res["descriptor"]["canonical"], "oleic_acid")

    def test_recommend_routing(self):
        out = self.agent.run_offline("推荐 OA,OLA,TOPO,DDT,己酸用于COC")
        self.assertEqual(out["board"]["tools_called"], ["recommend_ligands"])
        r = out["tool_results"][0]["result"]
        cands = [x["candidate"] for x in r["ranking"]]
        self.assertIn("oleic_acid", cands)
        self.assertIn("short_chain_carboxylic_acid", cands)
        self.assertEqual(cands[0], "oleic_acid")

    def test_literature_routing(self):
        out = self.agent.run_offline("找一下 CdSe ligand exchange 文献")
        self.assertEqual(out["board"]["tools_called"], ["search_literature"])
        res = out["tool_results"][0]["result"]
        self.assertGreater(len(res["results"]), 0)
        self.assertTrue(all(x["source_type"] == "literature_evidence" for x in res["results"]))

    def test_recipe_prediction_routing(self):
        out = self.agent.run_offline("预测 CdSe 配方 2 5 10 240 60 的峰位")
        self.assertEqual(out["board"]["tools_called"], ["predict_recipe"])
        res = out["tool_results"][0]["result"]
        self.assertIn("Peak_nm", res["predictions"])
        self.assertEqual(res["source_type"], "model_prediction")

    def test_unknown_tool_returns_error(self):
        r = self.agent.registry.call("not_a_tool", {})
        self.assertFalse(r["ok"])
        self.assertEqual(r["source_type"], "tool_error")

    def test_blackboard_trace(self):
        with tempfile.TemporaryDirectory() as td:
            trace = pathlib.Path(td) / "agent_trace.jsonl"
            board = Blackboard("测试", trace)
            self.agent.run_offline("分析 DDT 对 COC 的相容性", board=board)
            self.assertTrue(trace.exists())
            lines = trace.read_text(encoding="utf-8").strip().splitlines()
            self.assertGreaterEqual(len(lines), 4)  # question/tool_call/tool_result/answer
            self.assertEqual(board.summary()["tools_called"], ["analyze_ligand"])


class TestRecipeModel(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not (REF_DIR / "cdse_ml_CdSe_PL_Train_Val.csv").exists():
            raise unittest.SkipTest("缺少 CdSe_ML 参考数据，跳过配方模型测试")
        cls.bundle = train_recipe_models(ref_dir=REF_DIR, n_estimators=120)

    def test_prediction_shape(self):
        r = predict_recipe(self.bundle, 5, 5, 10, 240, 60)
        self.assertIn("mean", r["predictions"]["Peak_nm"])
        self.assertIn("std", r["predictions"]["Peak_nm"])
        self.assertEqual(r["source_type"], "model_prediction")

    def test_prediction_rejects_bad_input(self):
        with self.assertRaises(ValueError):
            predict_recipe(self.bundle, 5, 5, 10, 500, 60)
        with self.assertRaises(ValueError):
            predict_recipe(self.bundle, 5, 5, 10, 240, -1)

    def test_eval_on_ood_test(self):
        ev = evaluate_on_test(self.bundle, ref_dir=REF_DIR)
        self.assertEqual(ev["targets"]["Peak_nm"]["status"], "ok")
        self.assertLess(ev["targets"]["Peak_nm"]["mae"], 20.0)
        self.assertLess(ev["targets"]["FWHM_nm"]["mae"], 10.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
