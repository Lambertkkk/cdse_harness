import { describe, expect, it } from "vitest";
import { deliverableToMarkdown } from "./exportMd";
import type { Deliverable } from "./types";

const D: Deliverable = {
  kind: "experiment_sheet", title: "测试实验单", task: "target_peak", slots: {},
  sections: [
    { type: "kv", title: "首选方案", items: [["Cd 浓度", "6.26 mM"], ["预测峰位", "530.0 nm"]] },
    { type: "table", title: "候选", columns: ["Cd", "峰位"], rows: [["5.0", "530.0"], ["6.0", "531.0"]], note: "来自模型" },
    { type: "list", title: "风险", items: ["1. 温度敏感", "外推风险"], tone: "warn" },
    { type: "image", title: "生成的图", png: "data/plots/x/screen24.png", caption: "图注" },
  ],
  sources: [{ type: "model_prediction", detail: "rf" }],
  caveats: ["预测值不是实测"],
};

describe("deliverableToMarkdown", () => {
  it("renders all section kinds as markdown", () => {
    const md = deliverableToMarkdown(D, "目标峰位反推配方");
    expect(md).toContain("# 测试实验单");
    expect(md).toContain("| Cd 浓度 | 6.26 mM |");
    expect(md).toContain("| Cd | 峰位 |");
    expect(md).toContain("| 5.0 | 530.0 |");
    expect(md).toContain("- 温度敏感");
    expect(md).toContain("data/plots/x/screen24.png");
    expect(md).toContain("预测值不是实测");
    expect(md).toContain("model_prediction");
  });
  it("escapes pipes in cell values", () => {
    const md = deliverableToMarkdown({
      ...D, sections: [{ type: "kv", title: "t", items: [["a|b", "x|y"]] }],
    });
    expect(md).toContain("a\\|b");
  });
});
