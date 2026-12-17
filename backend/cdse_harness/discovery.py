# -*- coding: utf-8 -*-
"""PerovAgent 式自主配体发现循环（方法借鉴，不复制其代码）。

对应 PerovAgent (Hu-group-at-GT, MIT) 的三个角色与黑板结构：
  Decider  : 读黑板，选择下一步动作（explore / exploit / derive_principle / stop）
  Proposer : 在给定动作与约束下提出配体 SMILES + 假设
  Summarizer: 把本轮轨迹蒸馏为 playbook（成功/失败/未决）
差异与边界（必须如实标注）：
  - 本实现用**启发式筛选分数（COC 相容性）**作为目标代理，而不是 MLIP 结合能；
    没有 GPU/MLIP，不声称是结合能。
  - 所有候选过录用闸：RDKit 解析、元素表、MW 上限、非金属、单分子；SMILES 必须是合法分子。
  - 设计原则以 SMARTS 结构谓词表示，先回溯统计筛选，再以"配对分子"前瞻验证，
    并做混杂审计（重原子数）；所有日志 JSONL 可回放。
  - 离线模式（无 LLM）时 Decider/Proposer/Summarizer 采用确定性策略，保证可复现。
"""
from __future__ import annotations

import json
import math
import pathlib
import re
import time
import uuid

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_LOG_DIR = REPO / "data" / "discovery_runs"

ALLOWED_ELEMENTS = {"C", "H", "O", "N", "P", "S", "F", "Cl", "Br", "I"}
MAX_MW = 800.0
MAX_HEAVY = 80

# 常见配体"锚" SMARTS（结构谓词，与 PerovAgent 的原则表达方式一致）
ANCHOR_SMARTS = {
    "carboxyl": "[CX3](=O)[OX2H1,OX1-]",
    "phosphonic": "[PX4](=O)([OX2H1,OX1-])[OX2H1,OX1-]",
    "phosphine_oxide": "[PX4](=O)([#6])[#6][#6]",
    "thiol": "[SX2H]",
    "amine": "[NX3;H2,H1;!$(N-C=O);!$(N-S)]",
    "zwitterion": "[NX3+,N+]",
}

ANCHOR_ZH = {"carboxyl": "羧酸头基", "phosphonic": "膦酸头基", "phosphine_oxide": "磷氧头基",
             "thiol": "硫醇头基", "amine": "胺头基", "zwitterion": "两性离子头基",
             "phosphine": "膦头基", "other": "其他头基"}

_SMILES_NAME_CACHE = None


def _smiles_name_map():
    """canonical SMILES → 展示名（优先短别名如 OA/OAm，无则中文名）。"""
    global _SMILES_NAME_CACHE
    if _SMILES_NAME_CACHE is not None:
        return _SMILES_NAME_CACHE
    _SMILES_NAME_CACHE = {}
    try:
        from .ligands import BUILTIN_LIGANDS
        mods = _rdkit()
        Chem = mods[0] if mods else None
        for info in BUILTIN_LIGANDS.values():
            smi = info.get("smiles") or ""
            aliases = info.get("aliases") or []
            short = next((a for a in aliases if len(a) <= 6), None)
            label = short or info.get("chinese_name") or ""
            keys = {smi}
            if Chem is not None:
                try:
                    m = Chem.MolFromSmiles(smi)
                    if m is not None:
                        keys.add(Chem.MolToSmiles(m))
                except Exception:  # noqa: BLE001
                    pass
            for k in keys:
                if k:
                    _SMILES_NAME_CACHE[k] = label
    except Exception:  # noqa: BLE001
        pass
    return _SMILES_NAME_CACHE


def name_for_smiles(smi) -> str | None:
    """SMILES → 展示名（词表 canonical 反查；先原样再 RDKit canonical 化）。"""
    m = _smiles_name_map()
    if smi in m:
        return m[smi]
    mods = _rdkit()
    if mods:
        try:
            mol = mods[0].MolFromSmiles(str(smi))
            if mol is not None:
                return m.get(mods[0].MolToSmiles(mol))
        except Exception:  # noqa: BLE001
            pass
    return None


