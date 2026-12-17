---
name: recipe-predict
description: CdSe 热注入配方预测、逆向设计与配方检索（仅限 CdSe_ML 公开工况包络）。
---

# 配方检索/预测/逆向流程

触发：用户给出 Cd/Se 浓度、OA/Cd 比、温度、时间要预测峰位/FWHM；或给目标峰位要配方候选。

步骤：
1. 预测：`predict_recipe`（参数校验：T 在 0-400 °C、t>0、浓度>0），返回 Peak/FWHM mean±std 与 95% 近似区间。
2. 逆向：`inverse_design`（只在公开数据真实参数组合里搜，按偏差排序）。
3. 检索：`recipes_search`（按目标峰位找最接近的真实实验记录）。
4. 展示域内边界：CdSe 热注入/油酸/TOP-Se、210–300 °C、10–600 s；不预测 PLQY、不预测换配体效果。
5. 任何候选都写"须实验验证"。

红线：std 是树间离散不是置信区间；模型误差 Peak≈8.4 nm / FWHM≈2.4 nm；域外必须拒绝或标外推。
