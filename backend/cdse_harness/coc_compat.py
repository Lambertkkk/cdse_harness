# -*- coding: utf-8 -*-
"""基质相容性初筛(启发式)。

重要边界：本模块输出是**筛选级排查分数**，由描述符与基质极性的定性
匹配规则构成，用于决定“先试哪个、重点查哪条文献证据”，不是分散度、
雾度或 PLQY 的预测值 output。任何对外引用必须带 uncertainty 与
source_type='heuristic_screening'。
"""
MATRIX_PROFILES = {
    # polarity_index: 0=极非极性 .. 10=强极性/水相; ideal_logp 为该基质中
    # 配体尾链亲油指数的经验理想区间(启发式)
    "COC": dict(full_name="环烯烃共聚物 cyclic olefin copolymer", polarity_index=1.0,
                ideal_hydro_index=(6.0, 10.0), kind="nonpolar_glassy",
                notes="非极性烃类、透明低吸湿; 牌号/Tg 须以厂家数据表为准, 本工具不预设牌号",
                process_note="熔融加工温度高, 配体脱附风险须单独核查; MVP 先走溶液法基线"),
    "COP": dict(full_name="环烯烃聚合物 cyclic olefin polymer", polarity_index=1.0,
                ideal_hydro_index=(6.0, 10.0), kind="nonpolar_glassy",
                notes="与 COC 近缘, 同口径处理; 具体牌号物性以厂家数据表为准", process_note="同 COC"),
    "PMMA": dict(full_name="聚甲基丙烯酸甲酯", polarity_index=5.0,
                 ideal_hydro_index=(3.5, 7.5), kind="polar_ester",
                 notes="中等极性酯基基质, 近邻对照基质", process_note="常用溶液法验证"),
    "PDMS_silicone": dict(full_name="聚二甲基硅氧烷/硅胶", polarity_index=2.0,
                          ideal_hydro_index=(5.0, 10.0), kind="nonpolar_flexible",
                          notes="非极性柔性基质, 近邻对照", process_note="硫化/固化温度须按体系核查"),
    "aqueous": dict(full_name="水相", polarity_index=10.0,
                    ideal_hydro_index=(0.0, 3.0), kind="polar_aqueous",
                    notes="强极性体系: 两性离子/亲水配体占优", process_note="与配体交换水相转移文献对应"),
    "toluene": dict(full_name="甲苯等非极性溶剂", polarity_index=1.5,
                    ideal_hydro_index=(5.5, 10.0), kind="nonpolar_solvent",
                    notes="胶体分散验证的常用溶剂环境", process_note="仅作分散性环境参考"),
}


def _grade(score):
    return "A" if score >= 75 else "B" if score >= 55 else "C" if score >= 35 else "D"


