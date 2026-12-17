# -*- coding: utf-8 -*-
"""文献 PDF 抽取（P1）：pypdf 抽文本 → 规则/LLM 抽配方与性能字段 → 每条带原文定位。

不编造：抽不到的字段一律为 null，并标注 confidence；抽取结果默认 pending，
人工确认后才入库（notebook）。
"""
from __future__ import annotations

import json
import pathlib
import re

REPO = pathlib.Path(__file__).resolve().parents[2]
DEFAULT_LIB = REPO / "data" / "literature_extractions.jsonl"


def pdf_text(path, max_chars=120000):
    try:
        from pypdf import PdfReader
    except Exception as exc:
        raise RuntimeError(f"pypdf 未安装: {exc}")
    reader = PdfReader(str(path))
    pages = []
    for i, page in enumerate(reader.pages):
        try:
            t = page.extract_text() or ""
        except Exception:
            t = ""
        pages.append({"page": i + 1, "text": t})
    return pages


def _sentences(text):
    # PDF 抽出的文本经常在句中硬换行，先合并单个换行再按句末标点切分，
    # 否则「钙钛矿」和「FWHM」会落在不同碎片里，语境判断失效。
    t = re.sub(r"-\n(?=[a-z])", "", text)          # 断词连字符
    t = re.sub(r"(?<![.!?。！？])\n(?!\s*\n)", " ", t)   # 句内换行 → 空格
    t = re.sub(r"[ \t]+", " ", t)
    return [s.strip() for s in re.split(r"(?<=[.!?。！？])\s+|\n{2,}", t) if s.strip()]


def _find_page(pages, pattern):
    for p in pages:
        if re.search(pattern, p["text"], re.I):
            return p["page"]
    return None


# 合成动作词：必须是「对某物做了什么」的动作，而不是名词化的 "synthesis"
_SYNTH_ACTIONS = (
    r"synthesi[sz]ed|prepared|injected|injection|heated|heating|"
    r"grown|grew|reacted|dissolved|degassed|purified|centrifuged|"
    r"refluxed|stirred|dispersed|"
    r"注入|加热|生长|反应|溶解|离心|回流|搅拌|合成|制备"
)

# 需要「数值 + 条件」共现才算合成条件：光有动词不够，还得有温度/时间/浓度
_CONDITION_MARK = r"(?:°C|℃|degrees?\s*C|\bs(?:ec|econds)?\b|\bmin\b|\bminutes?\b|\bh\b|\bhours?\b|mM|\bM\b|mL|mmol)"

# 明确排除的语境：稳定性测试、储存、后处理等不是合成温度
_NON_SYNTH = (r"stability|humidity|\bRH\b|aging|storage|shelf|"
              r"bake|thermal\s+treatment|stress|"
              r"稳定|老化|储存|退火|烘干|烘烤|保存")


def _is_synth_sentence(sentence):
    low = sentence.lower()
    if re.search(_NON_SYNTH, low):
        return False
    # 必须同时满足：有合成动作 + 有具体条件数值，才认为是「方法描述」而非泛泛提及
    if not re.search(_SYNTH_ACTIONS, low):
        return False
    return bool(re.search(_CONDITION_MARK, sentence, re.I))


def _synth_sentences(text):
    """只保留「合成语境」的句子，用于温度/时间等条件抽取。"""
    out = []
    for s in _sentences(text):
        if len(s) > 600:
            s = s[:600]
        if _is_synth_sentence(s):
            out.append(s)
    return out


# Unicode 下标/上标数字 → 普通数字（PDF 里 CuInS₂ / CsPbBr₃ 很常见）
_SUBSCRIPT_MAP = str.maketrans("₀₁₂₃₄₅₆₇₈₉", "0123456789")


def _normalize(text):
    """归一化 PDF 文本里的下标数字与常见排版符号。"""
    return text.translate(_SUBSCRIPT_MAP)


# 其它材料体系：这些句子讲的是别人的体系，不能当本文 CdSe 的数据
_OTHER_MATERIALS = (r"perovskite|CsPb|CsPbBr3|CsPbI3|CuInS2|InP\b|ZnSe|ZnS|"
                    r"钙钛矿|碳量子点|carbon\s+dot|graphene")


