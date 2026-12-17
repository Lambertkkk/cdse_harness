# -*- coding: utf-8 -*-
"""离线自检(标准库 unittest, 不依赖 pytest)。

运行: python -m unittest discover -s tests -v
注: 合成数据仅用于测试管线连通, 已在用例中显式标注, 不是科研数据。
"""
import pathlib
import sys
import tempfile
import unittest

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "src"))

from qdagent.descriptors import describe_ligand  # noqa: E402
from qdagent.harness import QD_LigandAgent  # noqa: E402
from qdagent.coc_compat import score_compatibility  # noqa: E402
from qdagent.eval_blind import evaluate_blind_csv  # noqa: E402
from qdagent.ligands import resolve_ligand  # noqa: E402
from qdagent.spectrum import fit_peak  # noqa: E402
from qdagent.surrogate import predict_with_uncertainty, train_surrogate  # noqa: E402


class TestLigands(unittest.TestCase):
    def test_alias_and_ambiguity(self):
        canon, warns = resolve_ligand("OA")
        self.assertEqual(canon, "oleic_acid")
        self.assertTrue(any("上下文" in w for w in warns))
        canon2, _ = resolve_ligand("油胺")
        self.assertEqual(canon2, "oleylamine")

    def test_unknown_ligand_no_hallucination(self):
        d = describe_ligand(name="某种不存在配体XYZ")
        self.assertFalse(d["matched"])
        self.assertIsNone(d["canonical"])

    def test_coc_scoring_order(self):
        oa = describe_ligand(name="OA")
        hal = describe_ligand(name="halide")
        s_oa = score_compatibility(oa, "COC")
        s_hal = score_compatibility(hal, "COC")
        self.assertIsNotNone(s_oa["score"])
        self.assertGreater(s_oa["score"], s_hal["score"])
        self.assertEqual(s_oa["source_type"], "heuristic_screening")

    def test_thiol_flag(self):
        d = describe_ligand(name="DDT")
        self.assertTrue(d["has_thiol_head"])
        s = score_compatibility(d, "COC")
        self.assertTrue(any("硫醇" in x for x in s["recommended_checks"]))


class TestAgentAndEvidence(unittest.TestCase):
    def test_analyze_and_trace(self):
        with tempfile.TemporaryDirectory() as td:
            trace = pathlib.Path(td) / "trace.jsonl"
            agent = QD_LigandAgent(trace_path=str(trace))
            rep = agent.analyze_ligand(name="OA", matrix="COC", top_evidence=3)
            self.assertEqual(rep["descriptor"]["canonical"], "oleic_acid")
            self.assertTrue(rep["claims"])
            for c in rep["claims"]:
                self.assertIn(c["source_type"], {
                    "computed_descriptor", "heuristic_screening", "literature_evidence",
                    "patent_sample_evidence", "model_prediction",
                    "computed_from_spectrum", "evaluation_metric"})
            self.assertTrue(trace.exists())

    def test_recommend_ranking_has_disclaimer(self):
        agent = QD_LigandAgent()
        out = agent.recommend_candidates(["OA", "halide"], matrix="COC", top_evidence=1)
        self.assertEqual(out["ranking"][0]["candidate"], "OA")
        self.assertIn("不是性能排名", out["disclaimer"])


class TestSpectrumAndSurrogate(unittest.TestCase):
    def test_synthetic_spectrum_fit(self):
        # 合成测试谱(明确非实验数据): 高斯峰位 530nm, FWHM 约 25nm
        import numpy as np
        x = np.linspace(450, 650, 201)
        y = 100 * np.exp(-0.5 * ((x - 530) / (25 / 2.3548)) ** 2) + 2
        r = fit_peak(x, y)
        self.assertAlmostEqual(r["peak_nm"], 530, delta=2)
        self.assertAlmostEqual(r["fwhm_nm"], 25, delta=3)

    def test_surrogate_on_synthetic(self):
        # 合成测试数据(明确非科研数据): 线性关系 y=2*x1+x2
        import numpy as np
        rng = np.random.RandomState(0)
        X = rng.rand(60, 2) * 10
        y = 2 * X[:, 0] + X[:, 1]
        bundle = train_surrogate(X, y, model="rf")
        pred = predict_with_uncertainty(bundle, [[5.0, 5.0]])
        self.assertAlmostEqual(pred["mean"][0], 15.0, delta=3.0)
        self.assertGreaterEqual(pred["std"][0], 0.0)


class TestEvalBlind(unittest.TestCase):
    def test_kappa_and_gates(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "blind.csv"
            p.write_text(
                "paper_id,arbitrated_consensus,reviewer1_include_yes_no\n"
                "1,yes,yes\n2,yes,yes\n3,no,no\n4,no,yes\n5,yes,no\n6,no,no\n",
                encoding="utf-8")
            r = evaluate_blind_csv(p)
            self.assertEqual(r["status"], "ok")
            self.assertAlmostEqual(r["precision"], 2 / 3, places=3)
            self.assertAlmostEqual(r["recall"], 2 / 3, places=3)
            self.assertFalse(r["pass_recall_gate"])

    def test_empty_labels_need_more(self):
        with tempfile.TemporaryDirectory() as td:
            p = pathlib.Path(td) / "blind.csv"
            p.write_text(
                "paper_id,arbitrated_consensus,reviewer1_include_yes_no\n1,,\n2,,\n",
                encoding="utf-8")
            self.assertEqual(evaluate_blind_csv(p)["status"], "need_more_labels")


if __name__ == "__main__":
    unittest.main(verbosity=2)