def score_compatibility(descriptor, matrix="COC"):
    """descriptor 来自 descriptors.describe_ligand。返回筛查 dict。"""
    prof = MATRIX_PROFILES.get(matrix.upper())
    if prof is None:
        raise ValueError(f"未知基质 {matrix}, 可选: {', '.join(MATRIX_PROFILES)}")
    if not descriptor.get("matched") and descriptor.get("canonical") is None and not descriptor.get("smiles"):
        return {"matrix": matrix, "score": None, "grade": "?", "components": {},
                "rationale": ["配体未匹配词表且无 SMILES, 无法评分; 先补结构信息"],
                "recommended_checks": ["提供配体全名或 SMILES 后重试"],
                "source_type": "heuristic_screening", "uncertainty": "high"}

    hydro = descriptor.get("hydrophobicity_index_est", 5.0)
    lo, hi = prof["ideal_hydro_index"]
    rationale, checks = [], []

    # 1) 亲油匹配 (40 分)
    if lo <= hydro <= hi:
        s_hydro = 40.0
        rationale.append(f"亲油指数估计 {hydro} 落在 {matrix} 理想区间 [{lo}, {hi}] 内")
    else:
        dist = (lo - hydro) if hydro < lo else (hydro - hi)
        s_hydro = max(0.0, 40.0 - dist * 12.0)
        rationale.append(f"亲油指数估计 {hydro} 与 {matrix} 理想区间 [{lo}, {hi}] 距离 {dist:.1f}, 匹配弱")
        checks.append("核查该配体在非极性介质中的团聚/沉降文献证据, 并用 DLS 或目测浊度验证")

    # 2) 链长/位阻 (25 分): 非极性基质偏好 C12+ 提供空间位阻
    chain = descriptor.get("chain_carbons")
    if prof["polarity_index"] <= 2.5:  # 非极性基质
        if chain is None:
            s_chain = 10.0
            rationale.append("链长未知, 位阻项按中性低分计, 不确定性高")
            checks.append("确认配体链长后重算; 链长直接影响位阻稳定性")
        elif chain >= 12:
            s_chain = 25.0
            rationale.append(f"链长约 C{chain}, 长链位阻有利于非极性介质中防团聚")
        elif chain >= 8:
            s_chain = 16.0
            rationale.append(f"链长约 C{chain}, 位阻中等")
        elif chain > 0:
            s_chain = 6.0
            rationale.append(f"链长仅约 C{chain}, 位阻弱, 非极性基质中团聚风险先验高")
            checks.append("优先用长配体作对照; 短链样预期易团聚, 雾度风险高")
        else:
            s_chain = 2.0
            rationale.append("无有机尾链(纯无机钝化), 单独使用时非极性基质分散先验差")
            checks.append("考虑与长链有机配体复配或做配体交换方案, 并核对交换 PLQY 保持率文献")
    else:
        s_chain = 15.0
        rationale.append("极性/中极性基质下链长项不主导, 按中性计")

    # 3) 头基结合稳定性 (20 分) + 风险旗标
    head = descriptor.get("headgroup", "")
    if head == "thiol":
        s_head = 20.0
        rationale.append("硫醇头基结合强(X 型)")
        checks.append("必查: 该体系下硫醇是否引入陷阱/淬灭的文献证据, 以及交换前后 PLQY 配对数据")
    elif head in ("phosphonic_acid", "carboxylate"):
        s_head = 17.0
        rationale.append(f"{head} 头基结合较强")
    elif head == "amine":
        s_head = 12.0
        rationale.append("胺头基为 L 型动态结合, 稳定性中等, 加热/极性变化下易脱附")
        checks.append("核查加工温度下配体脱附与 PLQY 保持率证据")
    elif head == "zwitterionic":
        s_head = 10.0 if prof["polarity_index"] >= 5 else 4.0
        rationale.append("两性离子强极性, 与非极性基质先验不匹配" if prof["polarity_index"] <= 2.5 else "两性离子与极性体系相容先验较好")
    elif head == "halide":
        s_head = 8.0
        rationale.append("卤化物为无机 X 型钝化, 无位阻尾链")
    elif head == "varies":
        s_head = 8.0
        rationale.append("聚合物配体结构未定, 按低置信计")
    else:
        s_head = 12.0

    # 4) 已知风险扣分 (15 分基数)
    s_base = 15.0
    if descriptor.get("has_thiol_head"):
        s_base -= 5.0
        rationale.append("硫醇风险旗标扣 5 分(仅提示核查, 不等于判定不可用)")
    if head == "zwitterionic" and prof["polarity_index"] <= 2.5:
        s_base -= 5.0
        rationale.append("强极性头基与非极性基质扣 5 分")

    total = round(max(0.0, min(100.0, s_hydro + s_chain + s_head + s_base)), 1)
    uncertainty = descriptor.get("uncertainty", "high")
    return {
        "matrix": matrix.upper(), "matrix_full_name": prof["full_name"],
        "score": total, "grade": _grade(total),
        "components": {"hydrophobicity_match_40": round(s_hydro, 1),
                       "chain_steric_25": round(s_chain, 1),
                       "headgroup_binding_20": round(s_head, 1),
                       "base_minus_risk_flags_15": round(s_base, 1)},
        "rationale": rationale,
        "recommended_checks": checks,
        "process_note": prof.get("process_note", ""),
        "source_type": "heuristic_screening",
        "uncertainty": uncertainty,
        "disclaimer": "筛选级启发式分数, 不是分散度/雾度/PLQY 的预测值; 须以文献证据与实测验证",
    }
