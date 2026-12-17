---
name: ligand-discovery
description: PerovAgent 式配体发现循环（探索/利用、录用闸、SMARTS 设计原则统计）；目标为启发式相容性代理分数。
---

# 配体发现活动

触发：用户说"配体发现/discovery/自主发现"，或询问候选新配体。

步骤：
1. 以 `discovery run`（/api/discovery/run 或 `DiscoveryCampaign`）执行：Explore/Exploit 提议 → RDKit 录用闸 → 目标打分 → 原则统计。
2. 目标函数是 COC 相容性启发式分数（0-100），不是结合能，不冒充实测。
3. 原则以 SMARTS 谓词表达：with/without 均值差、Welch t 检验 p 值、重原子数混杂审计；样本小只作筛查。
4. 输出最佳候选表 + 原则台账 + JSONL 日志路径，明确"须实验验证"。

红线：不做 DFT/MLIP 结合能；不宣称理论预测；所有候选必须过合法性与元素/MW 限制闸。
