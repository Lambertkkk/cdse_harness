"""CdSe-QD Ligand-COC Agent harness.

面向 CdSe 胶体量子点配体与 COC 薄膜界面的可溯源分析工具：
配体描述符计算、COC 相容性初筛（启发式）、文献/专利证据检索、
光谱拟合、代理模型接口与盲标评测门。

红线：所有输出必须区分来源类型（computed / literature / heuristic /
model），禁止把启发式分数冒充实测值。
"""
__version__ = "0.1.0"
__all__ = ["QD_LigandAgent", "CdSeResearchAgent", "Blackboard"]

from .harness import QD_LigandAgent  # noqa: E402
from .agent import CdSeResearchAgent, Blackboard  # noqa: E402
