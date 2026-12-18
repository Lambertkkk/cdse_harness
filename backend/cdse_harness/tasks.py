# -*- coding: utf-8 -*-
"""任务式自动化：自然语言 → 任务识别 → 槽位填充 → 引导补全 → 流水线执行 → 成品。

设计原则（与项目「不编数」一致）：

1. **确定性流水线，LLM 只解释**。任务一旦识别，按固定步骤调工具；数值全部来自工具返回值。
   不依赖模型临时决定调哪个工具（那是不可复现的）。
2. **一次只问一个问题**，且必须给默认值。用户回「默认/你定/随便」即可跳过。
3. **不重复问已知信息**。槽位状态跨轮保存在服务端（按 session_id）。
4. **成品是「实验单」而不是一段话**：可直接照着做，含参数、预测、不确定度、风险与验证方案。
5. **缺什么就说什么**。任何一步失败都保留已完成部分，并明确标出没做到的。

任务清单：
- target_peak   目标发光峰位 → 反推合成配方
- ligand_screen 给基质/用途 → 配体筛选
- spectrum      给光谱文件 → 峰位/尺寸/相似配方
- model_next    给数据+目标列 → 建模 + 下一批实验
"""
from __future__ import annotations

import re

# ---------------- 槽位定义 ----------------

def _slot(key, label, kind="text", required=False, default=None, unit=None,
          question=None, hint=None, options=None, extract=None, lo=None, hi=None, when=None):
    return {"key": key, "label": label, "kind": kind, "required": required,
            "default": default, "unit": unit, "question": question, "hint": hint,
            "options": options, "extract": extract or [], "lo": lo, "hi": hi, "when": when}


# 枚举选项的中文别名（用于槽位抽取）；选项本身也会被当别名匹配。
_ENUM_WORDS = {
    "spectra_overlay": ["光谱叠加", "叠加", "光谱", "多条光谱", "pl 光谱"],
    "film_compare": ["膜对比", "膜保持率", "保持率", "残余", "md", "td", "成膜对比"],
    "screen24": ["24样", "24 样", "筛选", "帕累托", "pareto", "24片"],
    "brus_curve": ["brus", "粒径", "尺寸", "峰位粒径"],
}

MATRIX_ALIASES = {
    "COC": ["coc", "环烯烃", "环烯烃共聚物", "topas"],
    "PMMA": ["pmma", "亚克力", "有机玻璃", "聚甲基丙烯酸甲酯"],
    "PDMS_silicone": ["pdms", "硅胶", "硅橡胶"],
    "aqueous": ["水相", "水溶液", "aqueous", "水"],
    "toluene": ["甲苯", "toluene"],
}

LIGAND_ALIASES = {
    "oleic_acid": ["oa", "油酸", "oleic"],
    "oleylamine": ["oam", "ola", "油胺", "oleylamine"],
    "tri-octylphosphine": ["top", "三辛基膦", "trioctylphosphine"],
    "tri-octylphosphine_oxide": ["topo", "三辛基膦氧化物"],
    "1-dodecanethiol": ["ddt", "十二硫醇", "dodecanethiol"],
    "1-octadecene": ["ode", "十八烯", "octadecene"],
}

# ---------------- 任务定义 ----------------

