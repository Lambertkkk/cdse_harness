# -*- coding: utf-8 -*-
"""材料学知识库 + 轻量 BM25 RAG（纯 Python，离线可用）。

数据来源：
1. 内置 curated CdSe / 胶体量子点知识条目（前沿要点，标注 curated_knowledge）；
2. 本地宽层语料（若存在 ../CdSe_QD_KG_Project/02_文献数据库/*.csv，读 title+abstract）；
3. 用户新增笔记与 PDF 抽取（kb_extra.jsonl 持久化）。

检索：中英混合分词（英文词 + 中文二元组）+ BM25（k1=1.5, b=0.75）。
"""
from __future__ import annotations

import csv
import json
import pathlib
import re
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
EXTRA_FILE = REPO / "data" / "kb_extra.jsonl"
CORPUS_CANDIDATES = [
    REPO.parent / "CdSe_QD_KG_Project" / "02_文献数据库" / "broad_corpus_ta-cdse-qd_2010-2026.csv",
    REPO / "data" / "broad_corpus.csv",
]

# ---------------- curated knowledge (frontier essentials; honest source labels) ----------------
CURATED = [
    ("qc-basics", "量子限域效应与带隙可调",
     "CdSe 量子点尺寸约 2–10 nm，粒径越小带隙越大、发光越蓝（约 500–650 nm）。吸收峰 1S 激子峰对应带隙；Brus 有效质量近似可从吸收峰估粒径，但对 me/mh/ε 参数敏感。",
     ["量子限域", "带隙", "Brus", "粒径"]),
    ("brus-params", "Brus 方程常用参数（CdSe）",
     "CdSe 常用有效质量 me≈0.13 m0, mh≈0.45 m0，相对介电常数 ε≈10.6，体相带隙 1.74 eV（wurtzite）。不同文献取值略有差异，报告必须写明参数来源。",
     ["Brus", "有效质量", "介电常数"]),
    ("hot-injection", "热注入合成要点",
     "典型 CdSe 热注入：ODE 溶剂，Cd-油酸盐 + TOP-Se 前驱体，210–300 °C 注入，反应 10–600 s。成核与生长分离；降温/稀释可用于淬灭生长。前驱体浓度、OA/Cd 比、温度、时间共同决定峰位与 FWHM。",
     ["热注入", "合成", "TOP-Se", "ODE"]),
    ("precursors", "CdSe 常见前驱体",
     "Cd 源：CdO、Cd-油酸盐、Cd(acac)2；Se 源：TOP-Se、TOPO-Se、硒脲、Se 粉+ODE；溶剂 ODE/TOPO/TOP。前驱体活性差异很大，换体系不可沿用旧配方。",
     ["前驱体", "CdO", "硒脲"]),
    ("ligand-types", "配体结合类型 X/L/Z",
     "X 型（羧酸、膦酸、硫醇）去质子化后与表面 Cd 位点形成离子键/共价键；L 型（胺、膦、膦氧化物）以孤对电子配位中性 Cd 位点；Z 型（如卤离子/路易斯酸）接受电子。分类决定交换难易与稳定性。",
     ["配体", "X-type", "L-type", "Z-type"]),
    ("oa", "油酸（OA）",
     "C18:1 不饱和羧酸，CdSe 最常用配体；以油酸根形式结合，过量油酸驱动自交换平衡。长链提供空间位阻，但导电性差；在高温/氧化条件下可能脱附或降解。",
     ["油酸", "OA", "羧酸"]),
    ("oam", "油胺（OAm/OLA）",
     "C18:1 胺类 L 型配体，动态结合、易脱附；常与 OA 共用以调控形貌/相（如促进纳米片）。加热或极性变化下易从表面脱落。",
     ["油胺", "OAm", "OLA"]),
    ("top-topo", "TOP 与 TOPO",
     "TOP 三辛基膦（L 型，兼 Se 溶剂）；TOPO 三辛基膦氧化物（P=O 极性头基，L 型配体/溶剂）。两者易混淆，记录时必须写明角色（配体/溶剂/前驱体溶剂）。",
     ["TOP", "TOPO", "膦"]),
    ("ddt", "十二硫醇（DDT）",
     "X 型强结合硫醇；结合强但文献常报告引入空穴陷阱/淬灭、降低 PLQY；使用前必须查该体系的配对证据与交换前后 PLQY 数据。",
     ["十二硫醇", "DDT", "thiol"]),
    ("phosphonic", "膦酸类配体",
     "强多齿锚定（如 ODPA）；可置换油酸根。结合模式为氢膦酸根，化学计量与表面 Cd 过量相关。用于需要高热稳定性的场景，但可能过强占据表面。",
     ["膦酸", "ODPA", "phosphonic"]),
    ("ligand-exchange", "配体交换要点",
     "交换常伴随表面配体密度下降、陷阱生成、PLQY 变化与胶体稳定性变化；交换前后须配对记录吸收/PL/FWHM/PLQY 与分散性。硫醇交换、短链配体交换常掉 QY。",
     ["配体交换", "ligand exchange", "PLQY"]),
    ("shell", "核壳结构（CdSe/ZnS、CdSe/CdS）",
     "ZnS 壳带隙宽、钝化表面陷阱、提升 PLQY 与稳定性；CdS 壳可调发射至红光并缓解晶格应变。壳厚与晶格失配影响限域与缺陷；壳层生长需匹配前驱体活性。",
     ["核壳", "ZnS", "CdS", "包壳"]),
    ("surface", "表面化学与配体密度",
     "CdSe 表面存在 Cd/Se 终止面、空位与配位不饱和位点；配体密度、表面 Cd 过量（与油酸根 2:1 的电荷平衡关系）影响稳定性与陷阱。表面重建受配体、温度、溶剂影响。",
     ["表面", "配体密度", "表面过剩"]),
    ("defects", "缺陷与陷阱",
     "未钝化的表面悬挂键、Se/Cd 空位、配体脱附后暴露的位点都会形成陷阱态，导致 PLQY 下降与宽发射带。钝化（壳/配体）与洗涤工艺决定陷阱密度。",
     ["缺陷", "陷阱", "钝化"]),
    ("plqy", "PLQY 测量与比较",
     "PLQY 依赖测量方法（绝对积分球 vs 相对参比染料）；不同文献的 QY 不可直接横比。须记录激发波长、溶剂、浓度、积分方式与参比物。",
     ["PLQY", "量子产率", "测量"]),
    ("fwhm", "FWHM 与单分散性",
     "FWHM 越窄尺寸分布越均匀、色纯度越高；发射峰 FWHM 还受陷阱带/多峰叠加影响，拟合需注明方法。典型 CdSe 点 FWHM 20–40 nm / 80–140 meV。",
     ["FWHM", "半高宽", "单分散"]),
    ("stokes", "Stokes 位移",
     "Stokes 位移 = PL 峰能量 − 吸收峰能量（或峰位差）；受尺寸分布、表面态、核壳结构影响。报告时应明确用峰位 nm 差还是能量差（meV）。",
     ["Stokes", "斯托克斯"]),
    ("phases", "晶相（Wurtzite/Zinc blende）与堆垛缺陷",
     "CdSe 可形成纤锌矿（六方）或闪锌矿（立方）结构；合成条件与配体影响相选择，堆垛层错常见。XRD 峰形与 TEM 可判断；相结构影响带隙与形貌。",
     ["晶相", "纤锌矿", "闪锌矿", "XRD"]),
    ("nanoplatelets", "CdSe 纳米片（NPL）",
     "2D 纳米片具有原子级厚度控制与窄 FWHM；常通过配体（OA/OAm 比例）与温度控制各向异性生长。厚度以单层（ML）计，Ag 掺杂等后可改变发光。",
     ["纳米片", "NPL", "2D"]),
    ("doping", "掺杂（Ag 等）",
     "后合成阳离子交换可引入 Ag+ 等掺杂，产生新的发光峰并影响 PLQY；参数包括掺杂浓度、温度、时间。需同时优化多个目标（QY 与次级峰）。",
     ["掺杂", "Ag", "doping"]),
    ("characterization", "表征手段",
     "UV-Vis（吸收峰/1S 激子）、PL（峰位/FWHM/PLQY）、TEM（粒径/形貌）、XRD（晶相/尺寸）、XPS（表面组成）、NMR（配体结合与交换）、TGA/FTIR（配体热稳定性）。",
     ["表征", "UV-Vis", "TEM", "XRD", "XPS"]),
    ("stability", "稳定性：热/光/氧化",
     "配体脱附与氧化导致 PLQY 下降与峰位漂移；储存需避光/惰性气氛/低温。高温（尤其在 COC 熔融加工）下配体脱附风险高，需 TGA/变温 PL 验证。",
     ["稳定性", "氧化", "热稳定", "TGA"]),
    ("coc-interface", "COC 界面适配",
     "COC 是非极性透明烃类聚合物；长链、亲油配体先验更易分散；短链或强极性头基/无机钝化倾向团聚、雾度上升。COC 牌号 Tg 决定加工温度窗，熔融加工可能脱附配体。",
     ["COC", "环烯烃", "相容性", "薄膜"]),
    ("coc-experiments", "COC 薄膜实验设计",
     "先走溶液法基线：2 色目标粒径 × 2 壳厚 × 2 配体 × 2 负载量（16 组 + 对照）；响应为透过率、雾度、峰位/FWHM、PLQY 保持率、热收缩。再用升温梯度探熔融窗口。",
     ["COC", "DOE", "薄膜"]),
    ("applications", "应用场景",
     "CdSe QD 用于 QLED/显示色转换、太阳能电池/光电探测、荧光成像与传感；推动无镉替代（InP、钙钛矿）但 CdSe 在色纯度/稳定性上仍有优势。",
     ["应用", "QLED", "显示", "太阳能"]),
    ("perovskite", "钙钛矿纳米晶（邻域对照）",
     "CsPbBr3 绿光 ~510–530 nm，离子型配体（OA/OAm/DDAB）结合动态、易脱附，对极性溶剂与洗涤敏感；含铅。作为 CdSe 邻域参照，不进 CdSe 主线数据。",
     ["钙钛矿", "CsPbBr3", "邻域"]),
    ("inp", "InP 无镉量子点（对照）",
     "InP/ZnS 是重要无镉路线；前体活性、HF 刻蚀步骤与壳层匹配影响 QY 与稳定性；本项目数据以 CdSe 为主，InP 仅作对照。",
     ["InP", "无镉", "ZnS"]),
    ("cdse-ml", "CdSe_ML 公开基准（Kenis 组）",
     "Chem. Mater. 2024（Xu et al., DOI 10.1021/acs.chemmater.3c02751）公开热注入 CdSe 数据集：256 组实验、约 4900/5100 条紫外/PL 数据点；预测峰位与 FWHM，SHAP 分析显示时间、温度、Cd-油酸盐浓度重要。",
     ["CdSe_ML", "数据集", "基准"]),
    ("ml-limits", "配方代理模型适用域与误差",
     "本仓库的随机森林配方模型只在 CdSe_ML 公开工况（热注入/油酸/TOP-Se，210–300 °C，10–600 s）内训练；分布外测试 Peak MAE≈8.4 nm、FWHM MAE≈2.4 nm；树间 std 非置信区间；不预测 PLQY、不含换配体变量。",
     ["模型", "误差", "适用域"]),
    ("perovagent", "PerovAgent（钙钛矿配体智能体，方法参考）",
     "Hu group / Georgia Tech（MIT）：LLM Decider/Proposer/Summarizer + Blackboard，提出配体 SMILES → MLIP 结合能评估 → SMARTS 设计原则 + 配对验证 + 混杂审计；CsPbBr3 体系。本仓库借鉴其循环结构，目标改为启发式相容性代理分数。",
     ["PerovAgent", "配体发现", "agent"]),
    ("ligand-design-rules", "配体筛选经验规则（假设层）",
     "长烷基链（C12–C18）提供位阻、利于非极性基质分散；强锚定（膦酸/硫醇）提高热稳定但可能过强/带陷阱；支化与短链利于致密堆积但空间位阻小；头基极性过高与 COC 不利。全部为启发式假设，须文献/实验验证。",
     ["配体", "筛选", "经验"]),
    ("doe", "实验设计（DOE）与贝叶斯优化",
     "小样本阶段用随机/因子设计建立初始数据；有统一工况数据后用 GP/RF 代理 + 采集函数（EI/UCB）或贝叶斯优化；多目标（PLQY、FWHM、稳定性）用 Pareto 前沿；每轮结果回填再训练。",
     ["DOE", "贝叶斯", "优化"]),
    ("measurement-notes", "数据记录与可追溯",
     "每条记录绑定批次号、文件哈希、测量条件、方法版本；文献数值与自测值分列；不同条件（温度/浓度/溶剂/积分方式）数值不混排排名。",
     ["记录", "溯源", "可复现"]),
    ("coatings", "薄膜与器件工艺",
     "溶液旋涂/刮涂与熔融共混；膜厚、干燥速率、负载量影响自吸收、散射与雾度；QLED 需配体交换为短链/无机配体以保证载流子注入。",
     ["薄膜", "旋涂", "QLED"]),
    ("safety", "实验室安全",
     "Cd 有毒（致癌/肾毒性），Se 前驱体与 TOP 易燃/有气味，操作须通风橱、防护与合规废弃；合成建议需导师与实验室安全确认。",
     ["安全", "镉", "实验室"]),
    ("manual-01-gen-planning", "生成式实验规划与性质预测分离 [手册精读01]",
     "JCIS 2025：方案生成与性质预测分开，经筛选与人工评价后实际验证六组方案，六组均改善至少一项指标、三组推进帕累托前沿——两个统计口径不可互换。"
     "复现要点：冻结现有配方表，遮蔽一个可变因素，在允许集合内补全候选；先排除不可制备建议并报告排除数量，再比较检索/规则/模型三种推荐。",
     ["生成式规划", "帕累托", "逆向设计", "实验规划"]),
    ("manual-06-chatextract", "文献数据抽取：定位-抽取-复问校验 [手册精读06]",
     "Nat Commun 2024 ChatExtract：用定位、抽取、复问校验降低错误。本项目 literature_extract 对应此流程（pending_review + 页码定位），但手册 §28 反例提醒："
     "同一论文里不同样品/状态的数值不可拼接保持率（如 S1 薄膜 88% 不能除以 S2 母液 96%），跨面板证据必须有明确标识连接。",
     ["ChatExtract", "文献抽取", "数据抽取", "样品错配"]),
    ("manual-09-crosslink", "交联嵌段共聚物壳层保护量子点 [手册精读09]",
     "NPG Asia Materials 2020：交联条件改变对 PLQY 有影响，但未证明低涨缩。转成本课题实验时须把交联方式与条件和成膜保持率一起记录、设空白膜与原配体对照；"
     "薄膜绝对 PLQY 与保持率分开报告，不能由交联壳层直接推出低残余变形。",
     ["交联", "嵌段共聚物", "壳层保护", "PLQY保持率"]),
]

