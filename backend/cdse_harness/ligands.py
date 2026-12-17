# -*- coding: utf-8 -*-
"""配体受控词表与别名解析。

词表种子来自 CdSe_QD_KG_Project 的 vocab_ligands.csv / alias_table.csv
（项目自有数据），内置副本保证本仓库离线可跑；外部 CSV 可覆盖合并。
缩写歧义按原别名表处理：OA / DDT / TOP 命中时返回 warning，须结合上下文确认。
"""
import csv
import pathlib

# canonical -> 字段说明
# headgroup: 与表面结合的头基; binding_class: X/L/Z 型(胶体纳米晶常用分类)
# chain_carbons_typical: 代表性链长碳数(混合膦等为范围中值近似, 见 notes)
# hydrophobicity: high/medium/low 为尾链亲油程度的定性分级(非logP实测)
BUILTIN_LIGANDS = {
    "oleic_acid": dict(
        chinese_name="油酸", aliases=["OA", "oleic acid", "油酸"], smiles="CCCCCCCCC=CCCCCCCCC(=O)O",
        headgroup="carboxylate", binding_class="X-type",
        chain_carbons_typical=18, hydrophobicity="high",
        notes="C18:1 长不饱和链; CdSe 最常用配体之一"),
    "oleylamine": dict(
        chinese_name="油胺", aliases=["OLA", "OAm", "oleylamine", "油胺"], smiles="CCCCCCCCC=CCCCCCCCCN",
        headgroup="amine", binding_class="L-type",
        chain_carbons_typical=18, hydrophobicity="high",
        notes="C18:1 胺配体, 中等结合强度"),
    "tri-octylphosphine": dict(
        chinese_name="三辛基膦", aliases=["TOP", "trioctylphosphine", "三辛基膦"],
        smiles="CCCCCCCCP(CCCCCCCC)CCCCCCCC",
        headgroup="phosphine", binding_class="L-type",
        chain_carbons_typical=24, hydrophobicity="high",
        notes="3xC8; 兼作 Se 前驱体溶剂, 录入时须区分配体/溶剂角色"),
    "tri-octylphosphine_oxide": dict(
        chinese_name="三辛基膦氧化物", aliases=["TOPO", "trioctylphosphine oxide", "三辛基膦氧化物"],
        smiles="CCCCCCCCP(=O)(CCCCCCCC)CCCCCCCC",
        headgroup="phosphine_oxide", binding_class="L-type",
        chain_carbons_typical=24, hydrophobicity="medium",
        notes="P=O 头基极性高于 TOP, 三条 C8 尾链; 经典配体/溶剂体系"),
    "1-dodecanethiol": dict(
        chinese_name="十二硫醇", aliases=["DDT", "dodecanethiol", "1-dodecanethiol", "十二硫醇"],
        smiles="CCCCCCCCCCCCS",
        headgroup="thiol", binding_class="X-type",
        chain_carbons_typical=12, hydrophobicity="medium",
        notes="强结合硫醇; 文献中需核查其与空穴陷阱/PL淬灭的讨论, 不预设结论"),
    "phosphonic_acid_longchain": dict(
        chinese_name="长链膦酸(如ODPA)", aliases=["ODPA", "octadecylphosphonic acid", "膦酸", "长链膦酸"],
        smiles="CCCCCCCCCCCCCCCCCCP(=O)(O)O",
        headgroup="phosphonic_acid", binding_class="X-type",
        chain_carbons_typical=18, hydrophobicity="medium",
        notes="强多齿结合, 结合强度依赖链长与体系, 逐条以原文为准"),
    "short_chain_carboxylic_acid": dict(
        chinese_name="短链羧酸(示例类)", aliases=["hexanoic acid", "己酸", "short-chain carboxylic"],
        smiles="CCCCCC(=O)O",
        headgroup="carboxylate", binding_class="X-type",
        chain_carbons_typical=6, hydrophobicity="low",
        notes="短链对照类: 位阻小、胶体稳定性弱, 用作非极性基质不相容的对照示例"),
    "zwitterionic_ligand": dict(
        chinese_name="两性离子配体", aliases=["zwitterionic", "两性离子", "sulfobetaine"],
        smiles="CC[N+](C)(C)CCCS(=O)(=O)[O-]",
        headgroup="zwitterionic", binding_class="Z-type-related",
        chain_carbons_typical=None, hydrophobicity="low",
        notes="示例结构为磺基甜菜碱(SB)类; 强极性头基, 具体结构须按实际分子核查"),
    "halide_inorganic": dict(
        chinese_name="卤化物无机钝化(Cl/I)", aliases=["halide", "chloride passivation", "碘钝化", "氯钝化"],
        smiles="",
        headgroup="halide", binding_class="X-type(inorganic)",
        chain_carbons_typical=0, hydrophobicity="low",
        notes="无有机尾链: 表面钝化有效但单独使用时非极性聚合物中分散先验差"),
    "polymeric_ligand": dict(
        chinese_name="聚合物配体", aliases=["polymeric ligand", "聚合物配体", "polymer shell"],
        headgroup="varies", binding_class="varies",
        chain_carbons_typical=None, hydrophobicity="medium",
        notes="主链化学决定相容性, 未知结构时一律标 uncertainty=high"),
}

AMBIGUOUS_ABBREV = {
    "OA": "缩写 OA 可能指油酸, 也可能出现在氧化物语境; 须结合上下文确认 (原别名表口径)",
    "DDT": "材料语境下指十二硫醇; 该缩写在其他领域另有含义, 须确认语境",
    "TOP": "TOP 与 TOPO 易混, 注意词形",
}


def load_external_vocab(csv_path):
    """从受控词表 CSV 合并(同 canonical 以外部为准)。返回合并条数。"""
    p = pathlib.Path(csv_path)
    if not p.exists():
        return 0
    n = 0
    with open(p, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            canon = (row.get("canonical_name") or "").strip()
            if not canon:
                continue
            aliases = [a.strip() for a in (row.get("abbreviations") or "").split(";") if a.strip()]
            BUILTIN_LIGANDS[canon] = dict(
                chinese_name=row.get("chinese_name", ""), aliases=aliases,
                smiles=row.get("smiles", "") or "",
                headgroup=row.get("headgroup", ""), binding_class=row.get("binding_type", ""),
                chain_carbons_typical=None, hydrophobicity="medium",
                notes=row.get("notes", ""))
            n += 1
    return n


def _alias_index():
    idx = {}
    for canon, info in BUILTIN_LIGANDS.items():
        idx[canon.lower()] = canon
        idx[canon.replace("_", " ").lower()] = canon
        for a in info.get("aliases", []):
            idx[a.lower()] = canon
        zh = info.get("chinese_name", "")
        if zh:
            idx[zh.lower()] = canon
    return idx


def resolve_ligand(name):
    """name/别名/中文 -> (canonical 或 None, warnings)。"""
    if not name:
        return None, ["空输入"]
    key = str(name).strip()
    warnings = []
    if key in AMBIGUOUS_ABBREV:
        warnings.append(AMBIGUOUS_ABBREV[key])
    canon = _alias_index().get(key.lower())
    return canon, warnings


def get_ligand(canon):
    return BUILTIN_LIGANDS.get(canon)
