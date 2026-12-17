/** 配体两两/多路对比的纯逻辑：维度行生成 + 极值与差值摘要（组件与测试共用）。 */

export interface LigandItem {
  name: string;
  headgroup?: string | null;
  binding?: string | null;
  chain?: number | string | null;
  score?: number | null;
  grade?: string | null;
  area?: number | null;      // vdW 截面 Å²
  gap?: number | null;       // 最小配体间距 Å
  coverage?: number | null;  // 几何覆盖率 0-1
  crowded?: boolean | null;
  logp?: number | null;
  tpsa?: number | null;
}

export interface CompareRow {
  label: string;
  values: (string | null)[];
  /** 该行最优列下标（仅初筛分取最高、最小间距取最大=最不拥挤；其余维度只报极值不判优劣） */
  best?: number;
}

const fmt = (v: number, digits = 1) => String(Math.round(v * 10 ** digits) / 10 ** digits);

export function compareRows(items: LigandItem[]): CompareRow[] {
  const rows: CompareRow[] = [];
  const text = (label: string, get: (it: LigandItem) => string | null | undefined) => {
    const values = items.map((it) => {
      const v = get(it);
      return v == null || v === "" ? null : String(v);
    });
    if (values.filter(Boolean).length >= 1) rows.push({ label, values });
  };
  const num = (label: string, get: (it: LigandItem) => number | null | undefined,
    unit = "", best: "max" | "none" = "none", digits = 1) => {
    const raw = items.map((it) => get(it) ?? null);
    if (raw.filter((v) => v != null).length < 2) return;
    const values = raw.map((v) => (v == null ? null : `${fmt(v, digits)}${unit}`));
    let bestIdx: number | undefined;
    if (best === "max") {
      let m = -Infinity;
      raw.forEach((v, i) => { if (v != null && v > m) { m = v; bestIdx = i; } });
    }
    rows.push({ label, values, best: bestIdx });
  };

  text("头基", (it) => it.headgroup);
  text("结合类型", (it) => it.binding);
  text("链长", (it) => (it.chain == null ? null : `C${it.chain}`));
  num("初筛分（启发式）", (it) => it.score, "", "max", 0);
  text("等级", (it) => it.grade);
  num("vdW 截面", (it) => it.area, " Å²");
  num("最小间距", (it) => it.gap, " Å", "max");
  num("几何覆盖率", (it) => (it.coverage == null ? null : it.coverage * 100), "%");
  num("MolLogP", (it) => it.logp, "", "none", 2);
  num("TPSA", (it) => it.tpsa, " Å²", "none");
  return rows;
}

export function compareSummary(items: LigandItem[]): string[] {
  const out: string[] = [];
  const scored = items.filter((i) => i.score != null).sort((a, b) => (b.score! - a.score!));
  if (scored.length >= 2) {
    const [a, b] = scored;
    out.push(`初筛分：${a.name} ${a.score} 分，比 ${b.name} 高 ${fmt(a.score! - b.score!, 1)} 分（启发式口径，非实测优劣）。`);
  }
  const withArea = items.filter((i) => i.area != null);
  if (withArea.length >= 2) {
    const m = withArea.reduce((x, y) => (y.area! > x.area! ? y : x));
    out.push(`截面最大：${m.name}（${fmt(m.area!)} Å²，最占表面积）。`);
  }
  const withGap = items.filter((i) => i.gap != null);
  if (withGap.length >= 2) {
    const m = withGap.reduce((x, y) => (y.gap! < x.gap! ? y : x));
    out.push(`最拥挤：${m.name}（最小间距 ${fmt(m.gap!)} Å${m.crowded ? "，已判定重叠" : ""}）。`);
  }
  const crowded = items.filter((i) => i.crowded);
  if (crowded.length) out.push(`判定重叠：${crowded.map((i) => i.name).join("、")}（间距过小，几何摆放需复核）。`);
  return out;
}