def _is_own_cdse_sentence(sentence):
    """判断这句是否在讲本文的 CdSe 体系（排除纯对比句/引用图注）。"""
    s = _normalize(sentence)
    low = s.lower()
    if re.search(_OTHER_MATERIALS, s, re.I):
        return False
    # 参考文献/版权/转载说明不是本文数据
    if re.search(r"reprinted\s+with\s+permission|copyright|adapted\s+with|"
                 r"et\s+al\.|参考文献", low):
        return False
    return True


def _own_context_sentences(text):
    """本文 CdSe 体系的句子（用于配体/峰位/FWHM 这类易被对比句污染的字段）。"""
    out = []
    for s in _sentences(text):
        if len(s) > 600:
            s = s[:600]
        if _is_own_cdse_sentence(s):
            out.append(s)
    return out


_CDSE_MARK = r"CdSe|cadmium\s+selenide|硒化镉"


def _cdse_sentences(text):
    """必须同时提到 CdSe 的句子。

    峰位/FWHM/PLQY 这类数值最容易被「讲别人体系但没点名」的句子污染
    （例如整段在讲钙钛矿，只说 halogen/doping，不出现 perovskite 一词）。
    最稳的约束是：句子里必须明确出现 CdSe。
    """
    out = []
    for s in _own_context_sentences(text):
        if re.search(_CDSE_MARK, s, re.I):
            out.append(s)
    return out


# 领域常识/泛泛陈述的标志：这些句子讲的是「这类材料通常怎样」，不是本文实测
_GENERIC_CLAIM = (r"can\s+(?:emit|reach|exhibit|show|be)|typically|generally|"
                  r"is\s+known\s+to|are\s+known\s+to|close\s+to|up\s+to|"
                  r"as\s+high\s+as|among\s+different|in\s+general|"
                  r"通常|一般|可达到|高达|接近|已知")


def _is_generic_claim(sentence):
    """是否是「领域常识」而非本文实测。"""
    return bool(re.search(_GENERIC_CLAIM, sentence, re.I))


# 文献综述式的历史叙述：「谁在何时引入了什么」，不是本文配方
_HISTORICAL = (r"\butilized\b|\bintroduced\b|\bpioneered\b|\breported\b|"
               r"\bfirst\s+(?:demonstrated|reported|synthesized)\b|"
               r"\bin\s+19\d{2}\b|\bin\s+20\d{2}\b|"
               r"\bdeveloped\s+by\b|\bwas\s+established\s+by\b|"
               r"首次|最早|提出|报道|引入")


def _is_historical_narrative(sentence):
    """综述式历史叙述（带引文的「谁做过什么」），不是本文的实验条件。"""
    return bool(re.search(_HISTORICAL, sentence, re.I))


def _cdse_window_sentences(text, window=1):
    """以「提到 CdSe 的句子」为锚，把前后各 window 句也纳入。

    只用严格共现会漏掉常见写法：
        "CdSe quantum dots were synthesized ... . PLQY was 85% with PL at 600 nm."
    第二句没重复 CdSe，但同段讲的是同一批样品。
    所以用「锚句 ± window」的窗口，既保留上下文又不跨段污染。
    """
    sents = _own_context_sentences(text)
    keep = set()
    for i, s in enumerate(sents):
        if re.search(_CDSE_MARK, s, re.I):
            for j in range(max(0, i - window), min(len(sents), i + window + 1)):
                keep.add(j)
    return [sents[i] for i in sorted(keep)]


def _recipe_sentences(text):
    """本文自己的配方句：提到 CdSe，且不是历史叙述/泛泛陈述。

    「配体」这类字段最容易把综述里「某某在 1993 年引入 TOP/TOPO」当成
    本文使用的配体，所以必须排除历史叙述。
    """
    out = []
    for s in _cdse_window_sentences(text, window=1):
        if _is_historical_narrative(s):
            continue
        out.append(s)
    return out


def _snippet_for(text, pattern, width=120):
    m = re.search(pattern, text, re.I)
    if not m:
        return None
    s = max(0, m.start() - width)
    return {"text": text[s:m.end() + width].strip(), "span_start": s, "span_end": min(len(text), m.end() + width)}


def _parse_number(text, pattern):
    m = re.search(pattern, text, re.I)
    if not m:
        return None
    try:
        return float(m.group(1))
    except (ValueError, IndexError):
        return None


