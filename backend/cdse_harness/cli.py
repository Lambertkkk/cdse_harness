# -*- coding: utf-8 -*-
"""命令行入口。

示例:
  python -m qdagent.cli analyze --ligand OA --matrix COC
  python -m qdagent.cli analyze --ligand DDT --matrix COC --smiles "CCCCCCCCCCCCS"
  python -m qdagent.cli recommend --candidates OA,OLA,TOPO,DDT,ODPA --matrix COC
  python -m qdagent.cli search --query "ligand exchange CdSe"
  python -m qdagent.cli fit-spectrum --csv spectrum.csv
  python -m qdagent.cli eval-blind --csv blind_filled.csv
  python -m qdagent.cli demo
"""
import argparse
import csv
import json
import pathlib
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from qdagent.eval_blind import evaluate_blind_csv  # noqa: E402
from qdagent.harness import QD_LigandAgent  # noqa: E402
from qdagent.ligands import load_external_vocab  # noqa: E402
from qdagent.spectrum import fit_spectrum_csv  # noqa: E402
from qdagent.agent import CdSeResearchAgent  # noqa: E402


def _agent(args):
    if getattr(args, "vocab", None):
        load_external_vocab(args.vocab)
    agent = QD_LigandAgent(evidence_csv=getattr(args, "evidence_csv", None),
                           patents_csv=getattr(args, "patents_csv", None),
                           trace_path=getattr(args, "trace", None))
    return agent


def _print_json(obj):
    print(json.dumps(obj, ensure_ascii=False, indent=2))


def cmd_analyze(args):
    agent = _agent(args)
    rep = agent.analyze_ligand(name=args.ligand, smiles=args.smiles, matrix=args.matrix,
                               top_evidence=args.top_evidence)
    if args.out:
        pathlib.Path(args.out).write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"报告已写入 {args.out}")
    else:
        _print_json(rep)


def cmd_recommend(args):
    agent = _agent(args)
    cands = [c.strip() for c in args.candidates.split(",") if c.strip()]
    if not cands and args.candidates_csv:
        with open(args.candidates_csv, encoding="utf-8-sig", newline="") as f:
            cands = [(r.get("ligand_input") or "").strip() for r in csv.DictReader(f)]
    out = agent.recommend_candidates(cands, matrix=args.matrix)
    if args.out:
        pathlib.Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"推荐结果已写入 {args.out}")
    else:
        _print_json(out)


def cmd_search(args):
    agent = _agent(args)
    _print_json(agent.search_literature(args.query, limit=args.limit))


def cmd_fit_spectrum(args):
    _print_json(fit_spectrum_csv(args.csv))


def cmd_eval_blind(args):
    _print_json(evaluate_blind_csv(args.csv))