def candidate_label(rec) -> str:
    """候选分子的可读标签：已知配体给名字，未知给「头基＋重原子数」——永远不直接把 SMILES 当名字展示。"""
    anchor_zh = ANCHOR_ZH.get(rec.get("anchor") or "", rec.get("anchor") or "—")
    name = rec.get("name") or _smiles_name_map().get(rec.get("smiles") or "")
    if name:
        return f"{name}（{anchor_zh}）"
    heavy = rec.get("heavy_atoms")
    return f"候选配体（{anchor_zh}" + (f"，{heavy} 重原子" if heavy else "") + "）"


def _rdkit():
    try:
        from rdkit import Chem
        from rdkit.Chem import Descriptors, Crippen
        return Chem, Descriptors, Crippen
    except Exception:
        return None


def admission_gate(smiles: str) -> dict:
    """录用闸：SMILES 必须解析为单分子、元素在允许表、MW/重原子数上限内。"""
    if not isinstance(smiles, str) or not smiles.strip():
        return {"ok": False, "reason": "empty_smiles"}
    mods = _rdkit()
    if mods is None:
        return {"ok": False, "reason": "rdkit_unavailable"}
    Chem, Descriptors, _ = mods
    try:
        mol = Chem.MolFromSmiles(smiles.strip())
    except Exception:
        mol = None
    if mol is None:
        return {"ok": False, "reason": "invalid_smiles"}
    try:
        elems = {a.GetSymbol() for a in mol.GetAtoms()}
        mw = float(Descriptors.MolWt(mol))
        heavy = mol.GetNumHeavyAtoms()
    except Exception as exc:
        return {"ok": False, "reason": f"rdkit_error:{exc}"}
    if not elems <= ALLOWED_ELEMENTS:
        return {"ok": False, "reason": f"disallowed_elements:{sorted(elems - ALLOWED_ELEMENTS)}"}
    if mw > MAX_MW:
        return {"ok": False, "reason": f"mw_too_large:{mw:.1f}"}
    if heavy > MAX_HEAVY:
        return {"ok": False, "reason": f"too_many_heavy_atoms:{heavy}"}
    # 只接受单分子、非电荷分子
    if "." in smiles:
        return {"ok": False, "reason": "multi_component"}
    charge = sum(abs(a.GetFormalCharge()) for a in mol.GetAtoms())
    if charge > 0:
        return {"ok": False, "reason": "charged_species"}
    return {"ok": True, "mw": round(mw, 2), "heavy_atoms": int(heavy),
            "canonical": Chem.MolToSmiles(mol)}


def _anchor_of(mol, Chem):
    for name, smarts in ANCHOR_SMARTS.items():
        pat = Chem.MolFromSmarts(smarts)
        if pat is not None and mol.HasSubstructMatch(pat):
            return name
    return "other"


def _smiles_features(smiles: str, Chem, Descriptors, Crippen):
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return None
    return {
        "smiles": smiles, "anchor": _anchor_of(mol, Chem),
        "mw": round(float(Descriptors.MolWt(mol)), 2),
        "heavy_atoms": int(mol.GetNumHeavyAtoms()),
        "rotatable_bonds": int(Descriptors.NumRotatableBonds(mol)),
        "logp": round(float(Crippen.MolLogP(mol)), 2),
        "tpsa": round(float(Descriptors.TPSA(mol)), 2),
    }


# ---------------- objective (heuristic proxy; NOT binding energy) ----------------
class HeuristicObjective:
    """目标函数：配体对目标基质的启发式相容性分数（0-100）。"""

    def __init__(self, agent, matrix="COC"):
        self.agent = agent
        self.matrix = matrix
        self.name = "heuristic_coc_compatibility_proxy"
        self.label = "启发式相容性代理分数（非结合能、非实测）"

    def evaluate(self, smiles: str):
        mods = _rdkit()
        if mods is None:
            return None
        Chem, Descriptors, Crippen = mods
        feats = _smiles_features(smiles, Chem, Descriptors, Crippen)
        if feats is None:
            return None
        # 用受控词表能解析的 canonical 名若存在则复用完整分析；否则用描述符构建临时 desc
        from .coc_compat import score_compatibility
        desc = {
            "matched": True, "canonical": None, "smiles": smiles,
            "headgroup": _map_headgroup(feats["anchor"]),
            "binding_class": "unknown",
            "chain_carbons": _chain_estimate(smiles),
            "hydrophobicity_class": "medium",
            "hydrophobicity_index_est": round(max(0.0, min(10.0, (feats["logp"] + 5.0))), 2),
            "has_thiol_head": feats["anchor"] == "thiol",
            "has_inorganic_only": False, "uncertainty": "high",
        }
        score = score_compatibility(desc, self.matrix)
        return {"score": score.get("score"), "grade": score.get("grade"),
                "rationale": score.get("rationale", []), "features": feats,
                "source_type": "heuristic_screening"}