TASKS = {
    "target_peak": {
        "name": "目标峰位反推配方",
        "summary": "给一个目标发光波长，从已有数据空间反推可执行的合成参数，并给验证方案。",
        "keywords": ["目标", "峰位", "波长", "发光", "nm", "纳米", "反推", "设计", "配方", "调到", "做到", "绿光", "红光", "蓝光"],
        "strong": [("反推", 3), ("目标峰", 4), ("做到", 2), ("调到", 2), ("设计", 1)],
        "examples": ["做到 530 nm", "我要绿光 530nm 的配方", "反推 620 nm 红光配方"],
        "slots": [
            _slot("target_peak_nm", "目标峰位", "number", required=True, unit="nm",
                  question="目标发光峰位是多少 nm？",
                  hint="CdSe 常见 450–650 nm；530 nm≈绿光，620 nm≈红光",
                  extract=[r"(\d{3}(?:\.\d+)?)\s*(?:nm|纳米)", r"峰位\s*(\d{3})", r"(\d{3})\s*nm"],
                  lo=400, hi=800),
            _slot("fwhm_max_nm", "FWHM 上限", "number", default=None, unit="nm",
                  question="半峰宽上限多少 nm？",
                  hint="回「不限」跳过。CdSe 常见 25–40 nm",
                  extract=[r"(?:fwhm|半峰宽|半高宽)\s*(?:≤|<|不超过|小于)?\s*(\d{1,2}(?:\.\d+)?)",
                           r"(?:fwhm|半峰宽)[^0-9]{0,8}(\d{1,2})"],
                  lo=10, hi=80),
            _slot("matrix", "目标基质", "enum", default="COC",
                  question="配体要匹配哪种基质？",
                  hint="COC / PMMA / PDMS_silicone / aqueous / toluene",
                  options=["COC", "PMMA", "PDMS_silicone", "aqueous", "toluene"]),
        ],
    },
    "ligand_screen": {
        "name": "配体筛选",
        "summary": "按目标基质和用途约束，从词表里筛配体，给排序理由、结构 3D 与文献线索。",
        "keywords": ["配体", "ligand", "筛选", "选", "推荐", "哪个", "哪种", "包覆", "表面"],
        "strong": [("配体", 3), ("ligand", 3), ("筛选", 2), ("包覆", 2), ("推荐", 1)],
        "examples": ["筛选 COC 用的配体", "哪些配体适合 PMMA", "配体筛选，要无硫的"],
        "slots": [
            _slot("matrix", "目标基质", "enum", required=True, default=None,
                  question="配体要匹配哪种基质？这直接决定筛选口径。",
                  hint="COC / PMMA / PDMS_silicone / aqueous / toluene",
                  options=["COC", "PMMA", "PDMS_silicone", "aqueous", "toluene"]),
            _slot("constraint", "额外约束", "text", default="",
                  question="有额外约束吗？（如耐高温、不要含硫、要短链）",
                  hint="可回「没有」",
                  extract=[r"(耐高温|高温|无硫|不含硫|短链|长链|水溶性|低毒)"]),
            _slot("candidates", "候选配体", "text", default="",
                  question="有指定候选配体吗？没有就用内置词表全量筛。",
                  hint="如「OA, OAm, TOPO」；回「没有」即用全量"),
        ],
    },
    "plot": {
        "name": "科研绘图",
        "summary": "给数据出图：光谱叠加 / 膜保持率对比 / 24 样筛选（帕累托）/ Brus 峰位-粒径；"
                   "输出 PNG+SVG(可编辑)+CSV+图注。",
        "keywords": ["画图", "绘图", "出图", "作图", "画一张", "帕累托", "pareto", "对比图", "图",
                     "画", "brus", "曲线"],
        "strong": [("画图", 4), ("绘图", 4), ("出图", 4), ("作图", 4), ("帕累托", 4),
                   ("pareto", 4), ("对比图", 3), ("画成", 3), ("画一", 3), ("画个", 3),
                   ("画", 2), ("brus", 4), ("曲线", 2)],
        "examples": ["画一张 24 样筛选的帕累托图", "把 PL.csv 画成光谱叠加图",
                     "画膜保持率对比图", "画 Brus 曲线"],
        "slots": [
            _slot("kind", "图的类型", "enum", required=True, default="spectra_overlay",
                  question="画哪种图？", hint="光谱叠加 / 膜对比 / 24 样筛选 / Brus 曲线",
                  options=["spectra_overlay", "film_compare", "screen24", "brus_curve"]),
            _slot("path", "数据文件", "path", default="",
                  question="请给出要绘图的数据文件路径（真实实验 CSV；可先拖入窗口上传）。",
                  hint="如 data/uploads/PL.csv，或白名单目录下的绝对路径；Brus 曲线不需要文件"),
            _slot("peak_nm", "峰位", "number", default=None, unit="nm",
                  question="Brus 曲线标哪个峰位（nm）？回「不用」跳过。", hint="如 530",
                  when={"kind": "brus_curve"}),
        ],
    },
    "spectrum": {
        "name": "光谱 → 尺寸 → 配方",
        "summary": "给一个 UV-Vis/PL 光谱文件，拟合峰位与 FWHM，估尺寸，找相似配方。",
        "keywords": ["光谱", "拟合", "吸收", "uv", "pl", "峰", "尺寸", "粒径", "csv"],
        "strong": [("拟合", 3), ("光谱", 2), ("粒径", 3), ("尺寸", 2), ("峰位", 1)],
        "examples": ["拟合这个光谱 xxx.csv", "帮我算粒径", "分析这条 UV-Vis"],
        "slots": [
            _slot("path", "光谱文件", "path", required=True,
                  question="光谱文件路径是？也可以把 CSV 直接拖进窗口。",
                  hint="支持 CSV（两列：波长, 强度）"),
            _slot("target_nm", "参考峰位", "number", default=None, unit="nm",
                  question="需要顺便找相似配方吗？给个参考峰位（nm），或回「不用」。",
                  hint="回「不用」则跳过配方检索"),
        ],
    },
    "model_next": {
        "name": "建模 + 下一批实验",
        "summary": "用你的数据训练模型，给出下一批最值得做的实验点（主动学习）。",
        "keywords": ["建模", "训练", "模型", "预测", "下一批", "实验设计", "主动学习", "数据"],
        "strong": [("建模", 3), ("训练", 3), ("下一批", 4), ("主动学习", 4), ("实验设计", 3)],
        "examples": ["用我的数据建模，预测下一批实验", "训练一个 Peak_nm 模型"],
        "slots": [
            _slot("path", "数据文件", "path", required=True,
                  question="用哪个数据文件建模？",
                  hint="右栏「数据」页可看可选文件，也可拖入 CSV"),
            _slot("target", "目标列", "text", required=True,
                  question="要预测哪一列？（如 Peak_nm / FWHM_nm）",
                  hint="通常是性能列，不是实验编号"),
            _slot("batch_size", "下一批实验数", "number", default=5,
                  question="下一批做几个实验点？",
                  hint="默认 5 个",
                  extract=[r"(\d{1,2})\s*(?:个|条|组|批)"]),
        ],
    },
    "paper_check": {
        "name": "发论文前自检",
        "summary": "投稿前自检：四个数字（同批配对现状）、本地文献/全文库规模、相关工作撞车线索、自检清单与结论三句话；只核对本地数据状态，不做投稿可行性判断。",
        "keywords": ["发论文", "投稿", "审稿", "自检", "够不够发", "准备发表", "发一篇"],
        "strong": [("发论文", 4), ("投稿", 3), ("论文自检", 4), ("审稿", 3), ("够不够发", 3)],
        "examples": ["发论文前自检：我的数据够不够发一篇？", "投稿前看看还缺什么"],
        "slots": [
            _slot("topic", "主题", "text", default="",
                  question="自检主题是什么？", hint="留空按默认的 CdSe/COC 体系自检"),
        ],
    },
    "literature": {
        "name": "文献配方抽取",
        "summary": "从 PDF 抽合成条件与性能字段，带原文定位；抽不到就留空，不猜。",
        "keywords": ["文献", "pdf", "论文", "抽取", "提取", "读文献", "这篇文章"],
        "strong": [("文献", 3), ("pdf", 3), ("抽取", 2), ("提取", 2), ("论文", 2)],
        "examples": ["从这篇文献抽配方 xxx.pdf", "帮我读这篇 PDF 的实验条件"],
        "slots": [
            _slot("path", "PDF 文件", "path", required=True,
                  question="哪个 PDF？给绝对路径，或直接把文件拖进窗口。",
                  hint="支持本地 PDF；扫描版（无文字层）抽不出内容"),
        ],
    },
}

_TASK_PRIORITY = ["plot", "target_peak", "ligand_screen", "spectrum", "model_next", "literature", "paper_check"]


def catalog():
    """给 UI/LLM 用的任务清单（能力自述）。"""
    return [{"key": k, "name": v["name"], "summary": v["summary"],
             "examples": v.get("examples") or []} for k, v in TASKS.items()]


# ---------------- 抽取工具 ----------------

def _find_number(text, patterns):
    for p in patterns:
        m = re.search(p, text, re.I)
        if m:
            try:
                return float(m.group(1))
            except (ValueError, IndexError):
                continue
    return None


def _find_enum(text, aliases):
    low = text.lower()
    for canon, words in aliases.items():
        for w in words:
            if re.search(r"(?<![a-z])" + re.escape(w) + r"(?![a-z])", low):
                return canon
    return None


def _find_ligands(text):
    low = text.lower()
    hits = []
    for canon, words in LIGAND_ALIASES.items():
        for w in words:
            if re.search(r"(?<![a-z])" + re.escape(w) + r"(?![a-z])", low):
                hits.append(canon)
                break
    return hits


def _find_path(text):
    m = re.search(r'([A-Za-z]:\\[^\s"\']+\.(?:csv|xlsx|xls|txt|tsv|pdf))', text, re.I)
    if m:
        return m.group(1)
    m = re.search(r'([^\s"\']+\.(?:csv|xlsx|xls|txt|tsv|pdf))', text, re.I)
    return m.group(1) if m else None


_ACCEPT = ("默认", "你定", "随便", "都行", "不限", "没有", "无", "跳过", "不用", "不确定", "不知道")


def _is_accept(text):
    t = text.strip().lower()
    if len(t) > 12:
        return False
    return any(a in t for a in _ACCEPT)