def extract_recipe_from_text(pages, source_name=""):
    """规则抽取机器人热注入 CdSe 常见字段（温度、时间、配体、OA/Cd 比、峰位、FWHM、QY）。"""
    full = _normalize("\n".join(p["text"] for p in pages))
    fields = {}

    synth_text = "\n".join(_synth_sentences(full))
    # 温度/时间只在合成语境里取。没有合成语境就**不猜**（宁可 null，不可错值）——
    # 回退到全文会把稳定性测试、烘干条件当成合成温度，这是之前的主要误报来源。
    scope = synth_text
    scope_label = "synth" if synth_text.strip() else "no_synth_section"

    # temperature: 只在合成语境取；去掉裸 "C\b" 这个危险分支
    temp = _parse_number(scope, r"(\d{2,3}(?:\.\d+)?)\s*(?:°C|℃|degrees?\s*C)")
    fields["temperature_c"] = temp
    # time: 与温度同句优先（"at 260 °C for 90 s"）
    time_s = None
    if temp is not None:
        for s in _sentences(scope):
            if re.search(r"(\d{2,3}(?:\.\d+)?)\s*(?:°C|℃)", s):
                m = re.search(r"(?:for|over|in|after)\s*(\d+(?:\.\d+)?)\s*"
                              r"(s|sec|seconds?|min|minutes?|h|hours?)\b", s, re.I)
                if m:
                    v = float(m.group(1))
                    u = m.group(2).lower()
                    time_s = v * 3600 if u.startswith("h") else (v * 60 if u.startswith("min") else v)
                    break
    if time_s is None:
        m = re.search(r"(?:for|over|in|after)\s*(\d+(?:\.\d+)?)\s*"
                      r"(s|sec|seconds?|min|minutes?|h|hours?)\b", scope, re.I)
        if m:
            v = float(m.group(1))
            u = m.group(2).lower()
            time_s = v * 3600 if u.startswith("h") else (v * 60 if u.startswith("min") else v)
    fields["growth_time_s"] = time_s
    # 配体/峰位/FWHM 只在「明确提到 CdSe 的句子」里找。
    # 只用「排除其它材料」不够：整段讲钙钛矿时常常不出现 perovskite 这个词，
    # 必须正向要求 CdSe 共现，否则会抽到别人的数值。
    own_text = "\n".join(_recipe_sentences(full))
    # ligands
    lig_names = []
    for pat, canon in ((r"oleic\s+acid|\bOA\b|油酸", "OA"), (r"oleylamine|\bOAm\b|\bOLA\b|油胺", "OAm"),
                       (r"trioctylphosphine\s+oxide|\bTOPO\b", "TOPO"), (r"\bTOP\b|trioctylphosphine(?!\s+oxide)", "TOP"),
                       (r"dodecanethiol|\bDDT\b|十二硫醇", "DDT"), (r"phosphonic\s+acid|\bODPA\b", "ODPA"),
                       (r"octadecene|\bODE\b", "ODE")):
        if re.search(pat, own_text, re.I):
            lig_names.append(canon)
    fields["ligands"] = lig_names
    # OA/Cd ratio
    m = re.search(r"OA.{0,20}(?:to|/|:).{0,10}Cd.{0,10}(?:ratio|of)?\s*(\d+(?:\.\d+)?)", own_text, re.I) or \
        re.search(r"(\d+(?:\.\d+)?)\s*(?:equiv|eq\.?)\s*(?:of\s+)?(?:oleic|OA)", own_text, re.I)
    fields["oa_cd_ratio"] = float(m.group(1)) if m else None
    # peaks
    fields["uv_peak_nm"] = _parse_number(own_text, r"(?:absorption|UV.?Vis|1S).{0,40}?(?:peak|maximum|at)\D{0,20}(\d{3}(?:\.\d+)?)\s*nm")
    fields["pl_peak_nm"] = _parse_number(own_text, r"(?:PL|photoluminescence|emission).{0,40}?(?:peak|maximum|at)\D{0,20}(\d{3}(?:\.\d+)?)\s*nm")
    fields["fwhm_nm"] = _parse_number(own_text, r"FWHM.{0,20}?(\d{1,3}(?:\.\d+)?)\s*nm")
    # PLQY：允许 "94.6 ± 1%" / "94.6+/-1%" —— 取 ± 前面的主值，不能把误差当值
    qy = _parse_number(
        own_text,
        r"(?:PLQY|quantum\s+yield|QY)[^%\d]{0,40}?(\d{1,3}(?:\.\d+)?)\s*(?:±|\+/-|\+-)?\s*\d*(?:\.\d+)?\s*%")
    # 「PLQY 接近/高达 100%」这类领域常识句不是本文实测值，拒绝
    if qy is not None and qy >= 99:
        for s in _sentences(own_text):
            if re.search(r"(?:PLQY|quantum\s+yield|QY)", s, re.I) and \
               re.search(rf"{qy:g}\s*%", s) and _is_generic_claim(s):
                qy = None
                break
    fields["plqy_percent"] = qy
    # phase：只有明确写了晶相才给值，不再「出现 quantum dot 就判 PQD」
    phase = None
    if re.search(r"\bnanoplatelet|NPL\b", own_text, re.I):
        phase = "NPL"
    elif re.search(r"zinc\s*blende|闪锌矿", own_text, re.I):
        phase = "zinc_blende"
    elif re.search(r"wurtzite|纤锌矿", own_text, re.I):
        phase = "wurtzite"
    fields["phase"] = phase

    # evidence：每个非 null 字段都要有定位，没有定位的字段置 null（宁可空，不可无据）
    patterns = {
        "temperature": r"\d{2,3}(?:\.\d+)?\s*(?:°C|℃|degrees?\s*C)",
        "growth_time": r"(?:for|over|in|after)\s*\d+(?:\.\d+)?\s*(?:s|sec|seconds?|min|minutes?|h|hours?)\b",
        "ligands": r"oleic\s+acid|\bOA\b|油酸|oleylamine|\bOAm\b|\bOLA\b|油胺|"
                   r"trioctylphosphine\s+oxide|\bTOPO\b|\bTOP\b|dodecanethiol|\bDDT\b|十二硫醇|"
                   r"phosphonic\s+acid|\bODPA\b|octadecene|\bODE\b",
        "oa_cd_ratio": r"OA.{0,20}(?:to|/|:).{0,10}Cd.{0,10}\d|"
                       r"\d+(?:\.\d+)?\s*(?:equiv|eq\.?)\s*(?:of\s+)?(?:oleic|OA)",
        "uv_peak": r"(?:absorption|UV.?Vis|1S).{0,40}?\d{3}(?:\.\d+)?\s*nm",
        "pl_peak": r"(?:PL|photoluminescence|emission).{0,40}?\d{3}(?:\.\d+)?\s*nm",
        "fwhm": r"FWHM.{0,20}?\d{1,3}(?:\.\d+)?\s*nm",
        "qy": r"(?:PLQY|quantum\s+yield|QY).{0,40}?\d{1,3}(?:\.\d+)?\s*%",
        "phase": r"nanoplatelet|NPL\b|zinc\s*blende|闪锌矿|wurtzite|纤锌矿",
    }
    field_key = {"temperature": "temperature_c", "growth_time": "growth_time_s",
                 "ligands": "ligands", "oa_cd_ratio": "oa_cd_ratio",
                 "uv_peak": "uv_peak_nm", "pl_peak": "pl_peak_nm",
                 "fwhm": "fwhm_nm", "qy": "plqy_percent", "phase": "phase"}
    evidence = []
    located = set()
    # 温度/时间看合成语境；其余字段看本文 CdSe 语境，避免证据取自对比句
    synth_fields = {"temperature", "growth_time"}
    for key, pat in patterns.items():
        for p in pages:
            if key in synth_fields:
                text_scope = "\n".join(_synth_sentences(_normalize(p["text"])))
            else:
                text_scope = "\n".join(_recipe_sentences(_normalize(p["text"])))
            if not text_scope.strip():
                continue
            snip = _snippet_for(text_scope, pat)
            if snip:
                evidence.append({"field": key, "page": p["page"], **snip})
                located.add(field_key[key])
                break
    # 无证据的字段一律置 null（文献抽取的底线：可核对）
    for k in list(fields):
        if fields[k] not in (None, [], "") and k not in located:
            fields[k] = None

    # 反向清理：已被置空的字段，其证据也要撤掉，否则 UI 会把
    # 「稳定性测试那句」显示成「反应温度的原文定位」，误导用户。
    evidence = [x for x in evidence if fields.get(field_key[x["field"]]) not in (None, [], "")]

    # confidence：基于「有证据的字段占比」，不是「填了几个字段」
    filled_with_evidence = sum(1 for k, v in fields.items() if v not in (None, [], ""))
    confidence = filled_with_evidence / max(1, len(fields))
    return {
        "source": source_name,
        "extracted": fields,
        "evidence": evidence,
        "confidence": round(confidence, 2),
        "scope": scope_label,
        "status": "pending_review",
        "source_type": "literature_extraction",
        "warning": ("规则抽取结果需人工核对原文页码/句子；未抽到或无原文定位的字段为 null，不补全。"
                    + ("" if scope_label == "synth" else
                       " 未识别到明确的合成方法段落（可能是综述/表征类文献），因此温度与时间一律留空，"
                       "不从全文猜测——需要的话请翻到原文的实验部分人工确认。")),
    }


