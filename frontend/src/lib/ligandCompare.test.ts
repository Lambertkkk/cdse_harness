import { describe, expect, it } from "vitest";
import { compareRows, compareSummary, type LigandItem } from "./ligandCompare";

const OA: LigandItem = {
  name: "OA", headgroup: "羧酸根", binding: "X-type", chain: 18,
  score: 97, grade: "A", area: 41.9, gap: 21.7, coverage: 0.043, crowded: false, logp: 7.5,
};
const TOPO: LigandItem = {
  name: "TOPO", headgroup: "磷氧", binding: "L-type", chain: 24,
  score: 92, grade: "A", area: 78.1, gap: 14.9, coverage: 0.08, crowded: false, logp: 9.1,
};

describe("ligand pairwise compare", () => {
  it("builds dimension rows and marks best score / widest gap", () => {
    const rows = compareRows([OA, TOPO]);
    const scoreRow = rows.find((r) => r.label.startsWith("初筛分"));
    expect(scoreRow?.best).toBe(0);
    expect(scoreRow?.values).toEqual(["97", "92"]);
    const gapRow = rows.find((r) => r.label === "最小间距");
    expect(gapRow?.best).toBe(0);
    const areaRow = rows.find((r) => r.label === "vdW 截面");
    expect(areaRow?.best).toBeUndefined(); // 截面大小不判优劣
    expect(rows.find((r) => r.label === "头基")?.values).toEqual(["羧酸根", "磷氧"]);
  });

  it("skips dimensions with fewer than two numeric values", () => {
    const rows = compareRows([{ ...OA }, { ...TOPO, logp: null, tpsa: null }]);
    expect(rows.find((r) => r.label === "MolLogP")).toBeUndefined();
  });

  it("summarizes delta, largest footprint and most crowded", () => {
    const lines = compareSummary([OA, TOPO]);
    expect(lines[0]).toContain("OA");
    expect(lines[0]).toContain("高 5 分");
    expect(lines.some((l) => l.includes("截面最大") && l.includes("TOPO"))).toBe(true);
    expect(lines.some((l) => l.includes("最拥挤") && l.includes("TOPO"))).toBe(true);
  });

  it("flags crowded ligands explicitly", () => {
    const lines = compareSummary([{ ...OA, crowded: true }, TOPO]);
    expect(lines.some((l) => l.includes("判定重叠") && l.includes("OA"))).toBe(true);
  });
});