def detect(question):
    """从一句话里判断任务类型。返回 (task_key|None, 已抽到的槽位)。"""
    if not question or len(question.strip()) < 2:
        return None, {}
    low = question.lower()
    # 问「某个量是多少」的问句不是派单请求。
    # 例：「配体对 COC 薄膜的吸附能是多少」含「配体」→ 会被 ligand_screen
    # 的强关键词(3 分)命中，但用户问的是吸附能，不是要一份筛选实验单。
    # 判断：句子是疑问句且问的是工具给不出的物理量（吸附能/结合能/PLQY/带隙…），
    # 交回自由问答，让模型按红线回答「算不了」。
    _ASK = r"(多少|多大|几|什么|哪个|哪种|吗|？|\?)"
    _UNSOLVABLE = (r"(吸附能|结合能|脱附|陷阱密度|淬灭|量子产率|plqy|荧光量子|"
                   r"带隙|能带|homo|lumo|偶极|结合强度|钝化效果|稳定性寿命)")
    if re.search(_ASK, question) and re.search(_UNSOLVABLE, low):
        # 只有明确问数值/物理量才让路；「筛选 X 用的配体」这种纯派单不受影响
        if not re.search(r"(帮我|请|给我|筛选|推荐|排序|反推|设计)", question):
            return None, {}
    # 「查/搜文献」是检索需求，不是 PDF 抽取：没有具体文件就不走 literature 任务
    has_pdf = bool(re.search(r"\.pdf\b", question, re.I))
    if not has_pdf and re.search(r"查|搜|找|检索|推荐.*文献|相关文献|search", question):
        # 只是问「有哪些文献」→ 交给自由问答/知识库检索，不抢任务
        if re.search(r"文献|paper|文献库", question, re.I):
            return None, {}
    best, best_score = None, 0
    for key in _TASK_PRIORITY:
        spec = TASKS[key]
        # literature 任务必须带 PDF 路径，否则不算
        if key == "literature" and not has_pdf:
            continue
        score = 0
        for kw in spec["keywords"]:
            if kw.lower() in low:
                score += 1
        for kw, w in spec.get("strong", []):
            if kw.lower() in low:
                score += w
        if score > best_score:
            best, best_score = key, score
    if best_score < 2:
        return None, {}
    return best, extract_slots(best, question)


def extract_slots(task_key, question):
    """按任务定义从文本里抽槽位。只填抽到的，抽不到保持原样。"""
    spec = TASKS.get(task_key)
    if not spec:
        return {}
    out = {}
    for s in spec["slots"]:
        if s["kind"] == "number" and s.get("extract"):
            v = _find_number(question, s["extract"])
            if v is not None:
                out[s["key"]] = v
        elif s["kind"] == "enum":
            # 枚举槽位按「该槽位自己的 options」匹配，不能一律用基质别名表
            # （否则 plot 任务的 kind 槽位永远抽不到）。matrix 槽位保持原基质别名。
            if s["key"] == "matrix" or not s.get("options"):
                v = _find_enum(question, MATRIX_ALIASES)
            else:
                aliases = {}
                for opt in s["options"]:
                    aliases[opt] = [opt] + _ENUM_WORDS.get(opt, [])
                v = _find_enum(question, aliases)
            if v:
                out[s["key"]] = v
        elif s["kind"] == "path":
            v = _find_path(question)
            if v:
                out[s["key"]] = v
    # 任务特化的补充抽取
    if task_key == "ligand_screen":
        lig = _find_ligands(question)
        if lig:
            out["candidates"] = ",".join(lig)
        if re.search(r"耐高温|高温", question):
            out["constraint"] = "耐高温"
        elif re.search(r"无硫|不含硫", question):
            out["constraint"] = "无硫"
    if task_key == "target_peak":
        # 「530 绿光」这类没有单位的写法
        if "target_peak_nm" not in out:
            m = re.search(r"(?:绿光|红光|蓝光|发光|做到|调到)\D{0,6}(\d{3})", question)
            if m:
                out["target_peak_nm"] = float(m.group(1))
    if task_key == "plot":
        # 图类型：先看显式 kind，再看中文词；同时抽取 path 与 peak_nm
        m = re.search(r"(?:kind|图型|类型)\s*[:=：]?\s*([a-z_]+)", question, re.I)
        if m and m.group(1) in ("spectra_overlay", "film_compare", "screen24", "brus_curve"):
            out["kind"] = m.group(1)
        if "path" not in out:
            v = _find_path(question)
            if v:
                out["path"] = v
        if "peak_nm" not in out:
            m = re.search(r"(\d{3}(?:\.\d+)?)\s*(?:nm|纳米)", question, re.I)
            if m:
                out["peak_nm"] = float(m.group(1))
    if task_key == "paper_check":
        out["topic"] = str(question or "").strip()
    if task_key == "model_next":
        # 目标列：优先「预测 X」「目标列 X」，其次句中出现的已知性能列名
        m = re.search(r"(?:预测|目标列|target)\s*(?:是|为|:|：)?\s*([A-Za-z_][A-Za-z0-9_]{1,24})", question)
        if m:
            out["target"] = m.group(1).strip()
        else:
            for known in ("Peak_nm", "FWHM_nm", "PLQY", "peak_nm", "fwhm_nm"):
                if known.lower() in question.lower():
                    out["target"] = known
                    break
        # 批大小
        m = re.search(r"(\d{1,2})\s*(?:个|条|组)\s*实验", question)
        if m:
            out["batch_size"] = int(m.group(1))
    return out


# ---------------- 状态 ----------------

def new_state(task_key):
    spec = TASKS[task_key]
    return {"task": task_key, "slots": {}, "asked": [], "status": "active",
            "history": [], "deliverable": None}


def missing_slots(state):
    spec = TASKS[state["task"]]
    out = []
    for s in spec["slots"]:
        if state["slots"].get(s["key"]) in (None, ""):
            # 有默认值的槽位（不论必填与否）直接落默认值，不打扰用户
            if s.get("default") is not None:
                state["slots"][s["key"]] = s["default"]
                continue
            if not s["required"]:
                continue
            out.append(s)
    return out


def _coerce(slot, raw):
    """把用户回答转成槽位值。"""
    if raw is None:
        return None
    t = str(raw).strip()
    if slot["kind"] == "number":
        v = _find_number(t, slot.get("extract") or [r"(\d+(?:\.\d+)?)"])
        if v is None:
            return None
        if slot.get("lo") is not None and v < slot["lo"]:
            return None
        if slot.get("hi") is not None and v > slot["hi"]:
            return None
        return v
    if slot["kind"] == "enum":
        return _find_enum(t, MATRIX_ALIASES) or None
    if slot["kind"] == "path":
        return _find_path(t) or None
    return t


