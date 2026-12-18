# -*- coding: utf-8 -*-
"""Agent harness 编排层。

职责不是“生成漂亮答案”，而是把每类结论钉在来源上：
  computed_descriptor  -> 描述符计算(注明方法)
  heuristic_screening  -> 相容性启发式分数(注明不是实测)
  literature_evidence  -> 文献记录(带 DOI/paper_id)
  patent_sample_evidence -> 专利样本记录(带公开号)
每条 claim 必须有 source_type；trace 写入 JSONL 便于复盘。
可选 LLM 扩展点见 llm_provider 钩子(默认关闭, 关闭时全流程离线可跑)。
"""
import json
import pathlib
import time
import uuid

from .coc_compat import score_compatibility
from .descriptors import describe_ligand
from .evidence import load_evidence_rows, search_evidence
from .ligands import get_ligand
from .patents import load_patents, search_patents

ALLOWED_SOURCE_TYPES = {"computed_descriptor", "heuristic_screening",
                        "literature_evidence", "patent_sample_evidence",
                        "model_prediction", "computed_from_spectrum", "evaluation_metric",
                        # COMSOL MCP：只允许真实仿真来源（mock 后端已禁用）
                        "comsol_simulation",
                        # 结构几何：与实测、与 DFT 结果都必须区分
                        "geometry_construction", "geometry_comparison",
                        "vdw_cross_section", "geometry_export",
                        # 图表产物：图 + 源数据 + 参数，可复算；不是新数据
                        "plot_artifact",
                        # 样品谱系库与本地文献库（自己的统计/清点，不是文献实测）
                        "catalog_import", "catalog_write", "catalog_stats",
                        "local_library_scan", "local_library_import",
                        "local_library_stats", "local_library_search",
                        "ris_import", "digitized", "gamut_evaluation",
                        "mechanism_evidence", "xtb_calculation", "xtb_diagnostic"}


