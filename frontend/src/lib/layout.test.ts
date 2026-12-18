import { describe, expect, it } from "vitest";
import { clampRightWidth, rightWidthMax, RIGHT_W_DEFAULT, RIGHT_W_MIN } from "./layout";

describe("right panel width clamping", () => {
  it("clamps below-minimum widths up to the minimum", () => {
    expect(clampRightWidth(10, 1600)).toBe(RIGHT_W_MIN);
  });
  it("falls back to default for 0", () => {
    expect(clampRightWidth(0, 1600)).toBe(RIGHT_W_DEFAULT);
  });
  it("never exceeds the viewport-derived maximum on narrow windows", () => {
    // 960px 窗口：可用上限 = 960 - 228(左栏) - 360(中栏最小) = 372（2026-12-18 修正，不再被 420 地板顶穿）
    expect(rightWidthMax(960, 228)).toBe(372);
    expect(clampRightWidth(900, 960, 228)).toBe(372);
    expect(clampRightWidth(900, 1200, 228)).toBe(612);
  });
  it("gives more room when the left rail is collapsed", () => {
    expect(rightWidthMax(1200, 52)).toBeGreaterThan(rightWidthMax(1200, 228));
  });
  it("caps at 980 on very wide windows", () => {
    expect(rightWidthMax(3000, 228)).toBe(980);
  });
});