def advance(state, question, svc):
    """推进一轮：抽信息 → 补槽位 → 要么追问，要么执行流水线。"""
    task_key = state["task"]
    spec = TASKS[task_key]

    # 1) 从本轮输入抽信息
    got = extract_slots(task_key, question)

    # 2) 如果上一轮问了某个必填槽位，优先把这句话当作回答
    pend = state.get("pending")
    if pend:
        for s in spec["slots"]:
            if s["key"] != pend:
                continue
            if _is_accept(question):
                if s.get("default") is not None:
                    state["slots"][s["key"]] = s["default"]
                elif not s["required"]:
                    state["slots"][s["key"]] = s.get("default")
                # 必填且无默认 → 保持缺失，下一轮换个问法
            else:
                v = _coerce(s, question)
                if v is not None:
                    state["slots"][s["key"]] = v
        state["pending"] = None

    # 3) 合并本轮抽到的（不覆盖已有值，除非原来为空）
    for k, v in got.items():
        if state["slots"].get(k) in (None, ""):
            state["slots"][k] = v

    state["history"].append(question)

    # 4) 必填还缺 → 问一个问题
    miss = missing_slots(state)
    if miss:
        s = miss[0]
        state["pending"] = s["key"]
        state["asked"].append(s["key"])
        opts = list(s.get("options") or [])
        if s.get("default") is not None:
            opts = opts + [f"默认（{s['default']}）"]
        elif not s["required"]:
            opts = opts + ["跳过"]
        return {"kind": "task", "task": task_key, "task_name": spec["name"],
                "status": "need_info", "slots": dict(state["slots"]),
                "missing": [m["key"] for m in miss],
                "question": s.get("question") or f"请给出 {s['label']}",
                "hint": s.get("hint"), "unit": s.get("unit"), "options": opts,
                # slot_* 供前端渲染结构化输入（数值框/文本框/选文件），不再让用户在聊天框手打路径
                "slot_key": s["key"], "slot_kind": s.get("kind") or "text",
                "slot_label": s["label"],
                "filled": _filled_view(state)}

    # 5) 可选槽位不再追问（手册交互原则：只为必填缺项打扰用户一次）
    #    有默认值的直接落默认值；无默认值的跳过不设，并在实验单 caveats 里标注缺省。
    skipped_optional = []
    for s in spec["slots"]:
        if s["required"]:
            continue
        # 条件槽位：when 条件不满足就当它不存在（例如 plot 的 peak_nm 只在 brus_curve 时有意义）
        when = s.get("when")
        if when:
            ok = True
            for k, allowed in when.items():
                if state["slots"].get(k) not in (allowed if isinstance(allowed, (list, tuple)) else [allowed]):
                    ok = False
                    break
            if not ok:
                continue
        if s.get("default") is not None:
            state["slots"].setdefault(s["key"], s["default"])
            if state["slots"].get(s["key"]) in (None, ""):
                state["slots"][s["key"]] = s["default"]
            continue
        if state["slots"].get(s["key"]) in (None, ""):
            skipped_optional.append(s["label"])

    # 绘图任务的真实数据门槛：非 brus_curve 必须给文件路径（必填追问一次；不再用教学数据兜底）
    if task_key == "plot" and state["slots"].get("kind") != "brus_curve" and not state["slots"].get("path"):
        state["pending"] = "path"
        state["asked"].append("path")
        return {"kind": "task", "task": task_key, "task_name": spec["name"],
                "status": "need_info", "slots": dict(state["slots"]),
                "missing": ["path"],
                "question": "请选择要绘图的数据文件（真实实验 CSV），或点下方选文件直接上传。",
                "hint": "仓库内相对路径或白名单绝对路径。Brus 曲线不需要文件，直接说「画 Brus 曲线」即可。",
                "unit": None, "options": [], "slot_key": "path", "slot_kind": "path",
                "slot_label": "数据文件",
                "filled": _filled_view(state)}

    # 6) 齐了 → 跑流水线
    runner = {"target_peak": _run_target_peak, "ligand_screen": _run_ligand_screen,
              "spectrum": _run_spectrum, "model_next": _run_model_next,
              "literature": _run_literature, "plot": _run_plot, "paper_check": _run_paper_check}[task_key]
    try:
        deliverable = runner(state["slots"], svc)
        if skipped_optional:
            deliverable.setdefault("caveats", []).append(
                f"可选信息未提供（{'、'.join(skipped_optional)}）：按缺省不设，结果中已标注；需要时补一句即可重跑。")
        state["status"] = "done"
        state["deliverable"] = deliverable
        return {"kind": "task", "task": task_key, "task_name": spec["name"],
                "status": "done", "slots": dict(state["slots"]),
                "deliverable": deliverable, "filled": _filled_view(state)}
    except Exception as exc:
        state["status"] = "error"
        return {"kind": "task", "task": task_key, "task_name": spec["name"],
                "status": "error", "slots": dict(state["slots"]),
                "error": f"{type(exc).__name__}: {exc}",
                "question": "这一步失败了。要不要换个参数或数据再试？",
                "filled": _filled_view(state)}


def _filled_view(state):
    spec = TASKS[state["task"]]
    out = []
    for s in spec["slots"]:
        v = state["slots"].get(s["key"])
        if v in (None, ""):
            continue
        out.append({"key": s["key"], "label": s["label"], "value": v,
                    "unit": s.get("unit") or "", "required": s["required"]})
    return out


# ---------------- 成品构造 ----------------

def _sheet(title, task, slots, sections, sources=None, caveats=None):
    return {"kind": "experiment_sheet", "task": task, "title": title,
            "slots": slots, "sections": sections,
            "sources": sources or [], "caveats": caveats or []}


def _sec_table(title, columns, rows, note=None):
    return {"type": "table", "title": title, "columns": columns, "rows": rows, "note": note}


def _sec_kv(title, items):
    return {"type": "kv", "title": title, "items": items}


def _sec_list(title, items, tone="normal"):
    return {"type": "list", "title": title, "items": items, "tone": tone}


def _sec_text(title, text):
    return {"type": "text", "title": title, "text": text}


def _sec_image(title, files, caption=None):
    """图片段：前端据此在对话里直接渲染图（可放大），路径仅限 data/plots 产物。"""
    return {"type": "image", "title": title, "caption": caption,
            "png": (files or {}).get("png"), "svg": (files or {}).get("svg"),
            "csv": (files or {}).get("csv"), "overlay": (files or {}).get("overlay")}


# ---------------- 流水线：目标峰位反推配方 ----------------

