# CdSe Research Harness · 量子点研究工台

面向 **胶体半导体纳米晶（CdSe 主线，CsPbBr3 / InP 对照）** 的开源领域 agent harness：
桌面端（Electron + React 19 + Tailwind v4 + Radix）+ 本地 Python 工具层（**58 个**确定工具 + 24 个 COMSOL MCP 工具，共 **82 个**）+ LLM 工具循环（模型走 Trae 登录态积分，可切换模型）。
**主对话不再有离线规则模式**：对话一律经模型（未配置时明确报错，不静默回落）；
任务拆解与工具编排由 LLM 按系统提示词完成（缺信息只问一个问题）；右栏面板按钮仍直连本地确定性工具（不经模型）。

> 定位：不是聊天机器人，而是「**读谱 → 查配体/文献 → 预测/逆向设计 → 记实验 → 可追溯**」的领域工作流。
> 所有数值带 `source_type`；启发式分数 ≠ 实测；模型有适用域。

## 知识库与 RAG

- `backend/cdse_harness/kb.py`：BM25 检索（中英混合分词），离线可用，启动约 1 秒。
- 语料：**38 条 curated CdSe/量子点前沿知识**（限域/Brus 参数/热注入/前驱体/X-L-Z 配体/配体交换/核壳/缺陷/PLQY/FWHM/相/纳米片/掺杂/表征/稳定性/COC 界面/DOE/安全/PerovAgent/公开基准 + 手册精读 3 条：生成式规划/ChatExtract/交联壳层）
  + **本地宽层语料 8,180 条标题+摘要**（自动接入 `../CdSe_QD_KG_Project/02_文献数据库`）
  + 用户笔记 / PDF 抽取切片（`data/kb_extra.jsonl`，持久化）。
- **本地论文全文库**（`paper_kb.py`，SQLite FTS5）：本地下载的近千篇量子点论文（`D:\CdSe\CdSe文献2016-2026\文献PDF_2016-2026_OA`，947 篇）逐篇抽文本切片入库（`data/paper_kb.sqlite3`，不进仓库），按 sha256 去重、断点续跑（重跑只补缺）、元数据（题名/DOI/年份/期刊）取自 catalog 题录与下载日志；中文查询走「逐字空格化+双字短语」、英文词前缀，OR 召回 + FTS5 bm25 排序。扫描版无文本层计为 `no_text` 跳过。全量导入约 6–8 分钟：右栏「知识库」页点「开始导入」看进度，或命令行 `python scripts/import_paper_kb.py [--limit N] [--root 目录]`。
- 手册取舍与交互规格：见 `docs/manual-v2-analysis.md`（哪些章节进产品、哪些延后、验收口径与失效保护）。任务流程只为必填缺项追问一次，可选信息不再打断、直接在实验单标注缺省；验收门槛单一来源在 `thresholds.py`。
- 对话自动 RAG：每次提问合并检索（BM25 摘要层 + 本地论文全文层用 RRF 融合排序，同篇最多 2 切片、标题归一化去重，`service._kb_search`；中文提问自动扩展英文同义词如 油酸→oleic/OA，BM25 走倒排索引候选）top 片段注入系统上下文，响应带 `kb_hits` 并在界面显示来源类型/DOI；模型也会按需调用 `kb_search`。知识库页检索跟随当前分类过滤来源。切片时截断页内 References 段、检索时参考文献切片降权。
- **按需数值抽取**（`paper_kb.extract_values`，工具名 `literature_values`）：点名体系后从全文切片里抽 PLQY/保持率/峰位/FWHM 的报告值，每条带页码、DOI 与原文句（`kind=reported`），用于多篇横比取数；不做跨论文拼接计算。
- 右栏「知识库」页：分类浏览（全部/精选知识/我的笔记/本地论文/文献·PDF）、中英混合检索、新增笔记、**编辑/删除/重建索引**、按 PDF 文件名批量删除切片、本地论文导入进度与删除、语料构成统计。
- 可管理范围：`user_note` 与 PDF 切片可改可删；`curated_knowledge` 可改不可删（修改以覆盖形式持久化到 `data/kb_extra.jsonl`，启动时优先于内置条目）；宽层语料 `literature_evidence`（非 PDF 切片）只读；本地论文以篇为单位可删（删该篇全部切片与全文索引）。
- 接口：`GET /api/kb/list`、`POST /api/kb/update`、`POST /api/kb/delete`、`POST /api/kb/delete_pdf`、`POST /api/kb/reindex`、`POST /api/kb/add_note`、`GET /api/kb/search`（合并检索）、`GET /api/kb/papers/list`、`POST /api/kb/papers/search`、`POST /api/kb/papers/delete`、`POST /api/kb/import_library`、`GET /api/kb/import_status`。

