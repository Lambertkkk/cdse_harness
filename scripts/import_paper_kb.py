# -*- coding: utf-8 -*-
"""命令行导入本地论文全文库（947 篇级批量导入；可重复运行，已入库的自动跳过）。

用法：
  python scripts/import_paper_kb.py                # 全量（默认 D:\\CdSe\\CdSe文献2016-2026\\文献PDF_2016-2026_OA）
  python scripts/import_paper_kb.py --limit 20     # 先试 20 篇看耗时与质量
  python scripts/import_paper_kb.py --root <目录>    # 指定其他 PDF 目录
"""
from __future__ import annotations

import argparse
import pathlib
import sys
import time

REPO = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

from cdse_harness import paper_kb  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description="导入本地论文全文到 FTS5 知识库")
    ap.add_argument("--root", default=None, help="PDF 根目录（默认 OA 批量下载目录）")
    ap.add_argument("--limit", type=int, default=None, help="本次最多扫描的 PDF 数（试跑用）")
    args = ap.parse_args()

    t0 = time.time()
    last_report = [0]

    def progress(stats, current):
        if stats["scanned"] - last_report[0] >= 25 or stats["scanned"] <= 3:
            last_report[0] = stats["scanned"]
            print(f"[{stats['scanned']}] imported={stats['imported']} skipped={stats['skipped_existing']} "
                  f"no_text={stats['skipped_no_text']} errors={stats['errors']} chunks={stats['chunks']} "
                  f"· {current[:70]}", flush=True)

    result = paper_kb.import_papers(root=args.root, limit=args.limit, on_progress=progress)
    print("DONE", result, f"elapsed={time.time() - t0:.1f}s")
    print("stats:", paper_kb.stats_count())


if __name__ == "__main__":
    main()
