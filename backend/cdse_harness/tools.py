# -*- coding: utf-8 -*-
"""工具注册表与 JSON Schema 定义。

所有工具都是确定性 Python 函数：输入 dict、返回可 JSON 序列化的 dict。
返回体统一带 `source_type`（证据来源类型）与可选 `warnings`，
供 harness 的 claim validator 与 LLM 调用方共同消费。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable


@dataclass
class Tool:
    name: str
    description: str
    fn: Callable[..., Any]
    input_schema: dict = field(default_factory=dict)
    source_types: tuple = ("computed",)

    def to_llm_tool(self) -> dict:
        """OpenAI 兼容 function-calling 描述。"""
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.input_schema or {"type": "object", "properties": {}},
            },
        }


class ToolRegistry:
    def __init__(self):
        self._tools: dict[str, Tool] = {}

    def register(self, name: str, description: str, fn: Callable[..., Any],
                 input_schema: dict | None = None, source_types: tuple = ("computed",)) -> None:
        if name in self._tools:
            raise ValueError(f"工具已注册: {name}")
        self._tools[name] = Tool(name=name, description=description, fn=fn,
                                 input_schema=input_schema or {"type": "object", "properties": {}},
                                 source_types=source_types)

    def get(self, name: str) -> Tool:
        if name not in self._tools:
            raise KeyError(f"未知工具: {name}; 可用: {', '.join(self._tools)}")
        return self._tools[name]

    def names(self) -> list[str]:
        return list(self._tools)

    def spec(self) -> list[dict]:
        return [t.to_llm_tool() for t in self._tools.values()]

    def call(self, name: str, arguments: dict | None = None) -> dict:
        if name not in self._tools:
            return {"ok": False, "error": f"未知工具: {name}; 可用: {', '.join(self._tools)}",
                    "source_type": "tool_error"}
        tool = self.get(name)
        args = arguments or {}
        if not isinstance(args, dict):
            return {"ok": False, "error": "arguments 必须是 dict", "source_type": "tool_error"}
        try:
            result = tool.fn(**args)
        except Exception as exc:  # 工具错误作为可观测结果返回给 agent，而不是崩溃
            return {"ok": False, "error": f"{type(exc).__name__}: {exc}",
                    "source_type": "tool_error"}
        if isinstance(result, dict):
            result.setdefault("ok", True)
            return result
        return {"ok": True, "result": result}