# map known DOIs from bundled sample evidence for citation-backed curated items
_EVIDENCE_DOI = {
    "oa": "10.1021/ja104351q",
    "phosphonic": "10.1021/jz1016729",
    "cdse-ml": "10.1021/acs.chemmater.3c02751",
    "manual-01-gen-planning": "10.1021/acs.jcim.4c01529",
    "manual-06-chatextract": "10.1038/s41467-024-45914-8",
    "manual-09-crosslink": "10.1038/s41427-020-0200-4",
}

_WORD_RE = re.compile(r"[a-z0-9]+")

# 领域同义词扩展：中文提问 → 英文论文里的对应词（全文库以英文为主，这是中文问法的最大缺口）
SYNONYMS: dict[str, list[str]] = {
    "油酸": ["oleic", "oa"], "油胺": ["oleylamine", "oam", "ola"], "配体交换": ["ligand", "exchange"],
    "核壳": ["core", "shell"], "量子产率": ["quantum", "yield", "plqy"], "发光效率": ["quantum", "yield", "plqy"],
    "半峰宽": ["fwhm"], "热注入": ["hot", "injection"], "钝化": ["passivation", "surface"],
    "薄膜": ["film"], "基质": ["matrix"], "粒径": ["diameter", "size", "particle"],
    "尺寸分布": ["size", "distribution"], "再吸收": ["reabsorption"], "团聚": ["aggregation", "agglomeration"],
    "缺陷": ["defect", "trap"], "稳定性": ["stability"], "量子点": ["quantum", "dot"],
    "合成": ["synthesis"], "前驱体": ["precursor"],
}