## 模型选择（同 DSH 的 Trae 渠道）

- 顶栏两个下拉：**插件**（`Trae · DSH 桥接`）和**模型**（`/api/models` 实时拉取，38 个模型（solo.trae.cn 实时目录去重）：DeepSeek-V4-Pro / deepseek-v4.1-flash / glm-5.4 / kimi-k3 / minimax-m3 / Doubao-Seed-2.1-Pro …，显示倍率；离线回退名单已同步为同一全集，另支持下拉底部「＋ 自定义模型…」自填模型 ID），选择持久化到 localStorage。
- 请求体 `{question, plugin, model}` → 后端按插件清单解析 token 与 baseURL，模型按用户所选覆盖默认值。
- 离线开关已移除；未配置模型时 `/api/chat` 返回明确错误，不回落规则路由。

## 架构

```
桌面端 (Electron 33 / React 19 / Tailwind v4 / Radix)
  ├─ 左栏：会话列表 + 数据状态（证据行数/专利/批次/技能/工具）
  ├─ 中栏：对话流（工具调用行、Markdown+表格渲染、来源标记）+ 输入框
  └─ 右栏「材料面板」：结果卡 / 证据 / 模型(逆向设计 + PerovAgent 式配体发现)
                      / 光谱 / 文献 / 批次 / 插件
        │  HTTP (127.0.0.1:8777)
Python 服务 (stdlib http.server, 仅回环)
  ├─ service.py     : 工具扩展 + 事件流 + LLM function-calling 工具循环
  ├─ spectra.py     : CSV/TXT/XLSX 读谱、单高斯峰拟合、FWHM、Brus 粒径
  ├─ notebook.py    : SQLite 实验批次库 + 自然语言简化过滤查询
  ├─ literature.py  : pypdf 文本 → 规则抽取配方/性能字段 + 原文定位 + pending 审核
  ├─ discovery.py   : PerovAgent 式配体发现循环（探索/利用、录用闸、SMARTS 原则、混杂审计）
  ├─ providers.py   : 插件/供应商配置（rule 同 Witness plugin.json，token 仅服务端读）
  └─ qdagent 核心  : 配体词表/RDKit 描述符/COC 初筛/文献检索/专利样本/配方 RF 模型
```

## 快速开始

> 位置：本仓库现位于 `D:\CdSe\CdSe-Research-Harness`（2026-12-17 从桌面整体迁入 `D:\CdSe\`）。
> 同目录还有 `CdSe_QD_KG_Project`、`CdSe文献2016-2026`、`LigandLens_CdSe` 等项目，见 `D:\CdSe\README.md`。

```powershell
cd D:\CdSe\CdSe-Research-Harness
pip install -r requirements.txt         # numpy scipy scikit-learn openpyxl pypdf rdkit
npm install                              # 前端 + Electron

# 方式 A：桌面端（自动起后端 + 窗口）
npm start

