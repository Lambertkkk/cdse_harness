---
name: spectra-analysis
description: 批量解析 UV-Vis/PL 光谱（CSV/TXT/XLSX），输出峰位、FWHM、Stokes 位移、Brus 粒径与标准化报告。
---

# CdSe 光谱分析流程

触发：用户要求处理光谱文件、算峰位/FWHM/Stokes、估粒径，或给出多个 csv/txt/xlsx 路径。

步骤：
1. 调用 `spectra_fit`（单个文件）或 `spectra_batch`（目录）。
2. 需要粒径时用 `brus_size`（必须同时展示所用 me/mh/eps/bulk_gap 参数）。
3. 需要 Stokes 位移时用 UV 与 PL 两次拟合的峰位相减，标注来源。
4. 输出表格列：文件名 | 峰位 nm | FWHM nm | RMSE | 方法 | 备注；每个数字标 `computed_from_spectrum`。
5. 与人工 Origin 结果差 >2 nm 或 >5% 时提醒用户核对。

红线：不得把拟合值说成仪器原值；不得编造未测到的峰；拟合失败时明确报告 rather than 猜。