def _run_target_peak(slots, svc):
    target = float(slots["target_peak_nm"])
    fwhm_max = slots.get("fwhm_max_nm")
    matrix = slots.get("matrix") or "COC"
    reg = svc.agent.registry

    inv = reg.call("inverse_design", {"target_nm": target, "limit": 6})
    if not inv.get("ok"):
        raise RuntimeError(f"反推失败：{inv.get('error')}")

    cands = inv.get("candidates") or []
    if not cands:
        raise RuntimeError("模型没有给出候选配方")

    # 按 FWHM 约束过滤（若有）
    if fwhm_max:
        kept = [c for c in cands if c.get("predicted_fwhm_nm", 99) <= float(fwhm_max)]
        if kept:
            cands = kept

    rows = []
    for c in cands[:5]:
        rows.append([
            f"{c['cd_mm']:g}", f"{c['se_mm']:g}", f"{c['oa_cd_ratio']:g}",
            f"{c['t_reactor_c']:g}", f"{c['t_s']:g}",
            f"{c['predicted_peak_nm']:.1f}", f"{c['predicted_fwhm_nm']:.1f}",
            f"{c['deviation_nm']:+.1f}",
            "新" if c.get("is_new_point") else "近",
        ])

    best = cands[0]
    closest = min(abs(c["deviation_nm"]) for c in cands)

    # 配体方案：按基质取默认配体并做卡片
    ligand_canon = "oleic_acid"
    lig_card = reg.call("ligand_card", {"name": "OA", "matrix": matrix})
    lig_info = {}
    if lig_card.get("ok"):
        d = lig_card.get("descriptor") or {}
        c = lig_card.get("compatibility") or {}
        lig_info = {"name": d.get("chinese_name") or d.get("canonical") or "OA",
                    "headgroup": d.get("headgroup"), "smiles": d.get("smiles"),
                    "score": c.get("score"), "grade": c.get("grade"),
                    "rationale": (c.get("rationale") or [])[:3]}

    sections = [
        _sec_kv("目标", [
            ["目标峰位", f"{target:.0f} nm"],
            ["FWHM 上限", f"{fwhm_max:.0f} nm" if fwhm_max else "不限"],
            ["目标基质", matrix],
        ]),
        _sec_table(
            "推荐配方（按与目标偏差排序）",
            ["Cd (mM)", "Se (mM)", "OA/Cd", "T (°C)", "t (s)", "预测峰位 (nm)", "预测 FWHM (nm)", "偏差 (nm)", "新颖度"],
            rows,
            note="参数空间采样反推。「新」= 远离已有实验点，「近」= 靠近已验证区域。"),
        _sec_kv("首选方案", [
            ["Cd 浓度", f"{best['cd_mm']:g} mM"],
            ["Se 浓度", f"{best['se_mm']:g} mM"],
            ["OA/Cd 比", f"{best['oa_cd_ratio']:g}"],
            ["反应温度", f"{best['t_reactor_c']:g} °C"],
            ["生长时间", f"{best['t_s']:g} s"],
            ["预测峰位", f"{best['predicted_peak_nm']:.1f} nm"],
            ["预测 FWHM", f"{best['predicted_fwhm_nm']:.1f} nm"],
            ["离最近已有实验", f"{best.get('nearest_train_distance', 0):.2f}（归一化）"],
            ["是否新点", "是（外推）" if best.get("is_new_point") else "否（靠近已验证区域）"],
        ]),
    ]

    if lig_info:
        sections.append(_sec_kv("配体方案", [
            ["配体", str(lig_info.get("name"))],
            ["头基", str(lig_info.get("headgroup"))],
            [f"{matrix} 相容性", f"{lig_info.get('score')} / 100 ({lig_info.get('grade')})"],
        ]))
        if lig_info.get("rationale"):
            sections.append(_sec_list("相容性依据", lig_info["rationale"]))

    # 风险：只写会影响判断的事实，不解释表格怎么读
    risks = []
    if closest > 15:
        risks.append(f"参数空间内无可达 {target:.0f} nm 的组合，最近偏差 {closest:.1f} nm；"
                     "目标超出数据覆盖范围。")
    if best.get("is_new_point"):
        risks.append(f"外推点：与最近实验的归一化距离 {best.get('nearest_train_distance')}，"
                     "误差大于 CV 指标。")
    elif best.get("nearest_train_distance", 1) < 0.05:
        risks.append("与已有实验点几乎重合，该点若已做过应直接采用实测值。")
    if fwhm_max:
        risks.append("FWHM 为第二输出，精度低于峰位。")
    risks.append("模型 MAE ≈ 7.5 nm（holdout），峰位误差量级 ±10 nm。")
    risks.append("参数范围限于训练数据区间；换配体/前驱体/溶剂不在覆盖内。")
    sections.append(_sec_list("风险", risks, tone="warn"))

    sections.append(_sec_list("验证步骤", [
        f"1. 按首选方案合成一次，测 UV-Vis 与 PL，核对峰位是否落在 {target - 10:.0f}–{target + 10:.0f} nm。",
        "2. 补一个温度对照（±20 °C）——温度是贡献最大的特征。",
        "3. 峰位偏低则延长生长时间，偏高则降温度；方向依据特征重要性，须实测确认。",
        "4. 实测结果记入批次库，重新建模时纳入。",
    ]))

    return _sheet(f"目标 {target:.0f} nm 配方实验单", "target_peak", slots, sections,
                  sources=[{"type": "model_prediction", "detail": "CdSe_ML 随机森林（Peak_nm / FWHM_nm）"},
                           {"type": "heuristic_screening", "detail": "配体-基质相容性初筛"}],
                  caveats=["预测值来自代理模型，不是实测", "候选参数仅限训练数据空间"])


# ---------------- 流水线：配体筛选 ----------------

def _run_ligand_screen(slots, svc):
    matrix = slots.get("matrix") or "COC"
    constraint = (slots.get("constraint") or "").strip()
    cand_raw = (slots.get("candidates") or "").strip()
    reg = svc.agent.registry

    if cand_raw:
        names = [x.strip() for x in re.split(r"[,，、;；\s]+", cand_raw) if x.strip()]
    else:
        names = ["OA", "OAm", "TOPO", "TOP", "DDT", "ODE", "ODPA"]

    # 约束过滤
    dropped = []
    if "无硫" in constraint:
        keep = [n for n in names if n.upper() not in ("DDT",)]
        dropped = [n for n in names if n not in keep]
        names = keep

    r = reg.call("recommend_ligands", {"candidates": names, "matrix": matrix})
    if not r.get("ok"):
        raise RuntimeError(f"筛选失败：{r.get('error')}")

    ranking = r.get("ranking") or []
    rows = []
    for i, x in enumerate(ranking, 1):
        # recommend_ligands 的 ranking 项是扁平结构：candidate/canonical/score/grade/rationale
        canon = x.get("canonical")
        name = x.get("candidate") or canon or "—"
        # 补头基/链长需要单查 ligand_card
        card = reg.call("ligand_card", {"name": name, "matrix": matrix}) if name != "—" else {}
        d = (card.get("descriptor") or {}) if card.get("ok") else {}
        rows.append([str(i),
                     str(d.get("chinese_name") or canon or name),
                     str(d.get("headgroup") or "—"),
                     str(d.get("chain_carbons") or "—"),
                     f"{x.get('score')}" if x.get("score") is not None else "—",
                     str(x.get("grade") or "—")])

    sections = [
        _sec_kv("筛选条件", [["目标基质", matrix],
                            ["额外约束", constraint or "无"],
                            ["候选数", str(len(names))]]),
        _sec_table("排序（筛选级，不是性能排名）",
                   ["#", "配体", "头基", "链长", "相容性", "等级"], rows,
                   note="分数是手写 rubric 的启发式相容性，未经实验校准；只能用来排排查顺序。"),
    ]

    # 前 3 名的理由 + 3D
    top = ranking[:3]
    detail = []
    for x in top:
        nm = x.get("candidate") or x.get("canonical") or "—"
        rat = "；".join((x.get("rationale") or [])[:2]) or "无"
        detail.append(f"{nm}（{x.get('score')} 分）：{rat}")
    if detail:
        sections.append(_sec_list("前 3 名依据", detail))

    # 最佳配体的 3D 与配位几何
    if top:
        card0 = reg.call("ligand_card", {"name": top[0].get("candidate") or "OA", "matrix": matrix})
        d0 = (card0.get("descriptor") or {}) if card0.get("ok") else {}
        smi = d0.get("smiles")
        if smi:
            g = reg.call("coordination_estimate",
                         {"smiles": smi, "headgroup": d0.get("headgroup") or "carboxylate"})
            if g.get("ok"):
                sections.append(_sec_kv("首选配体的配位几何（估算）", [
                    ["Cd–配位原子", f"{g.get('contact_distance_A')} Å"],
                    ["配体伸展长度", f"{g.get('ligand_reach_A')} Å"],
                    ["投影面积", f"{g.get('estimated_footprint_A2')} Å²"],
                    ["5 nm 点最大覆盖", f"≈ {g.get('max_ligands_on_5nm_dot')} 个"],
                ]))

    if dropped:
        sections.append(_sec_list("被约束排除", [f"{n}（含硫，与「无硫」约束冲突）" for n in dropped],
                                  tone="warn"))

    sections.append(_sec_list("风险", [
        "分数为手写 rubric，未经实验校准，仅用于排序。",
        "未计入纯度、溶剂、配体交换效率、实际表面覆盖度。",
        "配位几何为估算，不含结合能（Cd 无力场参数）。",
    ], tone="warn"))

    sections.append(_sec_list("验证步骤", [
        "1. 首选配体做一次配体交换，测 PLQY 与峰位漂移。",
        "2. 设不加配体的空白对照。",
        "3. 至少 3 个批次。",
    ]))

    return _sheet(f"{matrix} 配体筛选结果", "ligand_screen", slots, sections,
                  sources=[{"type": "heuristic_screening", "detail": "COC 相容性 rubric"},
                           {"type": "computed_descriptor", "detail": "RDKit 描述符 / 几何估算"}])


