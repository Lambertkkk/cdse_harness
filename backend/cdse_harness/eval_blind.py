# -*- coding: utf-8 -*-
"""盲标评测门：Precision / Recall / F1 / Cohen's kappa。

输入：双人盲标填充后的 CSV(列含 arbitrated_consensus 金标准列与
reviewer1 筛选列)。标签未填时明确返回 need_more_labels，不猜。
门槛(config)：Recall>=0.90, Precision>=0.85。
"""
import csv
import collections

GATES = {"recall_min": 0.90, "precision_min": 0.85}


def _norm(v):
    v = (v or "").strip().lower()
    if v in ("yes", "y", "include", "1", "纳入"):
        return "yes"
    if v in ("no", "n", "exclude", "0", "排除"):
        return "no"
    return ""


def cohens_kappa(pairs):
    n = len(pairs)
    if n == 0:
        return None
    agree = sum(1 for a, b in pairs if a == b) / n
    ca = collections.Counter(a for a, _ in pairs)
    cb = collections.Counter(b for _, b in pairs)
    pe = sum((ca[k] / n) * (cb[k] / n) for k in set(ca) | set(cb))
    if pe >= 1.0:
        return 1.0 if agree == 1.0 else 0.0
    return round((agree - pe) / (1 - pe), 4)


def evaluate_blind_csv(csv_path, gold_col="arbitrated_consensus", pred_col="reviewer1_include_yes_no"):
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    pairs, tp = [], 0
    fp = fn = tn = 0
    for r in rows:
        g, p = _norm(r.get(gold_col)), _norm(r.get(pred_col))
        if not g or not p:
            continue
        pairs.append((g, p))
        if g == "yes" and p == "yes":
            tp += 1
        elif g == "no" and p == "yes":
            fp += 1
        elif g == "yes" and p == "no":
            fn += 1
        else:
            tn += 1
    if not pairs:
        return {"status": "need_more_labels", "n_rows": len(rows),
                "message": f"未找到已填的 {gold_col} 与 {pred_col} 配对标签; 双人盲标仲裁完成后重跑",
                "gates": GATES}
    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0.0
    kappa = cohens_kappa(pairs)
    return {
        "status": "ok", "n_labeled": len(pairs), "tp": tp, "fp": fp, "fn": fn, "tn": tn,
        "precision": round(precision, 4), "recall": round(recall, 4), "f1": round(f1, 4),
        "cohens_kappa": kappa, "gates": GATES,
        "pass_recall_gate": recall >= GATES["recall_min"],
        "pass_precision_gate": precision >= GATES["precision_min"],
        "source_type": "evaluation_metric",
    }
