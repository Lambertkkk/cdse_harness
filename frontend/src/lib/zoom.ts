/** 灯箱缩放档位（纯逻辑，供 ImageZoom 与测试共用）。 */
export const ZOOM_STEPS = [1, 1.5, 2, 2.5, 3, 4];

export function zoomInStep(step: number): number {
  return Math.min(ZOOM_STEPS.length - 1, step + 1);
}
export function zoomOutStep(step: number): number {
  return Math.max(0, step - 1);
}
/** 双击切换：1× ↔ 2.5×（下标 3）。 */
export function toggleZoomStep(step: number): number {
  return step === 0 ? 3 : 0;
}
export function zoomPercent(step: number): number {
  return Math.round((ZOOM_STEPS[step] ?? 1) * 100);
}