# ---------------- 流水线：光谱 → 尺寸 → 配方 ----------------

def _run_spectrum(slots, svc):
    path = slots["path"]
    reg = svc.agent.registry

    fit = reg.call("spectra_fit", {"path": path})
    if not fit.get("ok"):
        raise RuntimeError(f"拟合失败：{fit.get('error')}")

    # spectra_fit 的字段在 fit 子对象里
    f = fit.get("fit") or {}
    peak = f.get("peak_nm")
    fwhm = f.get("fwhm_nm")
    amp = f.get("amplitude")
    base = f.get("baseline")
    rmse = f.get("rmse")
    unc = f.get("peak_uncertainty_nm")
    wl_range = fit.get("wavelength_range_nm") or []

    items = []
    if peak is not None:
        items.append(["峰位", f"{peak} nm"])
    if fwhm is not None:
        items.append(["FWHM", f"{fwhm} nm"])
    if unc is not None:
        items.append(["峰位不确定度", f"{unc} nm"])
    if amp is not None:
        items.append(["峰高", str(amp)])
    if base is not None:
        items.append(["基线", str(base)])
    if rmse is not None:
        items.append(["拟合 RMSE", str(rmse)])
    if wl_range:
        items.append(["波长范围", f"{wl_range[0]}–{wl_range[1]} nm"])
    items.append(["拟合方法", str(f.get("method") or "—")])

    sections = [
        _sec_kv("光谱拟合结果", items),
    ]

    # 尺寸估算（用拟合峰）
    if peak:
        br = reg.call("brus_size", {"peak_nm": float(peak)})
        if br.get("ok") and br.get("diameter_nm"):
            prm = br.get("parameters") or {}
            sections.append(_sec_kv("Brus 有效质量近似估径", [
                ["估算直径", f"{br.get('diameter_nm')} nm"],
                ["参数", f"me={prm.get('me')} mh={prm.get('mh')} ε={prm.get('eps')} Eg_bulk={prm.get('bulk_gap_ev')} eV"],
            ]))
            sections.append(_sec_text(
                "粒径说明",
                f"直径对 me/mh/ε 取值敏感，文献参数差异可致 10–20% 偏差；量级参考，须 TEM/XRD 确认。"))

    # 相似配方
    ref_nm = slots.get("target_nm") or peak
    if ref_nm:
        rs = reg.call("recipes_search", {"target_nm": float(ref_nm), "limit": 5})
        if rs.get("ok") and rs.get("results"):
            rows = []
            for x in rs["results"]:
                rows.append([f"{x.get('cd_mm', '—')}", f"{x.get('se_mm', '—')}",
                             f"{x.get('oa_cd_ratio', '—')}", f"{x.get('t_reactor_c', '—')}",
                             f"{x.get('t_s', '—')}", f"{x.get('peak_nm', '—')}"])
            sections.append(_sec_table(
                f"相似实测配方（参考 {float(ref_nm):.0f} nm）",
                ["Cd", "Se", "OA/Cd", "T", "t", "实测峰位"], rows,
                note="训练数据中的实测配方。"))

    sections.append(_sec_list("风险", [
        "单高斯模型：不对称或多峰谱会被拟合吸收，R² 高不等于模型正确。",
        "Brus 近似在强限域（<3 nm）误差大，忽略表面态与配体。",
        "FWHM 受狭缝宽度与浓度影响，跨批次不可直接比较。",
    ], tone="warn"))

    sections.append(_sec_list("下一步", [
        "FWHM > 40 nm 时先查尺寸分布与聚集，再查配方。",
        "光谱记入批次库，可与合成参数关联。",
    ]))

    return _sheet(f"光谱分析：{str(path).split(chr(92))[-1]}", "spectrum", slots, sections,
                  sources=[{"type": "computed_from_spectrum", "detail": str(f.get("method"))}])


# ---------------- 流水线：文献配方抽取 ----------------

_FIELD_LABEL = {
    "temperature_c": ("反应温度", "°C"),
    "growth_time_s": ("生长时间", "s"),
    "ligands": ("配体", ""),
    "oa_cd_ratio": ("OA/Cd 比", ""),
    "uv_peak_nm": ("UV 峰位", "nm"),
    "pl_peak_nm": ("PL 峰位", "nm"),
    "fwhm_nm": ("FWHM", "nm"),
    "plqy_percent": ("PLQY", "%"),
    "phase": ("晶相/形貌", ""),
}

_PHASE_LABEL = {"NPL": "纳米片 (NPL)", "zinc_blende": "闪锌矿", "wurtzite": "纤锌矿", "PQD": "量子点"}


# ---------------- 流水线：科研绘图 ----------------

def _run_plot(slots, svc):
    kind = slots.get("kind") or "spectra_overlay"
    reg = svc.agent.registry
    args = {"kind": kind}
    if slots.get("path"):
        args["path"] = slots["path"]
    if slots.get("peak_nm") is not None:
        args["peak_nm"] = float(slots["peak_nm"])
    r = reg.call("plot_data", args)
    if not r.get("ok"):
        raise RuntimeError(f"绘图失败：{r.get('error')}")
    files = r.get("files") or {}
    def _bn(p):
        return str(p).replace("\\", "/").split("/")[-1] if p else "—"
    sections = [
        _sec_image("生成的图", files, caption=str(r.get("caption") or "") or None),
        _sec_kv("产物", [
            ["PNG", _bn(files.get("png"))],
            ["SVG", _bn(files.get("svg"))],
            ["CSV", _bn(files.get("csv"))],
            ["目录", str(r.get("dir") or "")],
        ]),
    ]
    if r.get("summary"):
        rows = []
        for x in r["summary"]:
            fmt = lambda v: "—" if v is None else str(v)
            rows.append([x["group"], str(x["n"]), fmt(x["R_mean"]), fmt(x["D_mean"]),
                         "通过" if x["status"] == "pass" else ("空白" if x["status"] == "blank" else "未过门槛"),
                         "前沿" if x.get("front") else ""])
        sections.append(_sec_table("组间汇总", ["组", "n", "保持率均值%", "D均值%", "光学门槛", "帕累托"], rows))
        if r.get("pareto"):
            sections.append(_sec_text("帕累托前沿", "、".join(r["pareto"])))
    if r.get("series"):
        sections.append(_sec_table("光谱峰位", ["谱线", "峰位 nm", "FWHM nm", "点数"],
                                   [[x["series"], str(x["peak_nm"]), str(x["fwhm_nm"]), str(x["n_points"])]
                                    for x in r["series"]]))
    if r.get("rows"):
        sections.append(_sec_table("膜数据", ["样品", "溶液 PLQY%", "膜 PLQY%", "保持率%"],
                                   [[x["sample"], str(x["solution_PLQY_pct"]),
                                     str(x["film_PLQY_pct"]), str(x["retention_pct"])] for x in r["rows"]]))
    caveats = list(r.get("warnings") or [])
    _passed = sorted([x for x in (r.get("summary") or []) if x.get("status") == "pass" and x.get("R_mean") is not None],
                     key=lambda x: -x["R_mean"])
    if len(_passed) >= 2 and _passed[1].get("p_vs_top") is not None and _passed[1]["p_vs_top"] >= 0.05:
        caveats.append(f"首选与次选（{_passed[1]['group']}）保持率差异不显著（Welch p={_passed[1]['p_vs_top']}，"
                       "组内重复较少）——排序仅供排查顺序，结论需独立批次复验。")
    flagged = [x["group"] for x in (r.get("summary") or []) if x.get("review_flags")]
    if flagged:
        caveats.append(f"组 {', '.join(flagged)} 出现保持率 >100%：先复核原液 PLQY 的吸收与积分球几何，"
                       "复核前不把该组当作超常发挥的候选（与绝对 PLQY 越界是两个问题）。")
    return _sheet(f"科研绘图：{kind}", "plot", slots, sections,
                  sources=[{"type": "plot_artifact", "detail": str(r.get("dir"))}],
                  caveats=caveats)