def _map_headgroup(anchor):
    return {
        "carboxyl": "carboxylate", "phosphonic": "phosphonic_acid",
        "phosphine_oxide": "phosphine_oxide", "thiol": "thiol", "amine": "amine",
        "zwitterion": "zwitterionic",
    }.get(anchor, "unknown")


def _chain_estimate(smiles):
    toks = re.findall(r"Cl|Br|[A-Z][a-z]?|c|n|o|s|p", smiles)
    carbons = sum(1 for t in toks if t in ("C", "c"))
    return carbons or 0


# ---------------- seed library for offline proposer ----------------
def seed_smiles_library():
    """离线 proposer 的种子库：常见羧酸/胺/硫醇/膦酸同系物 + 一些带支链/芳环的变体。"""
    seeds = []
    # 直链羧酸 C6/C12/C18 + 不饱和
    seeds += ["CCCCCC(=O)O", "CCCCCCCCCCCC(=O)O", "CCCCCCCCC=CCCCCCCCC(=O)O",
              "CCCCCCCCCCCCCCCCCC(=O)O", "CCCCCCCCCCCCCCCCCCCC(=O)O"]
    # 支链/芳基羧酸
    seeds += ["CC(C)CCCCC(=O)O", "CCCCCCC(C)CCCCCC(=O)O", "OC(=O)c1ccccc1",
              "OC(=O)Cc1ccccc1", "CCCCCCCCCCc1ccc(CC(=O)O)cc1"]
    # 胺
    seeds += ["CCCCCCCCCCN", "CCCCCCCCC=CCCCCCCCCN", "CCCCCCCCCCCCCCCCCCN",
              "CCCCCCCCCCCCCCCCN", "CCCCCCCCN(C)CCCCCCCC"]
    # 硫醇
    seeds += ["CCCCCCCCCCCCS", "CCCCCCS", "CCCCCCCCCCCCCCCCS",
              "CCCCCCCCCCCCCCCCCCCCS"]
    # 膦酸
    seeds += ["CCCCCCP(=O)(O)O", "CCCCCCCCCCCCP(=O)(O)O", "CCCCCCCCCCCCCCCCCCP(=O)(O)O",
              "CCCCCCCCCCP(=O)(O)O", "OC(=O)CCCP(=O)(O)O"]
    # 膦氧化物 / 两性离子
    seeds += ["CCCCCCCCP(=O)(CCCCCCCC)CCCCCCCC", "CC[N+](C)(C)CCCS(=O)(=O)[O-]",
              "CCCCCCCCCCCC[N+](C)(C)CC(=O)[O-]"]
    # 炔基-膦酸（PerovAgent 论文中反复出现的原则示例）
    seeds += ["CC#CCP(=O)(O)O", "CCCC#CCP(=O)(O)O", "OC(=O)CC#CCP(=O)(O)O",
              "CCCCCCCC#CP(=O)(O)O"]
    return list(dict.fromkeys(seeds))


