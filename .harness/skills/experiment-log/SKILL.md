---
name: experiment-log
description: SQLite 实验批次记录：新建批次、添加表征（峰位/FWHM/PLQY/粒径/相）、自然语言过滤查询与对比。
---

# 实验记录流程

触发：用户说"记录批次/新建批次/把谱记到某批次/查询批次/找 OA/OAm 比 >3 的样品"。

步骤：
1. 新建：`notebook_add_batch`（material/precursors/ligands/solvent/temperature_c/growth_time_s/notes）。
2. 表征：先 `spectra_fit` 得峰位/FWHM/Brus 粒径，再 `notebook_add_char` 写入（带方法版本与文件哈希）。
3. 查询：`notebook_query`（识别 OA/OAm 等比阈值与 nm 阈值；未识别条件会说明可能偏宽）。
4. 结果导出可让用户从 `data/notebook.sqlite3` 取（data 仍在本机）。

红线：不把文献数值混入本组批次；峰位/FWHM 必须来自拟合结果并标注方法；不确定条件要回问或显式说明。
