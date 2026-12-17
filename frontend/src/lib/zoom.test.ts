import { describe, expect, it } from "vitest";
import { ZOOM_STEPS, toggleZoomStep, zoomInStep, zoomOutStep, zoomPercent } from "./zoom";

describe("image zoom steps", () => {
  it("steps within bounds", () => {
    expect(zoomInStep(0)).toBe(1);
    expect(zoomInStep(ZOOM_STEPS.length - 1)).toBe(ZOOM_STEPS.length - 1);
    expect(zoomOutStep(0)).toBe(0);
    expect(zoomOutStep(2)).toBe(1);
  });
  it("double-click toggles between fit (1x) and 2.5x", () => {
    expect(toggleZoomStep(0)).toBe(3);
    expect(ZOOM_STEPS[toggleZoomStep(0)]).toBe(2.5);
    expect(toggleZoomStep(3)).toBe(0);
    expect(toggleZoomStep(5)).toBe(0);
  });
  it("reports percent labels", () => {
    expect(zoomPercent(0)).toBe(100);
    expect(zoomPercent(3)).toBe(250);
    expect(zoomPercent(99)).toBe(100); // 越界兜底
  });
});
