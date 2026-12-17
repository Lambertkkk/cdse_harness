# -*- coding: utf-8 -*-
"""机理证据图（手册 v2 §9）。

规则：
- 观察框只放**经核实**的峰移 / 量子产率等；
- 假设层用虚线，每条假设带 claim_id、证据号、可替代解释、能推翻它的对照实验；
- 证据不足时不画确定因果箭头，只画虚线假设；
- 输出可编辑 SVG（文字为 <text>），同时导出关系表 CSV。

输入：
  observation: {metric, value, unit, source, evidence_id, verified}
  hypotheses: [{claim_id, text, evidence_ids, alternatives, counter_experiment, support}]
"""
from __future__ import annotations

import html
import json
import pathlib
import time
import uuid

REPO = pathlib.Path(__file__).resolve().parents[2]
OUT_DIR = REPO / "data" / "mechanism"

_PAL = {"ink": "#152e49", "blue": "#2863b7", "grey": "#91a3b3",
        "amber": "#b45309", "green": "#087866", "red": "#bb4d31"}


def build_mechanism(observation, hypotheses=None, title="成膜后红移并伴随 PLQY 下降",
                    out_dir=None):
    hypotheses = list(hypotheses or [])
    if not observation.get("verified"):
        raise ValueError("观察未经核实（verified=false），不生成机理图：请先核实原始证据")
    if not observation.get("evidence_id"):
        raise ValueError("观察缺 evidence_id，不能画确定框")
    if not hypotheses:
        hypotheses = [{
            "claim_id": "H1", "text": "再吸收增强（待验证）",
            "evidence_ids": [], "alternatives": ["团聚/能量迁移", "表面钝化受损"],
            "counter_experiment": "改变膜厚与测量几何，比较峰移幅度",
            "support": "hypothesis",
        }]
    for h in hypotheses:
        if not h.get("claim_id"):
            raise ValueError("每条假设必须有 claim_id")
        h.setdefault("evidence_ids", [])
        h.setdefault("alternatives", [])
        h.setdefault("counter_experiment", "未登记能推翻该假设的对照实验")
        # support 只能是 hypothesis / evidence_supported / computed
        if h.get("support") not in ("hypothesis", "evidence_supported", "computed"):
            h["support"] = "hypothesis"

    d = pathlib.Path(out_dir) if out_dir else (OUT_DIR / f"m-{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}")
    d.mkdir(parents=True, exist_ok=True)
    svg = d / "mechanism.svg"
    csvp = d / "claims.csv"

    W, H = 1000, 210 + 96 * len(hypotheses)
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
             '<rect width="100%" height="100%" fill="white"/>',
             f'<text x="40" y="46" font-family="Microsoft YaHei,SimHei,sans-serif" font-size="20" fill="{_PAL["ink"]}">{html.escape(title)}</text>']
    # 观察框（实线，已核实）
    ob = (f"{observation.get('metric','峰移')} {observation.get('value','')} "
          f"{observation.get('unit','')}").strip()
    parts += [
        f'<rect x="40" y="70" width="920" height="58" rx="10" fill="#f8fafc" stroke="{_PAL["ink"]}" stroke-width="1.5"/>',
        f'<text x="60" y="95" font-family="Microsoft YaHei,SimHei,sans-serif" font-size="13" fill="{_PAL["grey"]}">观察（已核实）</text>',
        f'<text x="60" y="117" font-family="Microsoft YaHei,SimHei,sans-serif" font-size="15" fill="{_PAL["ink"]}">{html.escape(ob)}  ·  证据 {html.escape(str(observation["evidence_id"]))}</text>',
    ]
    # 假设层（虚线）
    for i, h in enumerate(hypotheses):
        y = 160 + i * 96
        color = _PAL["green"] if h["support"] == "evidence_supported" else (
            _PAL["blue"] if h["support"] == "computed" else _PAL["amber"])
        dash = "" if h["support"] == "evidence_supported" else ' stroke-dasharray="5,4"'
        parts += [
            f'<path d="M500 128 L500 {y+8}" stroke="{_PAL["grey"]}" stroke-width="1.2"{dash} fill="none"/>',
            f'<rect x="40" y="{y}" width="920" height="82" rx="9" fill="white" stroke="{color}" stroke-width="1.2"{dash}/>',
            f'<text x="58" y="{y+24}" font-family="Microsoft YaHei,SimHei,sans-serif" font-size="14" fill="{color}">{html.escape(h["claim_id"])}  {html.escape(h["text"])}</text>',
            f'<text x="58" y="{y+45}" font-family="Microsoft YaHei,SimHei,sans-serif" font-size="11.5" fill="{_PAL["grey"]}">证据号：{html.escape(", ".join(h["evidence_ids"]) or "无（仅假设）")} ｜ 可替代解释：{html.escape("; ".join(h["alternatives"]) or "未登记")}</text>',
            f'<text x="58" y="{y+66}" font-family="Microsoft YaHei,SimHei,sans-serif" font-size="11.5" fill="{_PAL["ink"]}">能推翻它的对照：{html.escape(h["counter_experiment"])}</text>',
        ]
    parts.append('</svg>')
    svg.write_text("\n".join(parts), encoding="utf-8")

    import csv
    with open(csvp, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["claim_id", "type", "text", "evidence_ids", "alternatives",
                    "counter_experiment", "support", "locator"])
        w.writerow(["OBS", "observation", ob, observation["evidence_id"], "", "", "verified", str(svg)])
        for h in hypotheses:
            w.writerow([h["claim_id"], "hypothesis", h["text"], ";".join(h["evidence_ids"]),
                        ";".join(h["alternatives"]), h["counter_experiment"], h["support"], str(svg)])

    meta = {"ok": True, "source_type": "mechanism_evidence", "files": {"svg": str(svg), "csv": str(csvp)},
            "n_claims": 1 + len(hypotheses),
            "warnings": ["虚线为待验证假设，不是确定因果；实线只用于经核实观察",
                         "每张图须附证据号、可替代解释与能推翻首选解释的对照实验"],
            "claims": [{"claim_id": "OBS", **observation}] + hypotheses}
    (d / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return meta
