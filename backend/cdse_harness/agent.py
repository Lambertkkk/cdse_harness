# -*- coding: utf-8 -*-
"""CdSe 研究 agent：工具注册表 + 黑板 + 可选 LLM function-calling 循环。

两种运行模式：
1. offline（默认）：确定性意图路由 + 工具调用，不需要任何 API Key，可复现。
2. llm：设置环境变量 QD_LLM_API_KEY（以及可选 QD_LLM_BASE_URL / QD_LLM_MODEL）
   后，使用 OpenAI 兼容的 /chat/completions 做多轮工具调用；LLM 只负责选择工具
   与组织语言，数值结论一律来自工具返回值，且每条结论必须带 source_type。
"""
from __future__ import annotations

import json
import os
import pathlib
import re
import time
import urllib.request
import uuid

from .coc_compat import score_compatibility
from .descriptors import describe_ligand
from .evidence import search_evidence
from .harness import QD_LigandAgent, ALLOWED_SOURCE_TYPES
from .patents import search_patents
from .recipe_model import evaluate_on_test, predict_recipe, train_recipe_models
from .spectrum import fit_spectrum_csv
from .tools import ToolRegistry
from .ligands import load_external_vocab

DEFAULT_BASE_URL = "https://api.deepseek.com/v1"
DEFAULT_MODEL = "deepseek-chat"


class Blackboard:
    """跨步骤共享状态：目标、工具调用记录、观察结果。可落盘为 JSONL。"""

    def __init__(self, goal: str = "", trace_path=None):
        self.id = uuid.uuid4().hex[:12]
        self.goal = goal
        self.steps: list[dict] = []
        self.trace_path = pathlib.Path(trace_path) if trace_path else None
        if self.trace_path:
            self.trace_path.parent.mkdir(parents=True, exist_ok=True)

    def add(self, kind: str, payload: dict) -> None:
        step = {"ts": time.time(), "trace_id": self.id, "step": len(self.steps) + 1,
                "kind": kind, "payload": payload}
        self.steps.append(step)
        if self.trace_path:
            with open(self.trace_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(step, ensure_ascii=False, default=str) + "\n")

    def summary(self) -> dict:
        return {"trace_id": self.id, "goal": self.goal, "n_steps": len(self.steps),
                "tools_called": [s["payload"].get("tool") for s in self.steps
                                 if s["kind"] == "tool_call"]}