def _run_literature(slots, svc):
    path = slots["path"]
    reg = svc.agent.registry

    # save=True：写入待审核列表，否则右栏「文献」页看不到、无法确认
    r = reg.call("literature_extract", {"path": path, "save": True})
    if not r.get("ok"):
        raise RuntimeError(f"抽取失败：{r.get('error')}")

    e = r.get("extracted") or {}
    ev = r.get("evidence") or []
    scope = r.get("scope")
    conf = r.get("confidence")
    n_pages = r.get("n_pages")

    ev_by_field = {}
    for x in ev:
        ev_by_field.setdefault(x["field"], x)

    # 抽到的字段
    got_items = []
    for k, (label, unit) in _FIELD_LABEL.items():
        v = e.get(k)
        if v in (None, [], ""):
            continue
        if k == "ligands":
            val = "、".join(v) if isinstance(v, list) else str(v)
        elif k == "phase":
            val = _PHASE_LABEL.get(str(v), str(v))
        elif k == "growth_time_s":
            val = f"{float(v):g} s"
        else:
            val = f"{float(v):g} {unit}".strip() if isinstance(v, (int, float)) else f"{v} {unit}".strip()
        got_items.append([label, val])

    # 没抽到的字段（诚实列出）
    missing = [label for k, (label, _u) in _FIELD_LABEL.items() if e.get(k) in (None, [], "")]

    sections = [
        _sec_kv("文献", [
            ["文件", str(path).split(chr(92))[-1]],
            ["页数", str(n_pages)],
            ["证据覆盖率", f"{conf}"],
        ]),
    ]

    if got_items:
        sections.append(_sec_kv("抽到的条件", got_items))
    else:
        sections.append(_sec_text("抽到的条件", "没有抽到任何可用字段。"))

    # 证据定位表：每个字段对应哪一页、原句是什么
    if ev:
        rows = []
        for x in ev:
            label = _FIELD_LABEL.get(_FIELD_KEY_BY_EV.get(x["field"], ""), (x["field"], ""))[0]
            snip = (x.get("text") or "").replace("\n", " ")
            if len(snip) > 110:
                snip = snip[:110] + "…"
            rows.append([label, f"第 {x['page']} 页", snip])
        sections.append(_sec_table("原文定位（逐条核对）", ["字段", "位置", "原句"], rows,
                                   note="非空字段均有出处；无出处者已置空。"))

    if missing:
        sections.append(_sec_list(f"没抽到的字段（{len(missing)} 项）", missing))

    # 风险
    risks = []
    if scope != "synth":
        risks.append("未识别到合成方法段（综述/表征/应用类文献），温度与时间留空。")
    if e.get("ligands"):
        risks.append("配体取自提到 CdSe 的句子（已排除历史叙述），"
                     "仍可能混入他人体系的讨论句，须对照原文定位确认。")
    if conf is not None and float(conf) < 0.4:
        risks.append(f"证据覆盖率 {conf}，多数字段缺失。")
    risks.append("仅识别固定句式；表格配方、图注、补充材料会漏。")
    sections.append(_sec_list("风险", risks, tone="warn"))

    sections.append(_sec_list("核对步骤", [
        "1. 按原文定位逐条翻页核对。",
        "2. 无误后在右栏「文献」页点「确认」。",
        "3. 综述类文献宜用其引文追原始研究论文。",
    ]))

    return _sheet(f"文献抽取：{str(path).split(chr(92))[-1][:40]}", "literature", slots, sections,
                  sources=[{"type": "literature_extraction", "detail": "pypdf + 规则抽取（带原文定位）"}])


_FIELD_KEY_BY_EV = {
    "temperature": "temperature_c", "growth_time": "growth_time_s",
    "ligands": "ligands", "oa_cd_ratio": "oa_cd_ratio",
    "uv_peak": "uv_peak_nm", "pl_peak": "pl_peak_nm",
    "fwhm": "fwhm_nm", "qy": "plqy_percent", "phase": "phase",
}


# ---------------- 流水线：建模 + 下一批实验 ----------------

