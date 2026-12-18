/* 自定义模型（按插件分开存 localStorage）：用户填精确模型 ID 后出现在下拉中，
   与插件实时拉取/清单回退的模型合并（ID 去重，实时列表优先）。 */

export type ModelRow = { id: string; name?: string };
export type CustomModel = { id: string; name: string };

export const CUSTOM_MODEL_VALUE = "__custom__";

export function customStorageKey(plugin: string | undefined): string {
  return `cdse:customModels:${plugin || "default"}`;
}

export function parseCustomModels(raw: string | null): CustomModel[] {
  if (!raw) return [];
  try {
    const doc = JSON.parse(raw);
    if (!Array.isArray(doc)) return [];
    const out: CustomModel[] = [];
    const seen = new Set<string>();
    for (const x of doc) {
      const id = String((x as any)?.id || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: String((x as any)?.name || id) });
    }
    return out;
  } catch {
    return [];
  }
}

export function serializeCustomModels(list: CustomModel[]): string {
  return JSON.stringify(list);
}

/** 实时/清单模型在前，自定义中未被实时列表覆盖的追加在后（按 id 去重）。 */
export function mergeModelRows<T extends ModelRow>(rows: T[], customs: CustomModel[]): T[] {
  const ids = new Set(rows.map((r) => r.id));
  const extra = customs
    .filter((c) => c.id && !ids.has(c.id))
    .map((c) => ({ id: c.id, name: c.name }) as T);
  return [...rows, ...extra];
}

export function upsertCustom(list: CustomModel[], id: string, name: string): CustomModel[] {
  const cleanId = id.trim();
  if (!cleanId) return list;
  const cleanName = name.trim() || cleanId;
  const rest = list.filter((c) => c.id !== cleanId);
  return [...rest, { id: cleanId, name: cleanName }];
}

export function removeCustom(list: CustomModel[], id: string): CustomModel[] {
  return list.filter((c) => c.id !== id);
}
