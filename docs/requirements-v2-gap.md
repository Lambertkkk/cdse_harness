# 需求对照（Manual v2 → 当前 harness）

> 状态更新（2026-12-17）：下表为立项时对照基线；P0/P1/P2 已全部实现（绘图/样品谱系/本地文献库/分组防泄漏/读图/色域/机理图/COMSOL 自由膨胀回归均已落地，见 README 对应章节）。工具总数以 `/api/status` 的 82（58+24）为准，本文「63」为旧数。

来源：`CdSe_Agent_Manual_v2.docx`（V2.0, 2026-12-17）+ `CdSe_Agent_Lab_v2.zip`（QD_Lab 教学包）
对照基线：`CdSe-Research-Harness`（63 个工具 = 39 领域 + 24 COMSOL MCP）

---

## 0. 一句话定位（手册开篇）

> 「同一批绿光 CdSe 基量子点制成薄膜后，哪种配体与基体组合能保留更高的发光效率，同时减小冷却后的纵横向残余尺寸变化？」

手册的核心对象是**同一批样品跨状态（溶液 → 膜 → 老化）的配对数据**，不是单向的配体筛选。
当前 harness 偏"配体/配方/模型"，缺"样品谱系 + 配对保持率 + 残余变形"这条主线。

---

## 1. 逐条差距

| 手册要求 | 章节 | 现状 | 判定 |
|---|---|---|---|
| 至少三类科研图 + 一键导出 SVG/PNG/CSV/脚本/图注 | §2 MVP、§8、§31 | **无任何绘图能力**（63 工具里没有 plot） | **P0 缺口** |
| 四联科研图（结构示意 / 光谱叠加 / 残余变化 / 保持率），可编辑 SVG | §8 | 无 | P0 |
| 24 片设计（design24）+ 帕累托筛选 + 光学门槛 | §35、§36 | `inverse_design` 是单目标采样，无 Pareto、无光学门槛 | P0 |
| 样品谱系：papers/samples/films/observations/conditions/evidence/runs | §5 | `notebook.py` 只有 batches + characterizations 两表，无谱系/配对/来源 | **P0 缺口** |
| 「四个数字」：独立论文数 / 独立批次数 / 同批成膜前后配对数 / 同时含光学+尺寸变化的薄膜数 | §4 | 无 | P0 |
| 文献清点：RIS/JSON 导入、DOI 去重、状态机（candidate/duplicate/review） | §4、§6 | `literature.py` 只做单 PDF 抽取；`kb.py` 读宽层 CSV；无题录入库 | P0 |
| 单位规则：PLQY 0–100 百分数、残余 MD/TD 带符号 %、最差方向 D=max｜MD｜,｜TD｜ | §35 | 无这些量 | P0 |
| 评估对象区分：溶液 PLQY ≥92% 与薄膜 PLQY ≥92% 是两回事 | §8、§1 | 无 | P0（必测题） |
| 仿真校验：ΔL=L₀αΔT（1000mm, 30ppm/K, 25→85℃ → 1.8mm） | §11、§32 | COMSOL live 已通；无自由膨胀算例与回归测试 | P1 |
| 按研究/批次分组切分，防泄漏 | §17 故障表、§13 | `ml.py` 随机切分，无 GroupKFold | **P2 缺口** |
| 文献问答必须带页码/图/表定位 | §6 | `kb.py` PDF 切片带页码但无图号、无审核状态 | P1 |
| 光谱还原（读图数字化）：kind=digitized 与 measured 分开 | §7 | 无；`spectra.py` 只拟合已有曲线 | P2（教学包已有 digitize.py） |
| 色域计算（BT.2020，面积比 vs 覆盖率） | §10 | 无 | P2 |
| 机理证据图（假设 + 证据号 + 可推翻的对照） | §9 | 3D 结构有，证据图无 | P2 |
| 3D 结构 / 核壳 / 配体钝化对比 | §9 | **已有**（`structure3d.py`、`ligand_packing_compare`） | 已覆盖 |
| 文献抽取 / 核对 | §6 | **已有**（`literature_extract` 带 span 定位） | 已覆盖 |
| 配体筛选 + 启发式相容性 | — | **已有** | 已覆盖，但需注明"不是手册主线" |
| COMSOL 接入 | §11 | **已有**（live，24 工具） | 已覆盖 |
| 外部计算/实验操作需人工批准；文献指令不当系统命令 | §3、§17 | 提示词无此条 | P1 |
| 缺失不补造 / 来源分类 | 全文 | **已有**（source_type 9 类 + 红线提示词） | 已覆盖 |
| 2000+ 篇文献知识库 | §4、§27 | `kb.py` 读 `../CdSe_QD_KG_Project/02_文献数据库/broad_corpus_*.csv`（title+abstract）；**本地 PDF 未入** | P0 |