def cmd_demo(args):
    repo = pathlib.Path(__file__).resolve().parents[2]
    outdir = repo / "examples" / "output"
    outdir.mkdir(parents=True, exist_ok=True)
    agent = QD_LigandAgent(trace_path=str(outdir / "trace.jsonl"))
    demo_csv = repo / "data" / "candidate_ligands_demo.csv"
    cands = []
    with open(demo_csv, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(f):
            v = (r.get("ligand_input") or "").strip()
            if v:
                cands.append(v)
    rec = agent.recommend_candidates(cands, matrix="COC")
    lines = ["# CdSe 配体-COC 相容性初筛 Demo", "",
             "> 筛选级启发式排序, 不是实测性能排名。数据源: 内置词表 + sample_evidence.csv(12篇演示子集) + 32件专利样本。",
             "", "| 排名 | 候选配体 | canonical | 分数 | 等级 |", "|---|---|---|---|---|"]
    for i, r in enumerate(rec["ranking"], 1):
        lines.append(f"| {i} | {r['candidate']} | {r['canonical']} | {r['score']} | {r['grade']} |")
    lines += ["", "## 逐个理由", ""]
    for r in rec["ranking"]:
        lines.append(f"### {r['candidate']}({r['canonical']}) 分数 {r['score']}")
        for x in r["rationale"]:
            lines.append(f"- {x}")
        if r["top_evidence_dois"]:
            lines.append(f"- 文献证据 DOI: {', '.join(r['top_evidence_dois'][:3])}")
        lines.append("")
    lines.append("## 下一步人工核查要点")
    lines.append("- 对硫醇类候选必查陷阱/淬灭文献证据与配体交换 PLQY 配对数据")
    lines.append("- COC 牌号/Tg 与加工温度窗以厂家数据表为准后再做实验矩阵")
    lines.append("- 本 demo 的证据库仅 12 篇演示子集; 正式分析用 --evidence-csv 指向宽层语料")
    (outdir / "demo_report.md").write_text("\n".join(lines), encoding="utf-8")
    (outdir / "demo_ranking.json").write_text(json.dumps(rec, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Demo 完成: {outdir / 'demo_report.md'}")
    print(f"证据数据源: {agent.evidence_src} (rows={len(agent.evidence_rows)})")


def cmd_ask(args):
    """自然语言问一条：默认离线确定性路由；加 --llm 走 LLM 工具调用。"""
    agent = CdSeResearchAgent(evidence_csv=getattr(args, "evidence_csv", None),
                              patents_csv=getattr(args, "patents_csv", None),
                              trace_path=getattr(args, "trace", None),
                              ref_dir=getattr(args, "ref_dir", None))
    if getattr(args, "llm", False):
        out = agent.run_llm(args.question, max_steps=args.max_steps)
    else:
        out = agent.run_offline(args.question)
    if args.out:
        pathlib.Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=2,
                                                     default=str), encoding="utf-8")
        print(f"结果已写入 {args.out}")
    else:
        print(out["answer"])
        print(f"\n[mode={out['mode']}] 工具调用: {out['board']['tools_called']}")


def cmd_eval_recipe(args):
    agent = CdSeResearchAgent(ref_dir=getattr(args, "ref_dir", None))
    _print_json(agent.evaluate_recipe_model())


def main(argv=None):
    ap = argparse.ArgumentParser(prog="qd-agent", description="CdSe 量子点配体-COC 分析 agent(离线可跑)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def add_common(p):
        p.add_argument("--evidence-csv", default=None, help="文献证据 CSV(默认自动查找)")
        p.add_argument("--patents-csv", default=None, help="专利样本 CSV(默认 data/patents_curated_sample.csv)")
        p.add_argument("--vocab", default=None, help="外部受控词表 CSV(可选)")
        p.add_argument("--trace", default=None, help="trace JSONL 输出路径(可选)")

    p = sub.add_parser("analyze"); p.add_argument("--ligand"); p.add_argument("--smiles")
    p.add_argument("--matrix", default="COC"); p.add_argument("--top-evidence", type=int, default=5)
    p.add_argument("--out"); add_common(p); p.set_defaults(fn=cmd_analyze)

    p = sub.add_parser("recommend"); p.add_argument("--candidates", default="")
    p.add_argument("--candidates-csv"); p.add_argument("--matrix", default="COC")
    p.add_argument("--out"); add_common(p); p.set_defaults(fn=cmd_recommend)

    p = sub.add_parser("search"); p.add_argument("--query", required=True)
    p.add_argument("--limit", type=int, default=5); add_common(p); p.set_defaults(fn=cmd_search)

    p = sub.add_parser("fit-spectrum"); p.add_argument("--csv", required=True); p.set_defaults(fn=cmd_fit_spectrum)

    p = sub.add_parser("eval-blind"); p.add_argument("--csv", required=True); p.set_defaults(fn=cmd_eval_blind)

    p = sub.add_parser("demo"); p.set_defaults(fn=cmd_demo)

    p = sub.add_parser("ask"); p.add_argument("question")
    p.add_argument("--llm", action="store_true", help="使用 LLM 工具调用（需 QD_LLM_API_KEY 等环境变量）")
    p.add_argument("--max-steps", type=int, default=8)
    p.add_argument("--ref-dir", default=None, help="CdSe_ML 参考数据目录")
    p.add_argument("--out")
    add_common(p); p.set_defaults(fn=cmd_ask)

    p = sub.add_parser("eval-recipe"); p.add_argument("--ref-dir", default=None)
    p.set_defaults(fn=cmd_eval_recipe)

    args = ap.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()
