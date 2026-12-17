import { describe, expect, it } from "vitest";
import { ALL_ELEMENTS, CURATED, categoryOf, elementPos, findElement } from "./elements";

describe("periodic table data", () => {
  it("covers all 118 elements exactly once", () => {
    expect(ALL_ELEMENTS).toHaveLength(118);
    expect(new Set(ALL_ELEMENTS.map((e) => e.z)).size).toBe(118);
    expect(new Set(ALL_ELEMENTS.map((e) => e.sym)).size).toBe(118);
    for (const e of ALL_ELEMENTS) {
      expect(e.col).toBeGreaterThanOrEqual(1);
      expect(e.col).toBeLessThanOrEqual(18);
      expect(e.row).toBeGreaterThanOrEqual(1);
      expect(e.row).toBeLessThanOrEqual(9);
    }
  });
  it("places key QD elements in their standard cells", () => {
    expect(elementPos(48)).toEqual([5, 12]); // Cd
    expect(elementPos(34)).toEqual([4, 16]); // Se
    expect(elementPos(82)).toEqual([6, 14]); // Pb
    expect(elementPos(1)).toEqual([1, 1]);   // H
    expect(elementPos(2)).toEqual([1, 18]);  // He
  });
  it("curated entries agree with the full table", () => {
    for (const info of Object.values(CURATED)) {
      const full = ALL_ELEMENTS[info.z - 1];
      expect(full.sym).toBe(info.sym);
    }
  });
  it("classifies QD-relevant elements by role", () => {
    expect(categoryOf("Cd")).toBe("cation");
    expect(categoryOf("Se")).toBe("anion");
    expect(categoryOf("O")).toBe("ligand");
    expect(categoryOf("Mn")).toBe("dopant");
    expect(categoryOf("Ti")).toBe("matrix");
    expect(categoryOf("He")).toBe("other");
  });
  it("finds elements by symbol, Chinese name, and keyword", () => {
    expect(findElement("Cd")).toBe("Cd");
    expect(findElement("硒")).toBe("Se");
    expect(findElement("65")).toBeNull();
    expect(findElement("不存在xyz")).toBeNull();
  });
});
