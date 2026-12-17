# -*- coding: utf-8 -*-
"""配体描述符计算。

策略：
- 已知配体(词表命中)：用内置词表字段 + 启发式亲油指数估计
  (descriptor_source='builtin_table_heuristic')。
- 用户给定 SMILES 且装有 RDKit 时：真计算 MolLogP/TPSA/MW
  (descriptor_source='rdkit')。
- 用户给定 SMILES 但无 RDKit：只数碳原子数估链长，
  descriptor_source='smiles_heuristic_no_rdkit'，并给出警告。

所有启发式估计均为**筛选级**数值：可用于同口径内排序比较，
不可引用为物性常数，更不可冒充实测值。
"""
import re

from .ligands import get_ligand, resolve_ligand

# 头基对亲油亲水贡献的定性修正(启发式, 仅用于内部排序)
_HEAD_POLARITY = {
    "carboxylate": -1.0, "amine": -0.6, "phosphine": -0.2,
    "phosphine_oxide": -1.2, "thiol": -0.4, "phosphonic_acid": -1.6,
    "zwitterionic": -3.0, "halide": -2.0, "varies": 0.0,
}
_HYDRO_CLASS = {"high": 1.0, "medium": 0.6, "low": 0.25}


def _estimate_hydrophobicity_index(chain_carbons, hydrophobicity, headgroup):
    """启发式亲油指数: 每碳 +0.35, 头基极性扣分, 归一化到约 0..10 内部尺度。"""
    if chain_carbons is None:
        base = {"high": 7.0, "medium": 5.0, "low": 2.0}.get(hydrophobicity, 5.0)
        return round(max(0.0, min(10.0, base + _HEAD_POLARITY.get(headgroup, 0.0))), 2)
    score = 0.35 * float(chain_carbons) + _HEAD_POLARITY.get(headgroup, 0.0)
    score += {"high": 1.0, "medium": 0.4, "low": -0.5}.get(hydrophobicity, 0.0)
    return round(max(0.0, min(10.0, score)), 2)


def _count_carbons_in_smiles(smiles):
    if not smiles:
        return None
    # 粗数: 大写 C(排除 Cl/Ca 等以 C 开头但第二字母小写的元素时近似处理)
    tokens = re.findall(r"Cl|Br|[A-Z][a-z]?|c|n|o|s|p", smiles)
    carbons = sum(1 for t in tokens if t in ("C", "c"))
    return carbons or None


def _rdkit_descriptors(smiles):
    try:
        from rdkit import Chem
        from rdkit.Chem import Descriptors, Lipinski, Crippen
    except Exception:
        return None
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return {}
    return {
        "rdkit_mol_logp": round(float(Crippen.MolLogP(mol)), 3),
        "rdkit_tpsa": round(float(Descriptors.TPSA(mol)), 2),
        "rdkit_mw": round(float(Descriptors.MolWt(mol)), 2),
        "rdkit_rotatable_bonds": int(Lipinski.NumRotatableBonds(mol)),
    }


def describe_ligand(name=None, smiles=None):
    """返回配体描述符 dict。name 与 smiles 至少给一个。"""
    warnings = []
    canon, w = resolve_ligand(name) if name else (None, [])
    warnings.extend(w)
    info = get_ligand(canon) if canon else None

    if info is None and not smiles:
        return {
            "input_name": name, "canonical": None, "matched": False,
            "warnings": warnings + ["词表未命中该配体: 请提供 SMILES, 或先补受控词表行; 不要让模型猜结构"],
            "descriptor_source": "unmatched",
        }

    rdkit_desc = _rdkit_descriptors(smiles) if smiles else None
    if smiles and rdkit_desc is None:
        warnings.append("未安装 RDKit: 描述符为 SMILES 粗数启发式, 安装 rdkit 后自动升级为真计算")

    # 没有显式 SMILES 但词表有示例 SMILES 时, 用词表 SMILES 做 RDKit 计算(并标明来源)
    if not smiles and info and info.get("smiles"):
        smiles = info["smiles"]
        rdkit_desc = _rdkit_descriptors(smiles)
        if rdkit_desc:
            warnings.append("SMILES 来自受控词表示例结构, 描述符由 RDKit 计算")

    chain = (info or {}).get("chain_carbons_typical")
    if chain is None and smiles:
        chain = _count_carbons_in_smiles(smiles)
        if chain:
            warnings.append(f"链长由 SMILES 碳计数估计为 {chain}, 非测定值")

    hydrophobicity = (info or {}).get("hydrophobicity", "medium")
    headgroup = (info or {}).get("headgroup", "unknown")
    desc = {
        "input_name": name,
        "smiles": smiles,
        "canonical": canon,
        "matched": canon is not None,
        "chinese_name": (info or {}).get("chinese_name", ""),
        "headgroup": headgroup,
        "binding_class": (info or {}).get("binding_class", "unknown"),
        "chain_carbons": chain,
        "hydrophobicity_class": hydrophobicity,
        "hydrophobicity_index_est": _estimate_hydrophobicity_index(chain, hydrophobicity, headgroup),
        "has_thiol_head": headgroup == "thiol",
        "has_inorganic_only": headgroup == "halide",
        "uncertainty": "low" if (info and chain is not None) else "high",
        "notes": (info or {}).get("notes", "由用户 SMILES 估计, 头基/结合方式须人工确认"),
        "descriptor_source": ("rdkit" if rdkit_desc else
                              ("builtin_table_heuristic" if info else "smiles_heuristic_no_rdkit")),
        "warnings": warnings,
    }
    if rdkit_desc:
        desc.update(rdkit_desc)
        # 有真 logP 时以真值主导亲油判断
        desc["hydrophobicity_index_est"] = round(max(0.0, min(10.0, rdkit_desc.get("rdkit_mol_logp", 5.0) + 5.0)), 2)
    return desc
