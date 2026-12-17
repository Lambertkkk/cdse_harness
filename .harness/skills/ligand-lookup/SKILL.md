---
name: ligand-lookup
description: 查配体卡片、别名/头基、COC 等基质初筛与交换风险文献证据。
---

# 配体查询流程

触发：用户问某个配体（OA、OAm/OLA、TOP、TOPO、DDT、ODPA、DDAB…）是什么/能不能用于 COC/有什么风险。

步骤：
1. 用 `ligand_card` 或 `analyze_ligand` 获取头基、结合类型、链长、RDKit 描述符与初筛分数。
2. 用 `search_literature` 查该配体的 DOI 级证据；硫醇类必须检索"陷阱/淬灭/PLQY 变化"。
3. 输出明确区分：计算描述符 / 启发式初筛（非实测）/ 文献线索（标题+摘要级，须回原文）。

红线：启发式分数不是分散度/雾度/PLQY；词表未命中时不要猜结构，要求 SMILES 或补词表。