# 方式 B：只起后端（浏览器也能打开 http://127.0.0.1:8777/）
$env:PYTHONPATH="backend"; $env:PYTHONIOENCODING="utf-8"
python -m cdse_harness.server 8777
```

> Windows 注意：若 shell 里设了 `ELECTRON_RUN_AS_NODE=1`（某些终端会继承），Electron 会被当成 Node 跑导致启动报错。
> 启动桌面端前执行 `Remove-Item Env:ELECTRON_RUN_AS_NODE` 或从普通终端 `npm start`。

测试：

```powershell
$env:PYTHONPATH="backend"; $env:PYTHONIOENCODING="utf-8"
python -m pytest tests -q        # 177 passed
npm run test:frontend             # vitest 30 passed（布局/自定义模型/导出/缩放/trace 等纯逻辑）
npx tsc --noEmit && npx vite build
```

## 模型接入（插件，规则同 Witness）

`plugin.json` 放在 `.harness/plugins/<name>/plugin.json` 或 `~/.cdse-harness/plugins/<name>/plugin.json`：

```json
{
  "name": "trae-dsh",
  "provider": {
    "id": "trae",
    "label": "Trae · 直连（本地登录态）",
    "baseURL": "http://127.0.0.1:18766/v1",
    "defaultModel": "deepseek-v4.1-flash",
    "keyEnv": "TRAE_BRIDGE_TOKEN",
    "auth": { "file": "~/.cdse-harness/trae-bridge-token", "format": "raw" },
    "models": [{ "id": "deepseek-v4.1-flash", "label": "DeepSeek-V4.1-Flash" }]
  }
}
```

- 环境变量 `QD_LLM_API_KEY` / `QD_LLM_BASE_URL` / `QD_LLM_MODEL` 优先级最高（简单直配）。
- 插件 `auth.file` 声明本机登录文件读取方式（`raw` 或 `json` + `field` 路径），token 只在本地服务端读取、不进界面、不写日志。
- `baseURL` 仅允许 https 或回环 http。
- 本机 Trae 登录态（直连，不经过 DSH 桥接进程）：`scripts/trae_bridge.py`（默认 `127.0.0.1:18766`）经 `scripts/trae_direct.mjs` 读 DSH 插件维护的登录凭据文件 `~/.dsh/.trae-auth.cn.json`，按 DSH 的 `dsh-connect-trae` 同款方式直调 SOLO `llm_utils_chat` 云端（Cloud-IDE-JWT + 设备身份头），支持 tools/tool_calls；模型列表来自 solo.trae.cn 实时目录（失败回退插件清单）。启动：`python scripts/trae_bridge.py`（`--check` 只查凭据/目录不调用模型）；限流（4011）时桥提示稍后再试且不自动重试。
- 未配置模型时 `/api/chat` 明确报错，不静默回落离线规则路由（旧 `mode=offline_fallback` 已移除）。

### WorkBuddy 积分插件（本地桥）

DSH 的 `dsh-connect-workbuddy` 在宿主进程内直调 WorkBuddy 云端并起随机端口 shim（密钥不外泄，外部不可直连）；本项目的等价实现是独立本地桥 `scripts/workbuddy_bridge.py`（默认 `127.0.0.1:18765`）：每请求 spawn `scripts/workbuddy_direct.mjs`，直接 import 本机安装的插件包类（`WorkBuddyCredentialStore`/`WorkBuddyUpstreamClient`/`createWorkBuddyShim`）组装同款 shim 后调用 `/v1/chat/completions`——凭据读取（含刷新）、设备身份与网关头全由插件代码完成，支持 tools/tool_calls 透传。模型列表读取安装目录 `product.json`（58 个中过滤图像/视频类后 52 个对话模型）。步骤：

1. 检查：`python scripts/workbuddy_bridge.py --check`（看 node/helper/插件包发现结果，不调用模型）。
2. 启动桥：`python scripts/workbuddy_bridge.py`（token 自动写入 `~/.cdse-harness/workbuddy-bridge-token`，与 `.harness/plugins/workbuddy/plugin.json` 一致；可用 `WB_NODE`/`WB_PLUGIN_DIR`/`WB_BRIDGE_PORT` 覆盖）。
3. 在顶栏插件下拉选「WorkBuddy · 积分桥接」，再选模型即可对话。前提是本机装有该 DSH 插件且 WorkBuddy 已登录（桌面端或插件 OAuth 任一登录态均可，凭据由插件类解析并自刷新）。

限制：独立进程组装的 shim 与 DSH 宿主内实例是两个会话，网关可能对新会话做边缘风控（表现为 401「边缘拒绝」）；遇到时稍后再试或在桌面端重新登录刷新令牌。桥串行调用，长对话延迟高于云端直调。

## 工具清单（58 个领域工具 + 24 个 COMSOL MCP 工具）

| 类别 | 工具 |
|---|---|
| 配体 | `analyze_ligand` `recommend_ligands` `ligand_card` `list_ligands` |
| 材料 | `material_info`（CdSe / CsPbBr3 / InP 领域参考卡） |
| 文献/专利 | `search_literature` `search_patents` `literature_extract` `literature_list` `literature_approve` |
| 知识库/RAG | `kb_search` `kb_add_note`（另 `/api/kb/stats` `/api/kb/add_pdf`） |
| 光谱 | `spectra_fit` `spectra_batch` `fit_spectrum_csv` `brus_size` |
| 配方/模型 | `predict_recipe` `recipes_search` `inverse_design` `evaluate_recipe_model` |
| 实验记录 | `notebook_add_batch` `notebook_add_char` `notebook_query` `notebook_list` |
| 建模 | `data_files` `data_describe` `data_upload_text` `model_train` `model_auto` `model_list` `model_predict` `model_suggest` `model_delete` |
| 3D 结构 | `ligand_3d` `surface_geometry` `coordination_estimate` `ligand_cross_section` `ligand_packing_compare` `export_dft_ready` |
| 发现（PerovAgent 式） | `/api/discovery/run`（`DiscoveryCampaign`） |
| 绘图（Manual v2 §8） | `plot_data`（spectra_overlay / film_compare / screen24 / brus_curve）`plot_list` |
| 样品谱系（§5） | `catalog_import_qdlab` `catalog_overview`（四个数字）`catalog_films` `catalog_samples` `catalog_add_sample` |
| 本地文献库（§4/§27） | `litlib_scan` `litlib_import` `litlib_import_ris` `litlib_coverage` `litlib_search` |
| 读图数字化（§7） | `digitize_trace`（白底蓝单曲线、需标定；拒识多峰/截断；输出 XY+叠图） |
| 色域（§10） | `gamut_calculate` `gamut_selfcheck`（CIE1931 xy/u'v'，BT.2020 面积比/覆盖率，三道自检） |
| 机理证据图（§9） | `mechanism_diagram`（观察+假设+证据号+可替代解释+对照实验 → 可编辑 SVG） |
| xTB（外部计算） | `xtb_doctor` `xtb_run`（必须 approve=true；总能量、日志；不算结合能） |
| COMSOL（MCP） | `comsol_model_create` `comsol_geom_add_primitive` `comsol_mesh_build` `comsol_study_solve` `comsol_field_evaluate` … 共 24 个 |

### 科研绘图（Manual v2 §8 / §31）

`plot_data` 生成确定性、可复算的图：PNG（300 dpi）+ SVG（文字可编辑，`svg.fonttype=none`）+ CSV 源数据 + 图注 + `meta.json`，
统一存 `data/plots/<kind>-<时间>/`，可通过 `/api/plots` 列出、`/api/plots/file?path=` 查看/下载（仅限 `data/plots` 下）。

| kind | 内容 |
|---|---|
| `spectra_overlay` | 多条 PL 谱叠加，各按峰值归一化，标峰位 / FWHM（线性插值半高交点） |
| `film_compare` | 膜 PLQY 保持率（100×膜/溶液）+ MD/TD 带符号残余变化 |
| `screen24` | 8 组×3 重复筛选：横轴 D 越小越好、纵轴保持率越高越好；红叉=光学门槛未过，绿=帕累托前沿，蓝=受支配 |
| `brus_curve` | Brus 有效质量近似 峰位—粒径曲线，可标当前点 |

**红线**：图中数值只来自数据或工具返回值，不为好看修改原始值；归一化曲线不给绝对 PLQY；缺数据留空标注。

### 样品谱系库（Manual v2 §4 / §5 / §35）

`catalog.py` 建 SQLite（`data/catalog.sqlite3`）：papers / samples / films / observations / runs。
`catalog_import_qdlab` 必须显式给出真实数据目录（含 samples.csv/design24.csv/observations.csv）才导入（不再默认导教学示例；`examples/qd_lab/` 仅作测试夹具保留）。
`catalog_overview` 输出手册「四个数字」：独立论文数 / 独立批次数 / 同批成膜前后配对数 / 同时含光学+尺寸变化的薄膜数（附缺失原因）。

判定口径：
- 光学门槛逐片判定（520–535 nm、FWHM ≤28 nm、薄膜绝对 PLQY ≥92%），任一重复不过整组 fail；
- 保持率 = 100×q1/q0；最差方向 D = max(|MD|, |TD|)，带符号（负=收缩），不取方向平均；
- 溶液达标 ≠ 成膜达标。

### 本地文献库（Manual v2 §4 / §27）

`litlib.py`：扫描指定目录的 PDF（默认 `../CdSe_QD_KG_Project/09_入门与综述文献/`；当前本机 13 篇），
抽 DOI/标题/年份/哈希/是否疑似扫描版，写入 catalog.papers；支持 RIS 导入（Zotero 导出）与 DOI 去重（跨次导入）；
`into_kb=true` 时把 PDF 按页切片入知识库，可被 `kb_search` 检索。
只扫指定目录，不扫 LYSO 等无关文献；PDF 不复制进仓库；未做 OCR。

OA 批量下载成品（`../CdSe文献2016-2026/`，947 篇 PDF + `download_log.csv`）用 `litlib_import_oa`：
按日志直接建题录（DOI/年份/路径/sha256），`merged_2016_2026.csv` 补标题与期刊；正文全文另走 `paper_kb` 导入（见上「本地论文全文库」，本机实测 **941 篇 / 31,607 切片**）。

### 防泄漏（Manual v2 §13 / §17）

`model_train` 增加 `group_by` 参数（论文 / 批次 / 材料家族列）：按组切分 CV 与 holdout，同组样本不会同时出现在训练与测试集。
实测同一数据：不分组 CV R²=0.995 → 分组后 R²=0.654，说明原随机切分确有泄漏。

### 扩展分析（右栏「分析」页）

- **读图**（§7）：`digitize_trace` 从白底蓝色单曲线图读 XY，峰顶窄平台取中心并报 `plateau_nm`，多峰/截断/缺标定直接拒识；数据标 `kind=digitized`，不把读图点当实测，也不从归一化曲线推 PLQY。教学包 `D:\CdSe\_lab_v2\QD_Lab\trace_demo.png` + `calibration.json` 实测峰位 530 nm、平台 1.5 nm。
- **色域**（§10）：`gamut_calculate` 用 CIE 1931 2° 标准观察者算 xy/u'v'、BT.2020 面积比与覆盖率（覆盖率封顶 100%）；缺背光/滤色片时返回 `needs_input`，只评价材料光谱。`gamut_selfcheck` 跑手册三道自检（同三角形、内接半面积、同面积平移），均通过。
- **机理图**（§9）：`mechanism_diagram` 只把经核实观察画成实线框，假设用虚线并附证据号、可替代解释、能推翻它的对照实验，输出可编辑 SVG + 关系表 CSV。
- **xTB**：`xtb_doctor` 检测本机 xTB 6.8.0；`xtb_run` 单点/优化，**必须 `approve=true` 人工批准**，保存 xyz/日志/退出码，返回总能量；不对几何拼装簇计算结合能（无物理意义）。

### COMSOL 自由膨胀回归（§32）

`python scripts/comsol-verify-free-expansion.py` 验证解析基准：L₀=1000 mm、25→85 ℃、α=30 ppm/K → ΔL=1.8 mm；ΔT 减半 → 0.9 mm；α=50 ppm/K → 3.0 mm；只改 E 自由伸长不变。结果存 `data/comsol/`。`--live` 可加跑一次 COMSOL 求解链路（探针数值需模型树登记，不与解析值混为实测）。

## COMSOL MCP（`mcp_bridge.py`）

接入 [`comsol-mcp`](https://pypi.org/project/comsol-mcp/)（PyPI，与 COMSOL 6.4 实测对照），把 COMSOL 的 24 个建模/求解工具挂到 CdSe agent 上，工具名加 `comsol_` 前缀。

```bash
pip install comsol-mcp            # 已装（mock 后端已禁用，只走真实 COMSOL）
pip install "comsol-mcp[comsol]"  # live 后端需要（mph + jpype1），已装
```

本机已装 **COMSOL Multiphysics 6.3**（`D:\Program Files\COMSOL63\Multiphysics`），桥接层会自动探测并走 live：

```powershell
comsol-mcp doctor --backend live --check-live   # live_connected: true，6.3，48 个授权模块
```

`CDSE_COMSOL_BACKEND` 控制后端：留空则自动（找到 COMSOL 用 `live`，找不到为 `off`，工具不注册并在状态里说明）；显式设 `mock` 视为 `off`（mock 已拆除，不再返回任何占位数值）。

comsol-mcp 自带的探测只认 `Program Files\COMSOL\COMSOL6x` 布局，而本机是 `Program Files\COMSOL63`（少一层）。`mcp_bridge._find_comsol_bin()` 额外扫常见布局，并通过 `--local-comsol-bin` 传给 MCP 子进程；装在别处时用 `COMSOL_MCP_LOCAL_COMSOL_BIN` 显式指定。

状态可在 `GET /api/status` 的 `comsol` 字段查看：`{backend, connected, n_tools, n_tools_registered, error}`。

### live 验证脚本

```powershell
$env:PYTHONPATH="backend"; $env:PYTHONIOENCODING="utf-8"
python scripts/comsol-verify-thermal.py
```

建 2D 矩形（100 nm × 1 μm）、HeatTransfer、CdSe 材料（k=6 W/(m·K)）、左右定温 300/350 K，求解后逐点对比解析解 `T(x)=300+50x/L`。
实测：7 个探测点偏差全部 **0.0000 K**（粗网格节点间距 12.5 nm，数值解与线性解析解精确一致）。

注意 `field_evaluate` 的 `points` 会吸附到最近网格节点，比较时必须用返回的 `nearest_coords` 处的解析值，否则会得到虚假误差（如 1.25 K）。

**红线**：只接受真实仿真结果（`source_type=comsol_simulation`）。mock 后端已禁用：桥接层拒绝任何来源为 mock 的结果并报错，agent 提示词禁止编造仿真数值或拿旧结果冒充本次结果。

会话是**持久 stdio 连接**（后台线程 + 事件循环），因为 COMSOL 建模是有状态的多步流程（建几何 → 网格 → 求解 → 取场），每次调用重启进程会丢状态。

## 3D 结构（`structure3d.py`）

右栏「结构」页签：输入配体名或 SMILES → 描述符 + 球棍模型 + 表面包覆 + 配位几何。

| 能算 | 工具/方法 | 说明 |
|---|---|---|
| 有机配体 3D 构象 | RDKit ETKDGv3 + **MMFF94** 优化 | 真实力场优化，给出原子坐标、键表与力场能量 |
| 表面包覆几何（**含核壳**） | 黄金角螺旋摆放 + 倾角 | 配体保持优化构象，头基落在壳外表面；`radius` 核半径、`shell_thickness` 壳厚、`shell_material` 如 ZnS/CdS |
| 配体间位阻 | 最近原子间距 | < 2.0 Å 判为重叠并在 UI 标红 |
| vdW 截面投影 | 头基/分子轴方向重原子 vdW 球栅格化 | OA ≈ 42 Å²（旧版 π(reach·0.55)² 得 213，高约 5 倍）；用于几何覆盖率 |
| 配位几何估算 | 接触距离表 + vdW 截面 | 给出 5 nm 量子点上的最大几何容纳数 |
| **多配体钝化对比** | vdW 截面 / 间距 / 覆盖率 / 基质分 | 按几何覆盖率排序；**不含结合能、不给钝化总分** |
| **DFT 结构导出** | RDKit 构象 / 配体 + 几何拼装金属簇 | 输出 xyz 文本，附检测到的引擎（xtb/ORCA/PySCF/ASE） |

### 新增工具（3 个；工具总数 58 领域 + 24 COMSOL = 82）

| 工具 | 用途 |
|---|---|
| `ligand_cross_section` | 单个配体的 vdW 截面面积、长短径、头基 |
| `ligand_packing_compare` | 多配体对比表（几何 + 启发式基质分） |
| `export_dft_ready` | 导出 xyz 供 DFT/xTB 使用 |

对应 HTTP：`/api/struct/cross_section`、`/api/struct/compare`、`/api/struct/dft_export`；`/api/struct/surface` 新增 `radius` / `shell` / `shell_material` 参数。

**能力边界（重要）**：RDKit 的 MMFF94/UFF 与 ASE 的 UFF **都没有 Cd 参数**，所以：

- 不计算 Cd–配体结合能、吸附能，也不声称是 DFT 结果
- 表面结构是 `geometry_construction`（几何摆放），不是能量极小构型
- 定量结论需外部 DFT / 半经验方法（xTB、PySCF、VASP）——本 harness 不内置这些
- 壳层只是几何球面，**不含晶格、界面应力、能带对齐**
- 「覆盖率」是几何投影，**不等于真实钝化度或配位覆盖**
- 对比表**不输出钝化效果/总分**，排序是排查顺序；钝化效果只能由实验或 DFT 得到

默认核心半径 25 Å（5 nm 直径量子点）；可在 UI 调配体数（2–16）、倾角（0–90°）、核半径（10–50 Å）、壳厚（0–12 Å）观察位阻与覆盖率变化。

需求文档见 `docs/requirements-structure-visualization.md`。

## 应用图标

`node scripts/make-icon.mjs` 生成 `build/icon{,-16…-256}.png` 与 `build/icon.ico`（零依赖：纯 JS 光栅化 + 自写 PNG/ICO 编码）。

图形为**黑底白六边形轮廓**（与应用内六边形 logo 同款，用户指定；旧款发光核+轨道已弃用）。小尺寸略加粗描边，保证 16 px 任务栏图标可辨认。改设计后重跑该脚本即可，`vite build` 会经 `publicDir: build` 复制到 `dist`。
桌面快捷方式（项目太多时删了重建）：`powershell -ExecutionPolicy Bypass -File scripts/create-desktop-shortcut.ps1`（纯 ASCII 脚本，目标为 `node_modules/electron/dist/electron.exe`）。

## 对话界面（输入交互）

「思考中」状态只用朴素的旋转 Loader + 工具行，不用装饰动画（2026-12-18 产品审核后删除 Cilo
Beam/ThinkingOrb 共 1,291 行，与“纯白扁平”定位一致）。

交互侧改动：

- 提交后**立刻回显用户气泡** + 进行中状态（原来请求期间界面完全无反应）；原 `pending` 状态没有用户可见的呈现
- 输入框用 `field-sizing: content` 自动增高（原 `rows={2}` 固定 2 行）
- 回车提交补 `keyCode === 229` 检查（Safari 的 IME 组字兼容）
- 提问/回答后自动滚到底（原 `scrollRef` 声明了但从未使用）

### 右栏自适应宽窄、图放大与对话内产物（2026-12-17 接续会话补齐）

- 右栏 `320–980px` 可拖拽调宽（中栏与右栏之间 7px 分隔条，鼠标拖/方向键/双击或 Home 复位），宽度持久化到 `localStorage("cdse:rightW")`；顶栏按钮可收起右栏（窄轨一键展开）。
- **自动加宽**：切到图表/结构/分析等宽内容页签、新图或建模结果到达对话时，右栏自动加宽到该页建议宽度（640/600/560…）；手动调过宽度后不再自动覆盖。
- **图可放大**：所有图（对话内、图表页、读图叠图、机理图）点击打开灯箱，支持缩放档位（1×–4×）、双击切换 1×↔2.5×、放大后滚动平移、键盘 `+/-/0`、下载 PNG/SVG/CSV。
- **对话内直接显示图与建模**：LLM 调用 `plot_data` / 读图 / 机理图工具后，图卡直接出现在该轮对话下；建模（训练/自动对比/预测/下一批建议）的结果卡也同步出现在对话与右栏「结果」页复用同一渲染；配体分析卡内嵌 3D（默认点按加载，可放大到全屏对话框）。任务流水线的绘图成品新增 `image` 段，同样在对话内渲染图，不再只给文件名。
- **点击任意一轮钉到右栏**：右栏「结果/证据」不再只认最后一轮——点对话中任意一轮即切换当前结果（任务轮的图也会在右栏放大显示，不再是空白页）。
- **左栏同款收起**：左栏可收起为 52px 首字窄轨（视觉与原版一致：纯白平铺）。
- **右栏页签**：高频 7 页（结果/证据/图表/样品/知识库/元素/结构）平铺横滚，低频 7 页（分析/模型/数据/光谱/文献/批次/插件）收进「更多」下拉（激活时按钮显示该页名）；收起为窄轨，顶栏按钮可收起/展开。左下统计与定时自动化已移除（无行动价值且定时塞轮次污染会话），需要的本地动作直接在对话框说。
- **元素周期表（量子点视角）**：右栏「元素」页是可点击的完整 118 格周期表，彩色为 ~38 个 QD 相关元素详解（芯材阳/阴离子、配体杂原子、掺杂、基体氧化物六类着色，可按类筛选、按符号/中文名搜索跳转）；点元素看角色/电负性/离子半径/体相带隙与晶格/安全注意，并可一键查本地论文全文、开材料速查卡（CdSe/CsPbBr₃/InP）、跳结构页预设配体看 3D。
- **保留的功能细节**（视觉已按用户确认还原纯白扁平风格）：长对话「回到底部」浮钮、输入框回形针附件入口（与拖拽同一逻辑：PDF 入库 / 光谱上传）、任务卡长路径截断（悬停看全）、实验单 caveats（警告/缺省说明）渲染、点击任意一轮钉到右栏。
- **会话后端镜像**：会话在写 localStorage 的同时防抖镜像到后端 `data/sessions.json`（`GET/POST /api/sessions`，原子写入、条数钳制），localStorage 满也不怕丢；首次启动以远端为准、空远端时用本机旧会话迁移。

## 自动化

### 任务式自动化（`tasks.py`）

自然语言说目标 → 系统自动进流程 → 缺信息就问 → 出**实验单**。这是确定性流水线，**不消耗模型积分**（只有识别不到任务时才回落 LLM 自由问答）。

| 说一句 | 任务 | 产出 |
|---|---|---|
| 「做到 530 nm」 | 目标峰位反推配方 | 参数空间采样反推的配方表（含新颖度）+ 首选方案 + 配体方案 + 风险 + 验证方案 |
| 「筛选 COC 用的配体」 | 配体筛选 | 排序表（含头基/链长）+ 前 3 名理由 + 配位几何 + 验证顺序 |
| 「拟合这个光谱 x.csv」 | 光谱 → 尺寸 → 配方 | 峰位/FWHM/RMSE + Brus 估径 + 相似实测配方 |
| 「建模预测下一批实验」 | 建模 + 主动学习 | CV/holdout 指标 + 特征重要性 + 下一批建议点（EI） |

设计要点：

- **一次只问一个问题，且必须给默认值**。回「默认/跳过/不限」即接受。
- **不重复问已知信息**：槽位状态按 `session_id` 存在服务端，跨轮保留。
- **带默认值的槽位不打扰用户**（如基质默认 COC 直接落值）。
- **数值只来自工具返回值**，LLM 不参与取数；任务完成后清空状态，同一句「跳过」不会再触发一次模型调用。
- 每个成品都强制带**风险与限制**段；反推结果区分「新点（外推）」与「近点（已验证区域）」。

### 其它自动化

- 本地工具直达（不消耗模型）：在对话框直接说「配体发现」「逆向设计 530nm」等即可走本地工具链（左下常驻按钮与定时自动任务已拆除——定时往会话里塞轮次是重复会话的来源）。
- 拖入 PDF：自动 上传 → 规则抽取 → 保存待审核 → 切片进知识库。
- 拖入 CSV/TXT/XLSX：自动上传，右栏「光谱」页一键拟合。
- LLM 侧是全自动工具循环（最多 10 步）：模型自行选工具、执行、汇总，无需人工逐步确认（除合成建议提醒）。

## 核心流程示例

- 「分析油酸对COC的相容性」→ `analyze_ligand` → 97.0 (A，启发式) + DOI 证据
- 「推荐 OA,OLA,TOPO,DDT,己酸用于COC」→ `recommend_ligands`
- 「预测 CdSe 配方 5 5 10 240 60 的峰位」→ `predict_recipe` → Peak 490.97 ± 5.42 nm / FWHM 25.26 ± 1.28 nm
- 「我要绿光530nm，逆向设计配方」→ `inverse_design`（真实参数空间候选，偏差 ≤0.2 nm）
- 「介绍一下钙钛矿CsPbBr3是什么材料」→ `material_info`
- 「配体发现」→ 探索/利用提议 → RDKit 录用闸 → 启发式目标 → SMARTS 原则 + p 值 + 混杂审计 → JSONL 日志

## 与 PerovAgent 的对应关系（method 借鉴，MIT）

| PerovAgent | 本 harness |
|---|---|
| Decider / Proposer / Summarizer + Blackboard | `DiscoveryCampaign` 动作循环 + `blackboard` 状态 + `_summarize_offline` playbook |
| 配体 SMILES → 录用闸 → MLIP 结合能 | SMILES → RDKit/元素/MW 录用闸 → **启发式 COC 相容性代理分数**（不是结合能，无 GPU） |
| 设计原则 SMARTS 谓词 + 前瞻配对 + 混杂审计 | `_derive_principle`：with/without Welch t、p 值、重原子数混杂审计 |
| 全量 JSONL 日志（candidates/principles/...) | `data/discovery_runs/<id>.jsonl` + `<id>_principles.jsonl` |

## 红线

1. 启发式分数、模型预测、文献片段、专利样本 32 件定向样本等来源不得混淆；每条结论带 `source_type` 或免责声明。
2. 配方模型只在 CdSe_ML 公开工况（热注入/油酸/TOP-Se，210–300 °C，10–600 s）内有效；不预测 PLQY、不预测换配体效果。
3. 文献抽取默认 `pending_review`，须人工核对原文页码后才 `approved`。
4. 不做 DFT/MLIP 结合能，不宣称理论计算；find 活动目标只是启发式代理。
5. 合成/配体交换建议须经导师与实验室安全确认。

## 目录

```
frontend/src/App.tsx    应用壳（三栏布局/状态/会话；面板与对话卡已拆出）
frontend/src/components/  Conversation（对话流）ResultCards（结果卡/图卡/3D）shared（Card/来源徽标）
  panels/               右栏面板（结果/证据/模型/数据/光谱/文献/批次/结构/插件）
  PlotsPanel/CatalogPanel/KbPanel/AnalysisPanel/ImageZoom（灯箱）
frontend/src/lib/       api / types / layout（右栏宽钳制）/ base64 / zoom + *.test.ts
electron/main.cjs       桌面主进程（复用已起的 8777 后端，否则自动拉起）
backend/cdse_harness/   服务与工具层
  plots.py              科研绘图（四类图，PNG/SVG/CSV/图注）
  catalog.py            样品谱系库（SQLite，四表）
  litlib.py             本地文献库（PDF 清点/RIS 导入）
.harness/skills/        SKILL.md 流程层（光谱/配体/配方/文献/发现）
.harness/plugins/       plugin.json 模型服务商插件
examples/qd_lab/        教学示例数据（Manual v2 配套，合成）
data/                   词表/证据子集/专利样本/CdSe_ML 参考数据
tests/                  pytest 177 passed（+ vitest 30 例：npm run test:frontend）
docs/review-2026-12-17.md  接续审查：需求合理性、架构与前端缺陷清单（含已修复/待办）
```