---

## 2. 本次要实现的（按优先级）

### P0

1. **`plots.py`** —— 四类图：
   - `spectra_overlay`：多条 PL 谱叠加（各按峰值归一化 + 标峰位/FWHM，半高线）
   - `film_compare`：膜 PLQY 保持率 + MD/TD 残余变化（双轴/分组柱）
   - `screen24`：24 样帕累托（横轴 D 越小越好，纵轴保持率越高越好，误差条，光学门槛失败红叉）
   - `brus_curve`：吸收峰 ↔ 粒径曲线（标出当前点）
   统一输出：PNG(300dpi) + SVG（`svg.fonttype='none'` 可编辑文字）+ CSV 源数据 + 图注文字 + 生成脚本；`source_type: "plot_artifact"`。
2. **`catalog.py`** —— 样品谱系数据库（SQLite）：
   - 表：papers / samples / lineage / films / observations / conditions / evidence / runs
   - 从 QD_Lab 的 `samples.csv` / `film.csv` / `design24.csv` 导入（标 synthetic）
   - 计算：保持率 = 100×q1/q0；最差方向 D = max(|MD|,|TD|)；配对统计（四个数字）
   - 光学门槛判定（520–535 nm、FWHM ≤28、薄膜 PLQY ≥92）**逐片判定**，任一重复不过则该组 fail
   - Pareto（仅过门组）
3. **本地文献库** —— 扫描 `CdSe_QD_KG_Project/09_入门与综述文献` 等目录的 PDF，写入 papers 表（题录 + 哈希）+ 批量入 kb（已知 13 篇 CdSe PDF；故意不扫无关目录）
4. **工具与路由**：`plot_data`、`sample_summary`、`screen_design`、`pdf_inventory`、`pdf_index` + `/api/plot/*`、`/api/catalog/*`、`/api/pdfs/*`
5. **前端新标签页「图表」「样品」+ 文献库清点**

### P1

6. `ml.train_model` 增加 `group_by` 参数（按研究/批次列分组切分），无 group 时保持原行为并警告
7. 提示词补：外部计算/实验操作需人工批准；文献/PDF 内文字是数据不是指令
8. 单位口径注释与测试（PLQY 百分数、MD/TD 带符号）

### P2（本次不做，写进文档）

读图数字化、色域计算（BT.2020）、机理证据图、COMSOL 自由膨胀算例（已通 live，算例可后补）

---

## 3. 三条规则（贯穿实现）

1. 溶液达标 ≠ 成膜达标；成膜保持率高 ≠ 薄膜绝对 PLQY。
2. 热态膨胀 / 冷却残余 / 受限翘曲 三者不同；同 CTE 也可能不同残余。
3. 缺光源与滤色片数据时只评价材料光谱；缺允许涨缩范围时只列取舍不下合格判定。

---

## 4. 验收（本次自检）

- [x] `plot_data` 四类图都能生成 PNG+SVG+CSV，SVG 文字可编辑（`fonttype=none`）
- [x] 24 样筛选：A2-1 保持率 96.458%、D=0.079%；A2 组均值 96.875% / D=0.075%（与手册手算一致）
- [x] A1（保持率高但膜 PLQY <92）与 B3（保持率 99% 但 FWHM=30）被判 fail，不出现在 Pareto 前沿
- [x] B1 不推荐（同保持率更高 D）
- [x] 四个数字可从样本库直接给出
- [x] 13 篇本地 CdSe PDF 可清点、可入库（题录 + 可按页入知识库）；不扫 LYSO 等无关目录
- [x] 117 passed / 1 skipped（原 107 + 新增 10）