def extract_pdf(path):
    pages = pdf_text(path)
    name = pathlib.Path(path).name
    res = extract_recipe_from_text(pages, source_name=str(path))
    res["file"] = name
    res["n_pages"] = len(pages)
    # 文件指纹：用于去重与后续核对
    try:
        import hashlib
        res["sha256"] = hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()
    except OSError:
        res["sha256"] = None
    # 文本层为空 → 多半是扫描版，明确告知而不是静默返回空字段
    total_chars = sum(len(p["text"]) for p in pages)
    res["text_chars"] = total_chars
    if total_chars < 200 * max(1, len(pages)) * 0.1:
        res["warning"] = (res.get("warning", "") +
                          " 文本层几乎为空，可能是扫描版 PDF（需 OCR），"
                          "此时所有字段为空属正常，不代表论文没有这些数据。").strip()
    return res


def save_extraction(result, lib_path=None):
    p = pathlib.Path(lib_path) if lib_path else DEFAULT_LIB
    p.parent.mkdir(parents=True, exist_ok=True)
    # 去重：同一文件（按 sha256，退化为路径）只保留最新一条，
    # 否则反复抽取会在待审核列表里堆出一串重复项。
    key = result.get("sha256") or result.get("source") or result.get("file")
    if key and p.exists():
        kept = []
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                old = json.loads(line)
            except json.JSONDecodeError:
                continue
            old_key = old.get("sha256") or old.get("source") or old.get("file")
            if old_key == key:
                continue          # 丢掉同文件的旧记录
            kept.append(old)
        kept.append(result)
        p.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in kept) + "\n",
                     encoding="utf-8")
        return {"ok": True, "saved_to": str(p), "replaced": True,
                "status": result.get("status", "pending_review")}
    with open(p, "a", encoding="utf-8") as f:
        f.write(json.dumps(result, ensure_ascii=False) + "\n")
    return {"ok": True, "saved_to": str(p), "status": result.get("status", "pending_review")}