def expand_query_tokens(text: str, toks: list[str]) -> list[str]:
    """按原文命中的领域词追加同义英文 token（去重保序）。"""
    low = (text or "").lower()
    out = list(toks)
    seen = set(out)
    for zh, words in SYNONYMS.items():
        if zh in low:
            for w in words:
                if w not in seen:
                    seen.add(w)
                    out.append(w)
    return out
_HAN_RE = re.compile(r"[\u4e00-\u9fff]+")


def tokenize(text: str) -> list[str]:
    t = (text or "").lower()
    toks = _WORD_RE.findall(t)
    for seg in _HAN_RE.findall(t):
        if len(seg) == 1:
            toks.append(seg)
        else:
            toks.extend(seg[i:i + 2] for i in range(len(seg) - 1))
    return toks


class KnowledgeBase:
    def __init__(self, extra_file=None, load_corpus=True, corpus_limit=12000):
        self.docs: list[dict] = []
        self.extra_file = pathlib.Path(extra_file) if extra_file else EXTRA_FILE
        self._load_curated()
        if load_corpus:
            self._load_corpus(corpus_limit)
        self._load_extra()
        self._build_index()

    # ---------- loading ----------
    def _load_curated(self):
        for (cid, title, text, tags) in CURATED:
            self.docs.append({
                "id": "kb:" + cid, "title": title, "raw_text": text,
                "text": title + "。" + text,
                "tags": tags, "source": "curated_cdse_knowledge",
                "source_type": "curated_knowledge",
                "doi": _EVIDENCE_DOI.get(cid, ""),
            })

    def _load_corpus(self, limit=12000):
        for path in CORPUS_CANDIDATES:
            if not path or not path.exists():
                continue
            try:
                with open(path, encoding="utf-8-sig", newline="") as f:
                    reader = csv.DictReader(f)
                    n = 0
                    for r in reader:
                        title = (r.get("title") or "").strip()
                        abstract = (r.get("abstract") or "").strip()
                        if not title:
                            continue
                        # keep rows with abstract; also keep title-only if few
                        if not abstract:
                            continue
                        self.docs.append({
                            "id": "corpus:" + (r.get("paper_id") or str(len(self.docs))),
                            "title": title,
                            "text": title + "。" + abstract,
                            "tags": [], "source": str(path),
                            "source_type": "literature_evidence",
                            "doi": (r.get("doi") or "").strip(),
                            "year": r.get("year") or "", "venue": r.get("venue") or "",
                        })
                        n += 1
                        if n >= limit:
                            break
            except Exception:
                continue
            break

    def _load_extra(self):
        if not self.extra_file.exists():
            return
        index = {d.get("id"): i for i, d in enumerate(self.docs)}
        for line in self.extra_file.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                d = json.loads(line)
            except json.JSONDecodeError:
                continue
            # 用户对 curated 条目的修改覆盖内置版本（按 id 覆盖）
            if d.get("id") in index:
                self.docs[index[d["id"]]] = d
            else:
                self.docs.append(d)

    def _build_index(self):
        self.df: dict[str, int] = {}
        self.doc_tokens: list[dict[str, int]] = []
        self.doc_len: list[int] = []
        self.postings: dict[str, list[int]] = {}
        df: dict[str, int] = {}
        for idx, d in enumerate(self.docs):
            toks = tokenize(d.get("title", "") + " " + d.get("text", "") + " " + " ".join(d.get("tags", [])))
            cnt: dict[str, int] = {}
            for t in toks:
                cnt[t] = cnt.get(t, 0) + 1
            # prune very long tails for memory
            if len(cnt) > 400:
                cnt = dict(sorted(cnt.items(), key=lambda kv: -kv[1])[:400])
            for t in cnt:
                df[t] = df.get(t, 0) + 1
                self.postings.setdefault(t, []).append(idx)
            self.doc_tokens.append(cnt)
            self.doc_len.append(len(toks))
        self.df = df
        self.avg_len = (sum(self.doc_len) / len(self.doc_len)) if self.doc_len else 1.0
        self.n = len(self.docs)

    # ---------- search ----------
    def search(self, query: str, limit: int = 6):
        import math
        q_toks = expand_query_tokens(query, tokenize(query))
        if not q_toks:
            return {"query": query, "results": [], "n_docs": self.n,
                    "source_type": "knowledge_base", "note": "empty query"}
        qset = list(dict.fromkeys(q_toks))[:30]
        k1, b = 1.5, 0.75
        scored = []
        # 倒排候选：只评分含查询词的文档（万级文档时避免全表扫描）
        cand: set[int] = set()
        for t in qset:
            cand.update(getattr(self, "postings", {}).get(t, ()))
        for i in cand:
            cnt = self.doc_tokens[i]
            score = 0.0
            for t in qset:
                f = cnt.get(t, 0)
                if not f:
                    continue
                idf = math.log(1.0 + (self.n - self.df.get(t, 0) + 0.5) / (self.df.get(t, 0) + 0.5))
                score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * self.doc_len[i] / self.avg_len))
            if score > 0:
                # 轻微加权：curated 条目作为系统化知识优先展示
                if self.docs[i].get("source_type") in ("curated_knowledge", "user_note"):
                    score *= 1.15
                scored.append((score, i))
        scored.sort(key=lambda x: -x[0])
        out = []
        for score, i in scored[:max(1, int(limit))]:
            d = self.docs[i]
            text = d.get("text", "")
            snip = _snippet(text, q_toks)
            out.append({"id": d.get("id"), "title": d.get("title"), "snippet": snip,
                        "source": d.get("source"), "source_type": d.get("source_type"),
                        "doi": d.get("doi", ""), "year": d.get("year", ""),
                        "venue": d.get("venue", ""), "score": round(float(score), 3)})
        return {"query": query, "results": out, "n_docs": self.n,
                "source_type": "knowledge_base",
                "note": "检索片段来自知识库（curated 条目 + 本地语料标题/摘要），数值结论须回原文核对"}

    def stats(self):
        from collections import Counter
        c = Counter(d.get("source_type") for d in self.docs)
        return {"n_docs": self.n, "by_source_type": dict(c),
                "vocab": len(self.df), "extra_file": str(self.extra_file)}

    # ---------- management (list / edit / delete / reindex) ----------
    def list_docs(self, source_type=None, q=None, limit=200, offset=0):
        """列出知识库文档（可按来源类型与关键词过滤）。返回管理用元数据。"""
        out = []
        ql = (q or "").strip().lower()
        for d in self.docs:
            if source_type and d.get("source_type") != source_type:
                continue
            if ql and ql not in (d.get("title", "") + " " + d.get("text", "") + " " + " ".join(d.get("tags", []))).lower():
                continue
            out.append({k: d.get(k) for k in
                        ("id", "title", "source_type", "source", "doi", "year", "venue", "tags", "edited")}
                       | {"text": d.get("text", ""),
                          "editable": d.get("source_type") != "literature_evidence" or str(d.get("id", "")).startswith("pdf:"),
                          "deletable": d.get("source_type") == "user_note" or str(d.get("id", "")).startswith("pdf:")})
        total = len(out)
        return {"docs": out[offset:offset + limit], "total": total,
                "by_source_type": self.stats()["by_source_type"]}

    def _find_index(self, doc_id):
        for i, d in enumerate(self.docs):
            if d.get("id") == doc_id:
                return i
        return -1

    def update_note(self, doc_id, title=None, text=None, tags=None, doi=None):
        """修改一条知识（user_note / curated / pdf 切片）；语料只读。持久化并重建索引。"""
        i = self._find_index(doc_id)
        if i < 0:
            return {"ok": False, "error": "文档不存在"}
        d = self.docs[i]
        st = d.get("source_type")
        if st == "literature_evidence" and not str(d.get("id", "")).startswith("pdf:"):
            return {"ok": False, "error": "宽层语料条目为只读；请用「添加笔记」写自己的总结"}
        if title is not None:
            d["title"] = str(title).strip() or d.get("title", "")
        if text is not None:
            d["raw_text"] = str(text)
            d["text"] = d["title"] + "。" + str(text)
        elif title is not None and d.get("raw_text") is not None:
            d["text"] = d["title"] + "。" + str(d["raw_text"])
        if tags is not None:
            d["tags"] = [str(t).strip() for t in tags if str(t).strip()]
        if doi is not None:
            d["doi"] = str(doi).strip()
        d["edited"] = True
        d["edited_at"] = time.time()
        self._persist_extra()
        self._rebuild()
        return {"ok": True, "id": doc_id, "n_docs": self.n}

    def delete_note(self, doc_id):
        i = self._find_index(doc_id)
        if i < 0:
            return {"ok": False, "error": "文档不存在"}
        d = self.docs[i]
        st = d.get("source_type")
        is_pdf = str(d.get("id", "")).startswith("pdf:")
        if st == "curated_knowledge":
            return {"ok": False, "error": "精选知识不可删除，可修改内容"}
        if st == "literature_evidence" and not is_pdf:
            return {"ok": False, "error": "宽层语料条目为只读，不可删除"}
        self.docs.pop(i)
        self._persist_extra()
        self._rebuild()
        return {"ok": True, "id": doc_id, "n_docs": self.n}

    def delete_pdf_source(self, file_name):
        """按来源文件名删除某 PDF 的全部切片。"""
        before = len(self.docs)
        self.docs = [d for d in self.docs if not (str(d.get("id", "")).startswith("pdf:") and (d.get("tags") or [""])[0] == file_name)]
        removed = before - len(self.docs)
        if removed:
            self._persist_extra()
            self._rebuild()
        return {"ok": True, "removed": removed, "n_docs": self.n}

    def search_raw(self, query, limit=6, source_type=None):
        """带来源过滤的检索。"""
        res = self.search(query, limit=limit * 4 if source_type else limit)
        if source_type:
            res["results"] = [r for r in res["results"] if r.get("source_type") == source_type][:limit]
        return res

    def _persist_extra(self):
        """把 user_note / pdf 切片 / 被修改的 curated 条目重写回 extra 文件。"""
        self.extra_file.parent.mkdir(parents=True, exist_ok=True)
        with open(self.extra_file, "w", encoding="utf-8") as f:
            for d in self.docs:
                if (d.get("source_type") == "user_note" or str(d.get("id", "")).startswith("pdf:")
                        or d.get("edited")):
                    f.write(json.dumps(d, ensure_ascii=False) + "\n")

    def _rebuild(self):
        self._build_index()

    # ---------- ingest ----------
    def add_note(self, title: str, text: str, source="user_note", tags=None, doi=""):
        doc = {"id": "note:" + str(int(time.time() * 1000)), "title": title, "raw_text": text,
               "text": title + "。" + text,
               "tags": tags or [], "source": source, "source_type": "user_note", "doi": doi}
        self.extra_file.parent.mkdir(parents=True, exist_ok=True)
        with open(self.extra_file, "a", encoding="utf-8") as f:
            f.write(json.dumps(doc, ensure_ascii=False) + "\n")
        self.docs.append(doc)
        self._append_index(doc)
        return {"ok": True, "id": doc["id"], "n_docs": self.n}

    def add_pdf(self, path, max_chars_per_chunk=1400):
        from . import literature
        pages = literature.pdf_text(path)
        name = pathlib.Path(path).name
        added = 0
        for p in pages:
            text = (p.get("text") or "").strip()
            if len(text) < 40:
                continue
            for start in range(0, len(text), max_chars_per_chunk):
                chunk = text[start:start + max_chars_per_chunk]
                if len(chunk.strip()) < 40:
                    continue
                doc = {"id": f"pdf:{name}:p{p['page']}:{start}", "title": f"{name} p.{p['page']}",
                       "text": chunk, "tags": [name], "source": str(path),
                       "source_type": "literature_evidence", "doi": "", "year": ""}
                self.extra_file.parent.mkdir(parents=True, exist_ok=True)
                with open(self.extra_file, "a", encoding="utf-8") as f:
                    f.write(json.dumps(doc, ensure_ascii=False) + "\n")
                self.docs.append(doc)
                self._append_index(doc)
                added += 1
        return {"ok": True, "file": name, "chunks_added": added, "n_docs": self.n}

    def _append_index(self, doc):
        import math
        toks = tokenize(doc.get("title", "") + " " + doc.get("text", "") + " " + " ".join(doc.get("tags", [])))
        cnt: dict[str, int] = {}
        for t in toks:
            cnt[t] = cnt.get(t, 0) + 1
        if len(cnt) > 400:
            cnt = dict(sorted(cnt.items(), key=lambda kv: -kv[1])[:400])
        idx = len(self.doc_tokens)
        if not hasattr(self, "postings"):
            self.postings = {}
        for t in cnt:
            self.df[t] = self.df.get(t, 0) + 1
            self.postings.setdefault(t, []).append(idx)
        self.doc_tokens.append(cnt)
        self.doc_len.append(len(toks))
        self.n = len(self.docs)
        self.avg_len = sum(self.doc_len) / max(1, len(self.doc_len))


def _snippet(text, q_toks, width=90):
    """选命中最密集的窗口作片段（按不同查询词覆盖数、其次出现次数打分），长文档里比首命中更准。"""
    low = text.lower()
    toks = [t for t in dict.fromkeys(q_toks) if len(t) >= 2]
    if not toks:
        return text[:180].replace("\n", " ").strip()
    best_i, best_score = -1, (-1, -1)
    for t in toks:
        start = 0
        while True:
            i = low.find(t, start)
            if i < 0:
                break
            lo, hi = max(0, i - width // 2), i + width // 2
            window = low[lo:hi]
            score = (len({w for w in toks if w in window}), window.count(t))
            if score > best_score:
                best_score, best_i = score, i
            start = i + max(1, len(t))
    if best_i < 0:
        return text[:180].replace("\n", " ").strip()
    s = max(0, best_i - width // 2)
    return text[s:s + width * 2].replace("\n", " ").strip()


_kb_singleton = None


def get_kb(**kw):
    global _kb_singleton
    if _kb_singleton is None:
        _kb_singleton = KnowledgeBase(**kw)
    return _kb_singleton
