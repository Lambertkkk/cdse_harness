export const RIGHT_W_DEFAULT = 404;
export const RIGHT_W_MIN = 320;

/** 右栏宽度上限：留出左栏（默认 228，收起时 52）与对话区最小宽度，窗口窄时不把中栏挤没。 */
export function rightWidthMax(viewportWidth?: number, leftWidth = 228): number {
  const vw = viewportWidth ?? (typeof window !== "undefined" ? window.innerWidth : 1440);
  const avail = vw - leftWidth - 360;
  // 不设 420 地板：960 窗口下 avail=372，右栏上限就应是 372，否则中栏被顶穿（2026-12-18 审核 P1-3）
  return Math.max(240, Math.min(980, avail));
}
export function clampRightWidth(w: number, viewportWidth?: number, leftWidth?: number): number {
  const max = rightWidthMax(viewportWidth, leftWidth);
  const min = Math.min(RIGHT_W_MIN, max); // 极窄窗口允许低于名义下限，保住中栏
  return Math.round(Math.max(min, Math.min(max, w || RIGHT_W_DEFAULT)));
}

/** 各页签的建议最小宽（图/3D/表格类页面自动加宽；文本页保持紧凑）。 */
export const PANEL_MIN_WIDTH: Record<string, number> = {
  plots: 640, structure: 640, elements: 680, analysis: 600, catalog: 600,
  data: 560, kb: 520, literature: 520, models: 520,
  spectra: 480, notebook: 480, results: 460, evidence: 460, plugins: 440,
};

