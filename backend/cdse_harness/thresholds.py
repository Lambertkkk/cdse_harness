# -*- coding: utf-8 -*-
"""验收阈值单一来源（手册 §01 讨论值）。

以后改门槛只改这里：绘图筛选（plots.summarize_screen）、样品库解读与任务提示共用。
注意：这些是项目讨论值（targets_v1），不是企业验收规范；溶液 PLQY 与薄膜绝对 PLQY 分开判定。
"""
from __future__ import annotations

GREEN_PEAK_MIN_NM = 520.0
GREEN_PEAK_MAX_NM = 535.0
FWHM_MAX_NM = 28.0
FILM_PLQY_MIN_PCT = 92.0


def passes_optical_gate(peak_nm, fwhm_nm, film_plqy_pct) -> bool:
    """单片光学门槛：绿光峰位 + 半峰宽 + 薄膜绝对 PLQY（百分数）同时满足。"""
    return (GREEN_PEAK_MIN_NM <= float(peak_nm) <= GREEN_PEAK_MAX_NM
            and float(fwhm_nm) <= FWHM_MAX_NM
            and float(film_plqy_pct) >= FILM_PLQY_MIN_PCT)


def retention_pct(solution_plqy_pct, film_plqy_pct):
    """成膜保持率 = 100 × 膜/溶液；溶液缺失或非正返回 None（不按 0/合格处理）。"""
    q0 = float(solution_plqy_pct or 0)
    if q0 <= 0:
        return None
    return 100.0 * float(film_plqy_pct) / q0


def worst_direction_pct(md_pct, td_pct) -> float:
    """最差方向残余变化 D = max(|MD|, |TD|)，带符号的 MD/TD 先取绝对值，不做方向平均。"""
    return max(abs(float(md_pct or 0)), abs(float(td_pct or 0)))