def list_extractions(lib_path=None):
    p = pathlib.Path(lib_path) if lib_path else DEFAULT_LIB
    if not p.exists():
        return {"items": [], "n": 0, "source_type": "literature_extraction"}
    items = []
    for line in p.read_text(encoding="utf-8").splitlines():
        if line.strip():
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue
            # 补齐状态：老记录/手工写入的行可能没有 status，
            # 缺省视为待审核，否则前端状态列会空白、确认逻辑也不认。
            item.setdefault("status", "pending_review")
            items.append(item)
    return {"items": items, "n": len(items), "source_type": "literature_extraction"}


def approve_extraction(index=None, lib_path=None, sha256=None, file=None):
    """确认一条抽取结果。

    优先用 sha256/file 定位（稳定，不受列表顺序变化影响）；
    只给 index 时按位置定位（兼容旧调用，但去重/重排后会指错，故仅作后备）。
    """
    p = pathlib.Path(lib_path) if lib_path else DEFAULT_LIB
    if not p.exists():
        return {"ok": False, "error": "no extractions"}
    lines = [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines() if x.strip()]
    target = None
    if sha256 or file:
        for i, x in enumerate(lines):
            if sha256 and x.get("sha256") == sha256:
                target = i
                break
            if file and x.get("file") == file:
                target = i
                break
        if target is None:
            return {"ok": False, "error": "未找到对应记录（sha256/file 不匹配）"}
    else:
        if index is None or not (0 <= int(index) < len(lines)):
            return {"ok": False, "error": "index out of range"}
        target = int(index)
    lines[target]["status"] = "approved"
    p.write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in lines) + "\n", encoding="utf-8")
    return {"ok": True, "index": target, "status": "approved",
            "file": lines[target].get("file")}