class CdSeResearchAgent:
    def __init__(self, evidence_csv=None, patents_csv=None, trace_path=None,
                 vocab=None, ref_dir=None, llm=None):
        if vocab:
            load_external_vocab(vocab)
        self.core = QD_LigandAgent(evidence_csv=evidence_csv, patents_csv=patents_csv,
                                   trace_path=None)
        self.registry = ToolRegistry()
        self.ref_dir = ref_dir
        self._recipe_bundle = None
        self.trace_path = trace_path
        self.llm = llm or self._llm_from_env()
        self._register_tools()

    # ---------------- tools ----------------
    def _register_tools(self):
        r = self.registry
        r.register(
            "analyze_ligand",
            "分析一个 CdSe 量子点配体：头基/链长等描述符、对目标基质(COC/PMMA/PDMS_silicone/aqueous/toluene)的筛选级相容性分数、文献证据与专利样本命中。输入配体名/别名/中文或 SMILES。",
            lambda name=None, smiles=None, matrix="COC", top_evidence=5: self.core.analyze_ligand(
                name=name, smiles=smiles, matrix=matrix, top_evidence=top_evidence),
            {"type": "object", "properties": {
                "name": {"type": "string", "description": "配体名/缩写/中文名, 如 OA, OLA, DDT, TOPO, 油酸"},
                "smiles": {"type": "string", "description": "SMILES 结构式(可选)"},
                "matrix": {"type": "string", "enum": ["COC", "COP", "PMMA", "PDMS_silicone", "aqueous", "toluene"], "default": "COC"},
                "top_evidence": {"type": "integer", "default": 5}}},
            source_types=("computed_descriptor", "heuristic_screening", "literature_evidence", "patent_sample_evidence"))
        r.register(
            "recommend_ligands",
            "对多个候选配体按目标基质（如 COC）的筛选级相容性初筛排序，并给每条理由和证据 DOI。排序只是排查优先级，不是性能排名。",
            lambda candidates, matrix="COC": self.core.recommend_candidates(candidates, matrix=matrix),
            {"type": "object", "properties": {
                "candidates": {"type": "array", "items": {"type": "string"}},
                "matrix": {"type": "string", "default": "COC"}},
                "required": ["candidates"]},
            source_types=("heuristic_screening", "computed_descriptor", "literature_evidence"))
        r.register(
            "search_literature",
            "在本地 CdSe 文献语料（标题+摘要）中检索证据，返回带 DOI/paper_id 的记录，不生成摘要。",
            lambda query, limit=5: self.core.search_literature(query, limit=limit),
            {"type": "object", "properties": {"query": {"type": "string"}, "limit": {"type": "integer", "default": 5}},
             "required": ["query"]}, source_types=("literature_evidence",))
        r.register(
            "search_patents",
            "在 32 件定向核实的量子点/COC 相关专利样本中做存在性检索（非全量库，不能报总量或作侵权结论）。",
            lambda keywords, limit=5: self.core.search_patent_sample(keywords, limit=limit),
            {"type": "object", "properties": {"keywords": {"type": "array", "items": {"type": "string"}},
                                               "limit": {"type": "integer", "default": 5}},
             "required": ["keywords"]}, source_types=("patent_sample_evidence",))
        r.register(
            "fit_spectrum_csv",
            "读取 UV-vis 或 PL 光谱 CSV（列名含 wavelength/波长 + intensity/强度），做单高斯+基线拟合，返回峰位 nm、FWHM nm、拟合方法。",
            lambda csv_path: fit_spectrum_csv(csv_path),
            {"type": "object", "properties": {"csv_path": {"type": "string"}},
             "required": ["csv_path"]}, source_types=("computed_from_spectrum",))
        r.register(
            "predict_recipe",
            "用 CdSe_ML 公开数据训练好的随机森林代理模型，从热注入配方参数预测吸收/发射峰位(nm)与 FWHM(nm) 及树间标准差。仅在该数据集工况内有效。",
            lambda cds_mM, se_mM, oa_cd_ratio, t_reactor_c, t_s: self.predict_recipe(
                cds_mM, se_mM, oa_cd_ratio, t_reactor_c, t_s),
            {"type": "object", "properties": {
                "cds_mM": {"type": "number"}, "se_mM": {"type": "number"},
                "oa_cd_ratio": {"type": "number"}, "t_reactor_c": {"type": "number"},
                "t_s": {"type": "number"}},
                "required": ["cds_mM", "se_mM", "oa_cd_ratio", "t_reactor_c", "t_s"]},
            source_types=("model_prediction",))
        r.register(
            "evaluate_recipe_model",
            "在 CdSe_ML 分布外测试集(Test out)上报代理模型的 Peak_nm / FWHM_nm MAE、RMSE。",
            lambda: self.evaluate_recipe_model(),
            {"type": "object", "properties": {}}, source_types=("evaluation_metric",))
        r.register(
            "list_ligands",
            "列出受控词表中的配体 canonical 名与中文名。",
            lambda: {"ligands": [{"canonical": k, "chinese_name": v.get("chinese_name", "")}
                                 for k, v in __import__("qdagent.ligands", fromlist=["BUILTIN_LIGANDS"]).BUILTIN_LIGANDS.items()],
                     "source_type": "computed_descriptor"},
            {"type": "object", "properties": {}}, source_types=("computed_descriptor",))

    # ---------------- recipe helpers ----------------
    def _bundle(self):
        if self._recipe_bundle is None:
            self._recipe_bundle = train_recipe_models(ref_dir=self.ref_dir)
        return self._recipe_bundle

    def predict_recipe(self, cds_mM, se_mM, oa_cd_ratio, t_reactor_c, t_s):
        return predict_recipe(self._bundle(), cds_mM, se_mM, oa_cd_ratio, t_reactor_c, t_s)

    def evaluate_recipe_model(self):
        return evaluate_on_test(self._bundle(), ref_dir=self.ref_dir)

    # ---------------- LLM config ----------------
    @staticmethod
    def _llm_from_env():
        key = os.environ.get("QD_LLM_API_KEY") or ""
        if not key:
            return None
        return {"api_key": key,
                "base_url": os.environ.get("QD_LLM_BASE_URL") or DEFAULT_BASE_URL,
                "model": os.environ.get("QD_LLM_MODEL") or DEFAULT_MODEL}

    @staticmethod
    def _system_prompt():
        return (
            "你是 CdSe 胶体量子点「配体—COC 薄膜界面」研究助手。\n"
            "硬性规则：\n"
            "1) 任何数值结论必须来自工具返回值；不得自己编造数值、DOI、专利号或实验条件。\n"
            "2) 明确区分来源：computed_descriptor(描述符计算) / heuristic_screening(启发式初筛, 不是实测) / "
            "literature_evidence(文献片段) / patent_sample_evidence(32件专利样本, 非全量) / "
            "model_prediction(代理模型) / computed_from_spectrum(光谱拟合) / evaluation_metric / "
            "comsol_simulation(COMSOL 真实仿真)。\n"
            "2b) comsol_* 只连真实 COMSOL 后端；连接不可用时工具会直接报错，"
            "不要编造任何仿真数值，也不要把旧结果当作本次结果引用。\n"
            "3) CAD：启发式分数和代理模型预测必须带不确定性/免责声明；文献片段只作线索，定量须回原文。\n"
            "4) 不掌握的信息直接说需要补充，不要猜测；涉及合成建议时提醒需导师/实验室安全确认。\n"
            "5) 优先调用工具，用中文回答，简洁、结构化、给出下一步人工核查点。\n"
            "6) 编排：先拆步骤再按依赖调工具，缺必填信息本轮只问一个问题，不要猜路径/列名；"
            "文献结论走知识库（search_literature/kb_search 已切知识库合并层），禁止引用演示子集或凭记忆编数值；"
            "最后按结论→证据→不确定性→下一步汇总。"
        )

    def _call_llm(self, messages, tools):
        cfg = self.llm
        url = cfg["base_url"].rstrip("/") + "/chat/completions"
        body = {"model": cfg["model"], "messages": messages, "tools": tools, "temperature": 0.1}
        req = urllib.request.Request(
            url, data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json",
                     "Authorization": f"Bearer {cfg['api_key']}"})
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))

    # ---------------- run ----------------
    def run_llm(self, question: str, max_steps: int = 8, board: Blackboard | None = None) -> dict:
        if not self.llm:
            raise RuntimeError("未配置 LLM（QD_LLM_* 环境变量或 .harness/plugins 插件）：对话统一走 LLM，请先配置模型或启动 Trae/WorkBuddy 桥")
        board = board or Blackboard(question, self.trace_path)
        board.add("user_question", {"content": question})
        messages = [{"role": "system", "content": self._system_prompt()},
                    {"role": "user", "content": question}]
        tools = self.registry.spec()
        tool_results = []
        for _ in range(max_steps):
            data = self._call_llm(messages, tools)
            msg = data["choices"][0]["message"]
            messages.append(msg)
            calls = msg.get("tool_calls") or []
            if not calls:
                board.add("assistant_answer", {"content": msg.get("content", "")})
                return {"answer": msg.get("content", ""), "tool_results": tool_results,
                        "board": board.summary(), "mode": "llm",
                        "model": self.llm["model"]}
            for c in calls:
                fn = c["function"]["name"]
                try:
                    args = json.loads(c["function"].get("arguments") or "{}")
                except json.JSONDecodeError:
                    args = {}
                board.add("tool_call", {"tool": fn, "arguments": args})
                result = self.registry.call(fn, args)
                board.add("tool_result", {"tool": fn, "result": result})
                tool_results.append({"tool": fn, "arguments": args, "result": result})
                messages.append({"role": "tool", "tool_call_id": c["id"],
                                 "content": json.dumps(result, ensure_ascii=False, default=str)[:12000]})
        return {"answer": "达到最大工具调用步数，已返回当前工具结果。请缩小问题范围。",
                "tool_results": tool_results, "board": board.summary(), "mode": "llm"}

    def run_offline(self, question: str, board: Blackboard | None = None) -> dict:
        """确定性意图路由：不需要 LLM，结果完全可复现。"""
        board = board or Blackboard(question, self.trace_path)
        board.add("user_question", {"content": question})
        q = question.strip()
        ql = q.lower()
        intent, args, tool_name = self._route(q, ql)
        board.add("tool_call", {"tool": tool_name, "arguments": args, "router": "offline"})
        result = self.registry.call(tool_name, args)
        board.add("tool_result", {"tool": tool_name, "result": result})
        answer = self._render_offline(tool_name, result)
        board.add("assistant_answer", {"content": answer})
        return {"answer": answer, "tool_results": [{"tool": tool_name, "arguments": args, "result": result}],
                "board": board.summary(), "mode": "offline"}

    # ---------------- offline router ----------------
    @staticmethod
    def _alias_table():
        from .ligands import BUILTIN_LIGANDS
        pairs = []
        for canon, info in BUILTIN_LIGANDS.items():
            for a in [canon, canon.replace("_", " "), info.get("chinese_name", "")] + list(info.get("aliases", [])):
                if a:
                    pairs.append((a.lower(), canon))
        pairs.sort(key=lambda x: -len(x[0]))
        return pairs

    def _match_ligands_in_text(self, text):
        """在自由文本中按别名匹配配体（长别名优先，避免 OA 误伤）。"""
        low = text.lower()
        found = []
        for alias, canon in self._alias_table():
            if alias and alias in low and canon not in found:
                # 对短缩写做词边界近似，避免 "OA" 命中普通单词内部
                if len(alias) <= 3 and alias.isalpha():
                    if not re.search(rf"(?<![a-z]){re.escape(alias)}(?![a-z])", low):
                        continue
                found.append(canon)
        return found

    @staticmethod
    def _clean_candidate(seg):
        s = seg.strip(" \t。.?？:：\"'")
        for prefix in ("帮我", "推荐", "排序", "筛选", "分析", "比较", "给出", "建议", "看看", "用于", "在",
                       "ranking", "rank", "recommend", "compare"):
            if s.lower().startswith(prefix):
                s = s[len(prefix):].strip()
        for suffix in ("用于coc", "在coc中", "在 coc 中", "的相容性", "相容性", "coc", "膜", "for coc"):
            if s.lower().endswith(suffix):
                s = s[:-len(suffix)].strip()
        return s.strip(" 的,，。")

    def _route(self, q, ql):
        # 推荐排序
        if ("推荐" in q or "排序" in q or "rank" in ql or "筛选" in q) and (
                "配体" in q or "ligand" in ql or "coc" in ql or "candidate" in ql or "候选" in q):
            segs = re.split(r"[,，、;；\n]", q)
            cands = []
            _instruction_words = ("理由", "为什么", "原因", "并给", "请给", "说明", "解释", "分析", "比较")
            for seg in segs:
                seg = self._clean_candidate(seg)
                if not seg:
                    continue
                matched = self._match_ligands_in_text(seg)
                if matched:
                    cands.extend(matched)
                elif any(w in seg for w in _instruction_words):
                    continue
                elif len(seg) <= 30 and not seg.isdigit():
                    cands.append(seg)
            cands = list(dict.fromkeys(cands))
            if cands:
                return "recommend", {"candidates": cands, "matrix": self._matrix(ql)}, "recommend_ligands"
        # 光谱拟合
        m = re.search(r"([\w\\/:.\-]+\.csv)", q)
        if m and ("谱" in q or "spectrum" in ql or "fwhm" in ql or "fit" in ql):
            return "fit", {"csv_path": m.group(1)}, "fit_spectrum_csv"
        # 配方预测
        if any(k in ql for k in ("预测", "predict", "配方", "recipe")) and re.search(r"\d", q):
            nums = [float(x) for x in re.findall(r"-?\d+(?:\.\d+)?", q.replace("°C", " ").replace("℃", " "))]
            if len(nums) >= 5:
                return "predict", dict(zip(["cds_mM", "se_mM", "oa_cd_ratio", "t_reactor_c", "t_s"], nums[-5:])), "predict_recipe"
        # 专利
        if "专利" in q or "patent" in ql:
            kws = [w for w in re.split(r"[\s,，、]+", re.sub(r"^.*?(?:专利|patent)[：:\s]*", "", q)) if w]
            return "patent", {"keywords": kws or ["量子点"], "limit": 5}, "search_patents"
        # 模型评估
        if ("评估" in q or "evaluate" in q) and ("模型" in q or "recipe" in ql):
            return "eval", {}, "evaluate_recipe_model"
        # 文献检索（优先于配体名匹配，避免“油酸相关文献”被当成单配体分析）
        if any(k in ql for k in ("文献", "evidence", "paper", "doi", "检索", "ligand exchange")):
            query = q
            for stop in ("找一下", "找", "查一下", "查", "搜索", "搜索一下", "文献", "证据"):
                query = query.replace(stop, "")
            return "lit", {"query": query.strip() or "ligand exchange CdSe", "limit": 5}, "search_literature"
        # 单配体分析（在文本中模糊匹配已知配体）
        found = self._match_ligands_in_text(q)
        if found:
            return "analyze", {"name": found[0], "matrix": self._matrix(ql)}, "analyze_ligand"
        # 默认：尝试按配体名分析
        matrix = self._matrix(ql)
        return "analyze", {"name": q.strip()[:40] or None, "matrix": matrix}, "analyze_ligand"

    @staticmethod
    def _matrix(ql):
        for m in ("pmma", "cop", "pdms_silicone", "aqueous", "toluene"):
            if m in ql:
                return m.upper() if m in ("cop",) else m
        return "COC"

    # ---------------- offline rendering ----------------
    def _render_offline(self, tool_name, res):
        if not res.get("ok", True):
            return f"工具调用失败：{res.get('error')}"
        if tool_name == "analyze_ligand":
            d = res["descriptor"]; c = res["compatibility"]
            lines = [f"【配体分析】{d.get('chinese_name') or d.get('canonical') or d.get('input_name')}",
                     f"- 描述符来源：{d.get('descriptor_source')}；头基：{d.get('headgroup')}；"
                     f"结合类型：{d.get('binding_class')}；链长碳数：{d.get('chain_carbons')}",
                     f"- {c.get('matrix_full_name')} 筛选级相容性：{c.get('score')} ({c.get('grade')}) "
                     f"[source_type=heuristic_screening，不是实测性能]"]
            for x in (c.get("rationale") or []):
                lines.append(f"  · {x}")
            ev = res.get("evidence", {}).get("results", [])
            lines.append(f"- 文献证据（{len(ev)} 条，标题+摘要级线索）：")
            for e in ev[:3]:
                lines.append(f"  · [{e.get('doi') or e.get('paper_id')}] {e.get('title')}")
            ph = res.get("patent_hits", {}).get("results", [])
            if ph:
                lines.append("- 专利样本命中（32件定向样本，非全量）：")
                for p in ph[:2]:
                    lines.append(f"  · [{p.get('publication_number')}] {p.get('title')}")
            if res.get("next_steps"):
                lines.append("- 人工核查清单：")
                for s in res["next_steps"]:
                    lines.append(f"  · {s}")
            lines.append("- 提醒：启发式分数不可当作实测数据；定量结论须回原文图表定位。")
            return "\n".join(lines)
        if tool_name == "recommend_ligands":
            lines = [f"【{res.get('matrix')} 相容性初筛排序】（启发式排查优先级，不是性能排名）"]
            for i, r in enumerate(res.get("ranking", []), 1):
                lines.append(f"{i}. {r['candidate']} ({r['canonical']}) score={r['score']} grade={r['grade']}"
                             f" DOI={','.join([d for d in r['top_evidence_dois'] if d][:2]) or '无'}")
            lines.append(res.get("disclaimer", ""))
            return "\n".join(lines)
        if tool_name == "search_literature":
            lines = [f"【文献检索】命中 {len(res.get('results', []))} 条（语料 {res.get('source_csv')}，共 {res.get('n_rows_loaded')} 行）"]
            for e in res.get("results", []):
                lines.append(f"- [{e.get('doi') or e.get('paper_id')}] {e.get('title')} ({e.get('year')})")
                if e.get("snippet"):
                    lines.append(f"  {e['snippet'][:180]}")
            lines.append("文献片段仅作检索线索，不作数值结论。")
            return "\n".join(lines)
        if tool_name == "search_patents":
            lines = [f"【专利样本检索】命中 {len(res.get('results', []))} 条", res.get("warning", "")]
            for p in res.get("results", []):
                lines.append(f"- [{p['publication_number']}] {p['title']}")
            return "\n".join(line for line in lines if line)
        if tool_name == "fit_spectrum_csv":
            return (f"【光谱拟合】峰位 {res.get('peak_nm')} nm，FWHM {res.get('fwhm_nm')} nm，"
                    f"方法 {res.get('method')}，RMSE {res.get('rmse')} [computed_from_spectrum]")
        if tool_name == "predict_recipe":
            p = res["predictions"]
            return (f"【配方预测】Peak {p['Peak_nm']['mean']} ± {p['Peak_nm']['std']} nm，"
                    f"FWHM {p['FWHM_nm']['mean']} ± {p['FWHM_nm']['std']} nm [model_prediction]\n"
                    + "；".join(res.get("warnings", [])))
        if tool_name == "evaluate_recipe_model":
            t = res["targets"]
            return (f"【模型评估】{res.get('dataset')}\n"
                    f"- Peak_nm MAE={t['Peak_nm'].get('mae')} nm\n- FWHM_nm MAE={t['FWHM_nm'].get('mae')} nm")
        return json.dumps(res, ensure_ascii=False, indent=2)