class QD_LigandAgent:
    def __init__(self, evidence_csv=None, patents_csv=None, trace_path=None):
        # 默认证据源 = 知识库（不在构造时加载演示子集）；仅显式 evidence_csv 才加载 CSV 索引
        if evidence_csv:
            self.evidence_rows, self.evidence_src = load_evidence_rows(evidence_csv)
        else:
            self.evidence_rows, self.evidence_src = [], "knowledge_base"
        self.patent_rows, self.patent_src = load_patents(patents_csv)
        self.trace_path = pathlib.Path(trace_path) if trace_path else None
        # 若外部数据源未加载(宽层语料不在邻近目录), 专利模块自行加载样本 CSV
        if not self.patent_rows:
            from .patents import load_patents as _lp
            self.patent_rows, self.patent_src = _lp(patents_csv)

    # --- trace ---
    def _trace(self, event, payload):
        if self.trace_path:
            self.trace_path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.trace_path, "a", encoding="utf-8") as f:
                f.write(json.dumps({"ts": time.time(), "trace_id": payload.get("trace_id"),
                                    "event": event, "payload": payload},
                                   ensure_ascii=False) + "\n")

    def _validate_claims(self, claims):
        for c in claims:
            assert c.get("source_type") in ALLOWED_SOURCE_TYPES, f"非法来源类型: {c}"
            assert c.get("claim"), "claim 不能为空"
        return claims

    # --- 核心能力 ---
    def analyze_ligand(self, name=None, smiles=None, matrix="COC", top_evidence=5, search_patent=True):
        trace_id = uuid.uuid4().hex[:12]
        desc = describe_ligand(name=name, smiles=smiles)
        claims = []
        if desc.get("matched") or smiles:
            claims.append({"claim": f"配体头基={desc.get('headgroup')}, 结合类型={desc.get('binding_class')}, "
                                    f"链长碳数={desc.get('chain_carbons')}",
                           "source_type": "computed_descriptor",
                           "basis": f"descriptor_source={desc.get('descriptor_source')}"})
        compat = score_compatibility(desc, matrix=matrix)
        if compat.get("score") is not None:
            claims.append({"claim": f"对 {matrix} 的筛选级相容性分数={compat['score']} (等级 {compat['grade']})",
                           "source_type": "heuristic_screening",
                           "basis": "启发式规则, 不是分散度/雾度/PLQY预测值"})
        # 文献证据: 配体别名 + 性能关键词
        evidence = {"results": [], "source_csv": self.evidence_src}
        canon = desc.get("canonical")
        if canon and (self.evidence_rows or self.evidence_src == "knowledge_base"):
            info = get_ligand(canon) or {}
            terms = [canon.replace("_", " ")] + (info.get("aliases") or [])[:3] + \
                    desc.get("chinese_name", "").split()[:1]
            terms = [t for t in terms if t and len(t) >= 3]
            _head_terms = {"thiol": ["thiol"], "carboxylate": ["carboxylic acid"],
                           "phosphonic_acid": ["phosphonic acid"], "amine": ["oleylamine"],
                           "phosphine_oxide": ["TOPO"], "phosphine": ["trioctylphosphine"]}
            terms += _head_terms.get(desc.get("headgroup", ""), [])
            evidence = search_evidence(" ".join(terms), rows=self.evidence_rows or None,
                                       limit=top_evidence,
                                       evidence_path=self.evidence_src if self.evidence_rows else None)
            for ev in evidence["results"][:3]:
                claims.append({"claim": f"文献证据[{ev['doi'] or ev['paper_id']}] {ev['title'][:80]}",
                               "source_type": "literature_evidence", "basis": ev["snippet"][:160]})
        patent_hits = {"results": [], "warning": ""}
        if search_patent and self.patent_rows:
            terms = []
            if canon:
                terms.append(canon.replace("_", " "))
            terms += ["cyclo olefin", "环烯烃", "ligand", "配体", "thiol", "硫醇"]
            if desc.get("has_thiol_head"):
                terms.append("硫醇")
            patent_hits = search_patents([t for t in terms if t], rows=self.patent_rows, limit=3)
            for ph in patent_hits["results"][:2]:
                claims.append({"claim": f"专利样本[{ph['publication_number']}] {ph['title'][:60]}"
                                        f"{' (COC相关)' if ph['coc_relevant'] else ''}",
                               "source_type": "patent_sample_evidence", "basis": ph["snippet"][:160]})
        report = {
            "trace_id": trace_id, "matrix": matrix,
            "descriptor": desc, "compatibility": compat,
            "evidence": evidence, "patent_hits": patent_hits,
            "claims": self._validate_claims(claims),
            "warnings": desc.get("warnings", []) + [
                "启发式分数不可引用为实测性能", "文献证据为标题+摘要级命中, 定量结论须回原文图表定位"],
            "next_steps": compat.get("recommended_checks", []),
        }
        self._trace("analyze_ligand", report)
        return report

    def recommend_candidates(self, candidates, matrix="COC", top_evidence=3):
        """candidates: 配体名/别名列表 -> 按相容性初筛排序(仅排查优先级)。"""
        ranked = []
        for cand in candidates:
            rep = self.analyze_ligand(name=cand, matrix=matrix, top_evidence=top_evidence,
                                      search_patent=False)
            ranked.append({
                "candidate": cand, "canonical": rep["descriptor"].get("canonical"),
                "score": rep["compatibility"].get("score"), "grade": rep["compatibility"].get("grade"),
                "rationale": rep["compatibility"].get("rationale", []),
                "top_evidence_dois": [e["doi"] for e in rep["evidence"]["results"]],
                "trace_id": rep["trace_id"],
            })
        ranked.sort(key=lambda x: (x["score"] is None, -(x["score"] or 0)))
        return {"matrix": matrix, "ranking": ranked,
                "disclaimer": "排序为启发式排查优先级, 不是性能排名; 须结合文献证据与实验验证",
                "source_type": "heuristic_screening"}

    def search_literature(self, query, limit=5):
        # 默认走知识库；显式加载过 CSV 索引时才用该索引
        return search_evidence(query, rows=self.evidence_rows or None, limit=limit,
                               evidence_path=self.evidence_src if self.evidence_rows else None)

    def search_patent_sample(self, keywords, limit=5):
        return search_patents(keywords, rows=self.patent_rows, limit=limit)