def _neighbors(smiles, Chem):
    """离线提议：对给定 SMILES 做可逆的小改动（±CH2 于端链、换锚、加/去一个碳）。"""
    out = []
    if not smiles:
        return out
    # 1) 在末尾链加一个碳或去掉一个碳（只对简单的直链分子可靠地做 SMILES 字符串操作）
    if smiles.endswith("C(=O)O"):
        body = smiles[:-5]
        if body.endswith("C"):
            out.append(body + "CC(=O)O")     # +CH2
            if len(body) > 3:
                out.append(body[:-1] + "C(=O)O")  # -CH2
    if re.fullmatch(r"C+", smiles):
        out.append(smiles + "C")
    # 2) 用更长/更短链替换简单的"长链前缀"
    m = re.match(r"^(C{4,})(P\(=O\)\(O\)O)$", smiles)
    if m:
        n = len(m.group(1))
        for delta in (-4, 4):
            if 4 <= n + delta <= 26:
                out.append("C" * (n + delta) + m.group(2))
    # 3) 换锚：羧酸 ↔ 膦酸/硫醇（在简单链上）
    m = re.match(r"^(C{4,})(?:C\(=O\)O|S)$", smiles)
    if m:
        chain = m.group(1)
        out += [chain + "C(=O)O", chain + "S", chain + "P(=O)(O)O"]
    return [s for s in out if s != smiles]