def _run_paper_check(slots, svc):
    """发论文前自检：只汇总本地真实状态（样品库/文献库/图库/全文库），不做投稿可行性判断。"""
    from . import catalog as _cat
    from . import litlib as _lit
    from . import paper_kb as _pk
    from . import plots as _plots
    topic = (slots.get("topic") or "").strip()
    four = _cat.four_numbers()
    cov = {}
    try:
        cov = _lit.coverage_report() or {}
    except Exception:  # noqa: BLE001
        cov = {}
    pk = {}
    try:
        pk = _pk.stats_count() or {}
    except Exception:  # noqa: BLE001
        pk = {}
    n_plots = 0
    try:
        n_plots = _plots.list_plot_artifacts(limit=1).get("n") or 0
    except Exception:  # noqa: BLE001
        n_plots = 0
    films = []
    try:
        fd = _cat.films() or {}
        films = fd.get("films") or fd.get("rows") or []
    except Exception:  # noqa: BLE001
        films = []
    reps: dict[str, int] = {}
    for f in films:
        g = str(f.get("group") or f.get("group_name") or "")
        if g:
            reps[g] = reps.get(g, 0) + 1
    min_rep = min(reps.values()) if reps else 0

    sections = [
        _sec_kv("四个数字（样品库现状）", [
            ["独立论文", str(four.get("n_papers") or 0)],
            ["独立批次", str(four.get("n_batches") or 0)],
            ["同批成膜配对", str(four.get("n_film_pairs") or 0)],
            ["光学+尺寸薄膜", str(four.get("n_films_with_optics_and_dimension") or 0)],
        ]),
    ]
    missing = four.get("missing") or {}
    miss_txt = "；".join(f"{k}:{v}" for k, v in missing.items() if v)
    if miss_txt:
        sections.append(_sec_text("尚缺的数据", miss_txt + "。缺失就如实列为待补，不按零分或达标处理（手册 §04）。"))
    sections.append(_sec_kv("文献与产物规模", [
        ["题录（catalog.papers）", str(cov.get("n") or four.get("n_papers") or 0)],
        ["其中有 DOI", str(cov.get("n_with_doi") or 0)],
        ["本地论文全文（paper_kb）", f"{pk.get('n_papers') or 0} 篇 / {pk.get('n_chunks') or 0} 切片"],
        ["已生成科研图", f"{n_plots} 张（data/plots，可复算）"],
    ]))

    # 相关工作撞车线索：走真实 kb_search（合并检索），只给线索不下新颖性结论
    query = topic or "CdSe quantum dot film ligand PLQY retention"
    try:
        hits = svc._kb_search(query, limit=6).get("results", [])
    except Exception:  # noqa: BLE001
        hits = []
    if hits:
        sections.append(_sec_list("相关工作线索（须回原文核对）", [
            f"{h.get('title') or '（无题名）'}" + (f"（{h.get('source_type')}，DOI {h.get('doi')}）" if h.get("doi") else f"（{h.get('source_type')}）")
            for h in hits[:5]]))
    else:
        sections.append(_sec_text("相关工作线索", "知识库暂无命中——这不等于没有相关工作（本地库覆盖范围有限），投稿前仍需按体系/配体/基体在正式数据库复核新颖性。"))

    pairs = four.get("n_film_pairs") or 0
    checklist = [
        f"1) 同批成膜配对：{'已满足（%d 组）' % pairs if pairs else '未满足（当前 0 组）'}——建议至少按 24 片设计（6 组×3 重复）补齐同批配对，溶液与膜分开报。",
        f"2) 组内重复：当前最小重复 {min_rep}（目标 ≥3 次独立制膜；同片多次采集不算重复）。"
        if reps else "2) 组内重复：尚无薄膜数据，无法评估（目标每组 ≥3 次独立制膜）。",
        "3) 表征完整性（本系统无法自动核实，需人工确认）：TEM 粒径须带比例尺、XRD 晶相、PL 寿命/FTIR/XPS 视机理主张而定；无标尺图不能报 nm。",
        "4) 统计：保持率先逐片求比再平均；组间差异看 Welch p（筛选图已标注），n=3 时不显著属常态，不要夸大名次差。",
        f"5) 图表可复算：{'已有 %d 张图存 data/plots（PNG/SVG/CSV/图注齐套）' % n_plots if n_plots else '尚无图——先用真实数据跑一张筛选图（图需含误差定义与样本量）'}。",
        "6) 机理讨论：成膜红移/掉效率须并列竞争解释与对照实验（厚度梯度、浓度梯度、空白膜），单一归因易被审稿人推翻。",
    ]
    sections.append(_sec_list("论文前自检清单", checklist))

    if pairs:
        concl = (f"结论三句话（草稿，须按实测改写）：① 当前有 {pairs} 组同批成膜配对数据，可支撑'同批成膜前后'口径的讨论；"
                 "② 最大风险是表征与统计完整性（见清单 3–4 项），不是候选本身；"
                 "③ 下一条最有区分度的证据是换第二批独立量子点复验首选候选。")
    else:
        concl = ("结论三句话（草稿）：① 当前尚无同批成膜配对数据，论文的成膜结论还不能立论；"
                 "② 最大风险是把溶液指标当成膜指标、或拿不同批次拼接保持率；"
                 "③ 下一条证据：先导入/补做同批配对样品（24 片设计），再谈候选排序。")
    sections.append(_sec_text("结论三句话（草稿）", concl))
    sections.append(_sec_list("风险", [
        "本自检只核对本地库状态：题录≠已精读，全文切片命中≠结论成立，正式引用须回原文页码核对。",
        "投稿可行性、期刊定位与创新性判断必须由专家结合全文与正式数据库完成，本工具不给出「能/不能发」的结论。",
    ], tone="warn"))
    return _sheet("发论文前自检", "paper_check", slots, sections,
                  sources=[{"type": "catalog_stats", "detail": "四个数字（catalog）"},
                           {"type": "local_library_stats", "detail": "题录覆盖（litlib）"},
                           {"type": "literature_evidence", "detail": "知识库检索线索"}],
                  caveats=["自检结果基于本地数据状态，不构成投稿可行性判断。"])


def _run_model_next(slots, svc):
    path = slots["path"]
    target = slots["target"]
    batch = int(slots.get("batch_size") or 5)
    reg = svc.agent.registry

    desc = reg.call("data_describe", {"path": path})
    if not desc.get("ok"):
        raise RuntimeError(f"读数据失败：{desc.get('error')}")

    tr = reg.call("model_train", {"path": path, "target": target, "model_type": "rf"})
    if not tr.get("ok"):
        raise RuntimeError(f"训练失败：{tr.get('error')}")
    mid = tr.get("model_id")

    cv = tr.get("metrics", {}).get("cv") or {}
    ho = tr.get("metrics", {}).get("holdout") or {}

    sections = [
        _sec_kv("数据", [
            ["文件", str(path).split(chr(92))[-1]],
            ["样本数", str(tr.get("n_rows_used"))],
            ["特征数", str(tr.get("n_features"))],
            ["目标列", target],
        ]),
        _sec_kv("模型表现", [
            ["交叉验证 R²", str(cv.get("r2"))],
            ["交叉验证 MAE", str(cv.get("mae"))],
            ["留出集 R²", str(ho.get("r2"))],
            ["留出集 MAE", str(ho.get("mae"))],
        ]),
    ]

    imp = tr.get("feature_importance") or []
    if imp:
        sections.append(_sec_table("特征重要性", ["特征", "重要性"],
                                   [[x["feature"], f"{x['importance']:.3f}"] for x in imp]))

    sug = reg.call("model_suggest", {"model_id": mid, "batch_size": batch, "strategy": "ei"})
    cands = (sug.get("candidates") if sug.get("ok") else None) or []
    if cands:
        feat_names = [x["feature"] for x in imp]
        rows = []
        for i, c in enumerate(cands, 1):
            inp = c.get("inputs") or {}
            iv = c.get("interval_approx_95") or [None, None]
            rows.append([str(i)]
                        + [f"{inp.get(k, 0):g}" for k in feat_names]
                        + [f"{c.get('predicted_mean', 0):.1f}",
                           f"{iv[0]:.0f}–{iv[1]:.0f}" if iv[0] is not None else "—",
                           f"{c.get('acquisition', 0):.2f}"])
        cols = ["#"] + feat_names + ["预测峰位 (nm)", "95% 区间", "采集分 (EI)"]
        sections.append(_sec_table(
            "下一批建议实验（主动学习）", cols, rows,
            note="采集分为 EI（期望改进），反映信息量而非预测值高低。"))
        sections.append(_sec_text(
            "执行方式",
            "取前 2–3 个点，实测结果入库后重新训练，再生成下一批。"))
    else:
        sections.append(_sec_text("下一批建议", f"未能生成建议：{sug.get('error') or '无候选'}"))

    # 风险
    risks = []
    n = tr.get("n_rows_used") or 0
    if n < 40:
        risks.append(f"样本仅 {n} 条，指标不稳定，只能作探索。")
    if cv.get("r2") is not None and ho.get("r2") is not None:
        gap = abs(float(cv["r2"]) - float(ho["r2"]))
        if gap > 0.15:
            risks.append(f"CV R²({cv['r2']}) 与 holdout R²({ho['r2']}) 相差 {gap:.2f}，泛化差，不可外推。")
    if any(x["feature"].lower().startswith("t_s") and x["importance"] < 0.01 for x in imp):
        risks.append("t_s 重要性≈0：重复测量数据聚合为单帧后动力学信息丢失。")
    if risks:
        sections.append(_sec_list("风险", risks, tone="warn"))

    return _sheet(f"{target} 建模与下一批实验", "model_next", slots, sections,
                  sources=[{"type": "model_prediction", "detail": f"model_id={mid}"}])
