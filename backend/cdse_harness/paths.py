# -*- coding: utf-8 -*-
"""路径白名单单一来源：HTTP 层（server._safe_path）与 LLM 工具层（service._abs_path）共用。

以前两处各维护一份根目录列表，改一处漏一处会出现「右栏能选、对话里读不了」。
规则不变：相对路径按仓库根解析，解析后必须落在 ALLOWED_ROOTS 或 ~/Downloads 内
（resolve 后判定，防 `../` 穿越与符号链接逃逸）。
"""
from __future__ import annotations

import pathlib

REPO = pathlib.Path(__file__).resolve().parents[2]

ALLOWED_ROOTS = [
    REPO.parent / "CdSe_QD_KG_Project",
    REPO.parent / "CdSe文献2016-2026",
    REPO.parent / "_lab_v2",
    REPO.parent / "文献",
    REPO / "data",
    REPO / "examples",
]


def safe_resolve(raw, roots=None) -> str:
    """把用户/模型给的路径解析为绝对路径并校验白名单；越界抛 ValueError。"""
    if raw is None or str(raw) == "":
        raise ValueError("missing path")
    p = pathlib.Path(str(raw)).expanduser()
    if not p.is_absolute():
        p = REPO / p
    p = p.resolve()
    for root in (roots or ALLOWED_ROOTS) + [pathlib.Path.home() / "Downloads"]:
        try:
            p.relative_to(root.resolve())
            return str(p)
        except ValueError:
            continue
    raise ValueError(f"path outside allowed roots: {raw}")