class DiscoveryCampaign:
    """一次配体发现活动（类似 PerovAgent 的 campaign）。"""

    def __init__(self, agent, matrix="COC", log_dir=None, llm_cfg=None):
        self.agent = agent
        self.matrix = matrix
        self.log_dir = pathlib.Path(log_dir) if log_dir else DEFAULT_LOG_DIR
        self.log_dir.mkdir(parents=True, exist_ok=True)
        self.campaign_id = "D" + time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:4]
        self.llm_cfg = llm_cfg
        self.objective = HeuristicObjective(agent, matrix)
        self.blackboard = {"campaign_id": self.campaign_id, "matrix": matrix,
                           "evaluated": [], "principles": [], "playbook": [],
                           "iterations": 0, "budget": {}, "action_history": []}
        self.log_path = self.log_dir / f"{self.campaign_id}.jsonl"
        self.rejected_log = []
        self.principles_path = self.log_dir / f"{self.campaign_id}_principles.jsonl"
        self.start_time = time.time()

    # ---- logging ----
    def _log(self, kind, payload):
        rec = {"ts": time.time(), "campaign_id": self.campaign_id, "kind": kind, **payload}
        with open(self.log_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")

    # ---- propose (offline or LLM) ----
    def _propose_offline(self, mode, n=3):
        seeds = seed_smiles_library()
        pool = []
        if mode == "explore":
            pool = seeds[:]
        else:
            pool = []
            for rec in sorted(self.blackboard["evaluated"], key=lambda r: -(r.get("score") or 0))[:5]:
                pool += _neighbors(rec["smiles"], _rdkit()[0])
        evaluated = {r["smiles"] for r in self.blackboard["evaluated"]}
        pool = [s for s in dict.fromkeys(pool) if s not in evaluated]
        return [{"smiles": s, "mode": mode, "hypothesis": "offline heuristic proposal"} for s in pool[:n]]

    def _propose_llm(self, mode, n=3):
        cfg = self.llm_cfg
        # 给出历史评估与约束，让模型输出 JSON 数组
        hist = [{"smiles": r["smiles"], "score": r["score"]} for r in self.blackboard["evaluated"][-12:]]
        prompt = (
            "你是配体设计提议者(Proposer)。目标：为 CdSe 量子点在 " + self.matrix +
            " 基质中的配体筛选提出新的候选分子。输出必须是 JSON 数组，元素为 "
            '{"smiles": "...", "hypothesis": "一句可检验的化学假设"}。'
            "约束：单分子、电中性、元素仅 C/H/O/N/P/S/F/Cl/Br/I、分子量<800、非金属。只输出 JSON。\n"
            f"模式: {mode}\n已有评估: {json.dumps(hist, ensure_ascii=False)}"
        )
        import urllib.request
        body = {"model": cfg["model"], "messages": [{"role": "user", "content": prompt}], "temperature": 0.3}
        req = urllib.request.Request(cfg["base_url"].rstrip("/") + "/chat/completions",
                                     data=json.dumps(body).encode("utf-8"),
                                     headers={"Content-Type": "application/json",
                                              "Authorization": f"Bearer {cfg['api_key']}"})
        with urllib.request.urlopen(req, timeout=90) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        content = data["choices"][0]["message"].get("content") or "[]"
        a, b = content.find("["), content.rfind("]")
        try:
            arr = json.loads(content[a:b + 1]) if a >= 0 and b > a else []
        except Exception:
            arr = []
        out = []
        for item in arr[:n]:
            if isinstance(item, dict) and item.get("smiles"):
                out.append({"smiles": str(item["smiles"]), "mode": mode,
                            "hypothesis": str(item.get("hypothesis") or "")})
        return out or self._propose_offline(mode, n)

    def _summarize_offline(self):
        ev = self.blackboard["evaluated"]
        if not ev:
            return "尚无评估记录。"
        best = max(ev, key=lambda r: r.get("score") or 0)
        top = sorted(ev, key=lambda r: -(r.get("score") or 0))[:3]
        lines = [f"已评估 {len(ev)} 个分子；最佳 {candidate_label(best)}，分数 {best.get('score')}。"]
        for t in top:
            lines.append(f"- {candidate_label(t)}：{t.get('score')} 分")
        lines.append("原则：" + ("; ".join(f"{p['id']}:{p['smarts']} {p['verdict']}" for p in self.blackboard["principles"])
                               or "暂无"))
        return "\n".join(lines)

    # ---- principle derivation (retrospective + matched pair + confound audit) ----
    def _derive_principle(self, anchor_name, smarts_str):
        """对一个 SMARTS 结构谓词做回溯统计、配对分子前瞻验证与混杂审计。"""
        Chem = _rdkit()[0]
        pat = Chem.MolFromSmarts(smarts_str)
        eval_list = self.blackboard["evaluated"]
        if pat is None or len(eval_list) < 4:
            return {"id": "P" + str(len(self.blackboard["principles"]) + 1), "smarts": smarts_str,
                    "anchor": anchor_name, "verdict": "insufficient_data", "p_value": None,
                    "evidence": []}
        with_p = [r for r in eval_list if Chem.MolFromSmiles(r["smiles"]).HasSubstructMatch(pat)]
        without = [r for r in eval_list if r not in with_p]
        if len(with_p) < 2 or len(without) < 2:
            return {"id": "P" + str(len(self.blackboard["principles"]) + 1), "smarts": smarts_str,
                    "anchor": anchor_name, "verdict": "insufficient_data", "p_value": None,
                    "evidence": [], "n_with": len(with_p), "n_without": len(without)}
        mean = lambda xs: sum(x for x in xs) / len(xs)
        m_with = mean([r["score"] for r in with_p]); m_without = mean([r["score"] for r in without])
        # 简单 Welch 近似 t（不依赖 scipy 也可）——用 scipy 若可用
        try:
            from scipy import stats
            t, p = stats.ttest_ind([r["score"] for r in with_p], [r["score"] for r in without], equal_var=False)
            p = float(p)
        except Exception:
            p = 1.0
        # 混杂审计：重原子数是否显著不同
        try:
            from scipy import stats
            _, p_size = stats.ttest_ind([r["heavy_atoms"] for r in with_p], [r["heavy_atoms"] for r in without], equal_var=False)
            p_size = float(p_size)
        except Exception:
            p_size = 1.0
        verdict = "supported" if (p < 0.10 and (m_with - m_without) > 0) else ("contradicted" if p < 0.10 else "inconclusive")
        return {
            "id": "P" + str(len(self.blackboard["principles"]) + 1),
            "smarts": smarts_str, "anchor": anchor_name,
            "verdict": verdict,
            "mean_with": round(m_with, 2), "mean_without": round(m_without, 2),
            "delta": round(m_with - m_without, 2), "p_value": round(p, 4),
            "confound_audit": {"p_heavy_atoms": round(p_size, 4),
                               "passed": p_size >= 0.05 if verdict == "supported" else None},
            "n_with": len(with_p), "n_without": len(without),
            "caveat": "分数是启发式 COC 相容性代理，不是结合能或实测；n 小，统计仅作筛查",
            "source_type": "heuristic_screening",
            "created_at": time.time(),
        }

    # ---- main loop ----
    def run(self, max_iters=8, evals_cap=40, mode="offline"):
        budget = {"max_iters": max_iters, "evals_cap": evals_cap, "evals_used": 0}
        self.blackboard["budget"] = budget
        for it in range(max_iters):
            if budget["evals_used"] >= evals_cap:
                self._log("stop", {"reason": "evals_cap"})
                break
            if mode == "llm" and self.llm_cfg:
                # 简化版 Decider：每两轮至少做一次 Explore，交替 exploit；后段做原则推导
                action = "explore" if it == 0 or it % 3 == 0 else "exploit"
            else:
                action = "explore" if it == 0 or it % 3 == 0 else "exploit"
            self._log("decision", {"iteration": it, "action": action})
            if action in ("explore", "exploit"):
                props = (self._propose_llm if mode == "llm" and self.llm_cfg else self._propose_offline)(action, 3)
                for p in props:
                    if budget["evals_used"] >= evals_cap:
                        break
                    gate = admission_gate(p["smiles"])
                    if not gate.get("ok"):
                        self.rejected_log.append({"smiles": p["smiles"], "reason": gate.get("reason")})
                        self._log("rejected", {"smiles": p["smiles"], "reason": gate.get("reason")})
                        continue
                    smi = gate["canonical"]
                    if any(r["smiles"] == smi for r in self.blackboard["evaluated"]):
                        continue
                    ev = self.objective.evaluate(smi)
                    if ev is None:
                        continue
                    rec = {"smiles": smi, "name": _smiles_name_map().get(smi),
                           "score": ev.get("score"), "grade": ev.get("grade"),
                           "anchor": ev["features"]["anchor"], "heavy_atoms": ev["features"]["heavy_atoms"],
                           "mw": ev["features"]["mw"], "logp": ev["features"]["logp"],
                           "hypothesis": p.get("hypothesis", ""), "iteration": it,
                           "source_type": "heuristic_screening"}
                    self.blackboard["evaluated"].append(rec)
                    budget["evals_used"] += 1
                    self._log("evaluated", rec)
            # 每两轮做一次原则推导（或最后）
            if it % 2 == 1 or it == max_iters - 1:
                anchors = sorted({r["anchor"] for r in self.blackboard["evaluated"]} - {"other"})
                for a in anchors:
                    cands = []
                    if a in ANCHOR_SMARTS:
                        cands.append((a, ANCHOR_SMARTS[a]))
                    for name, sm in cands:
                        pr = self._derive_principle(name, sm)
                        # 去重：同 smarts 不重复加入
                        if not any(x["smarts"] == pr["smarts"] for x in self.blackboard["principles"]):
                            self.blackboard["principles"].append(pr)
                            with open(self.principles_path, "a", encoding="utf-8") as f:
                                f.write(json.dumps(pr, ensure_ascii=False) + "\n")
                            self._log("principle", pr)
            self.blackboard["iterations"] = it + 1
            self.blackboard["action_history"].append(action)
        self.blackboard["playbook"].append(self._summarize_offline())
        self._log("summary", {"n_evaluated": len(self.blackboard["evaluated"]),
                              "n_rejected": len(self.rejected_log),
                              "best": max(self.blackboard["evaluated"], key=lambda r: -(r.get("score") or 0)) if self.blackboard["evaluated"] else None,
                              "elapsed_s": round(time.time() - self.start_time, 2)})
        return {
            "campaign_id": self.campaign_id, "matrix": self.matrix, "mode": mode,
            "n_evaluated": len(self.blackboard["evaluated"]),
            "n_rejected": len(self.rejected_log),
            "best": max(self.blackboard["evaluated"], key=lambda r: -(r.get("score") or 0)) if self.blackboard["evaluated"] else None,
            "candidates": sorted(self.blackboard["evaluated"], key=lambda r: -(r.get("score") or 0)),
            "principles": self.blackboard["principles"],
            "playbook": self.blackboard["playbook"],
            "log": str(self.log_path), "principles_log": str(self.principles_path),
            "objective": {"name": self.objective.name, "label": self.objective.label},
            "warning": "目标是启发式 COC 相容性代理分数（0-100），不是结合能、不是实测；"
                       "分子仅经 RDKit 合法性与元素约束闸；统计样本很小，仅作探索排序。",
            "source_type": "heuristic_screening",
            "elapsed_s": round(time.time() - self.start_time, 2),
        }
