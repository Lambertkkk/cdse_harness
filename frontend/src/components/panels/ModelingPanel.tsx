import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { X } from "lucide-react";
import { Card, Row, SourceChip } from "../shared";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { NativeSelect } from "../ui/NativeSelect";
import { Progress } from "../ui/Progress";
import type { Turn } from "../../lib/types";

export function ModelingPanel({ showToast, onDone }: { showToast: (m: string) => void; onDone: (t: Turn) => void }) {
  const [files, setFiles] = useState<any[]>([]);
  const [models, setModels] = useState<any[]>([]);
  const [sel, setSel] = useState<string>("");
  const [desc, setDesc] = useState<any>(null);
  const [target, setTarget] = useState("");
  const [modelType, setModelType] = useState("rf");
  const [trained, setTrained] = useState<any>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [pred, setPred] = useState<any>(null);
  const [sug, setSug] = useState<any>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const reloadModels = () => api.mlModels().then((r) => setModels(r.models || [])).catch((e) => showToast(`模型列表读取失败：${String(e?.message || e)}`));
  useEffect(() => {
    api.dataFiles().then((r) => {
      const list = (r.files || []).filter((f: any) => /\.(csv|xlsx|tsv|txt)$/i.test(f.name));
      setFiles(list);
      // 默认选真正的建模数据（reference/ 下的实验数据），而不是词表这类小表
      const datasets = list.filter((f: any) => f.role !== "corpus");
      const pool = datasets.length ? datasets : list;
      const preferred = pool.find((f: any) => /reference/i.test(f.path))
        || pool.find((f: any) => !/vocab|template|candidate/i.test(f.name))
        || list[0];
      if (preferred) setSel(preferred.path);
    }).catch((e) => showToast(`数据文件列表读取失败：${String(e?.message || e)}`));
    reloadModels();
  }, []);

  useEffect(() => {
    if (!sel) return;
    setDesc(null); setTrained(null); setPred(null); setSug(null); setErr(null);
    api.dataDescribe(sel).then((d) => {
      setDesc(d);
      setTarget(d.suggested_target || "");
    }).catch((e) => setErr(String(e?.message || e)));
  }, [sel]);

  const pickModel = (m: any) => {
    setTrained({ model_id: m.model_id, target: m.target, features: m.features, model_type: m.model_type,
      metrics: m.metrics, n_rows_used: m.n_rows_used, feature_importance: [], warnings: m.warnings || [],
      dataset_name: m.dataset_name });
    const init: Record<string, string> = {};
    for (const f of m.features || []) init[f] = "";
    setInputs(init); setPred(null); setSug(null);
  };

  const train = async (auto: boolean) => {
    if (!sel) return;
    setBusy(auto ? "auto" : "train"); setErr(null); setPred(null); setSug(null);
    try {
      const r = auto
        ? await api.mlAuto({ path: sel, target: target || undefined })
        : await api.mlTrain({ path: sel, target, model_type: modelType });
      setTrained(r);
      const init: Record<string, string> = {};
      for (const f of r.features || []) init[f] = "";
      setInputs(init);
      await reloadModels();
      showToast(auto ? `自动建模完成：${r.best_model_id}` : `训练完成：${r.model_id}`);
      onDone({ id: crypto.randomUUID(), question: auto ? `自动建模 ${sel}` : `训练模型 ${target}`, mode: "local",
        answer: "", tools: [{ id: "mt", name: auto ? "model_auto" : "model_train",
          args: JSON.stringify({ path: sel, target }), ok: true, result: r }], at: Date.now() });
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(""); }
  };

  const predict = async () => {
    if (!trained?.model_id) return;
    setBusy("predict"); setErr(null);
    try {
      const vals: Record<string, any> = {};
      for (const f of trained.features || []) {
        const raw = inputs[f];
        if (raw === "" || raw == null) continue;
        const n = Number(raw);
        vals[f] = Number.isFinite(n) ? n : raw;
      }
      setPred(await api.mlPredict(trained.model_id, vals));
    } catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(""); }
  };

  const suggest = async () => {
    if (!trained?.model_id) return;
    setBusy("suggest"); setErr(null);
    try { setSug(await api.mlSuggest(trained.model_id, { batch_size: 5, strategy: "ei", goal: "max" })); }
    catch (e: any) { setErr(String(e?.message || e)); } finally { setBusy(""); }
  };

  const remove = async (id: string) => {
    try { await api.mlDelete(id); await reloadModels(); if (trained?.model_id === id) setTrained(null); }
    catch (e: any) { showToast(String(e?.message || e)); }
  };

  const cv = trained?.metrics?.cv || trained?.metrics?.holdout || {};
  const catCols = new Set(desc?.categorical_columns || []);

  return (
    <div className="space-y-3">
      <Card title="数据" right={<SourceChip s="computed_from_data" />}>
        <NativeSelect aria-label="数据文件" value={sel} onChange={(e) => setSel(e.target.value)} className="text-[11.5px]">
          {files.length === 0 && <option value="">未找到 CSV/XLSX（可拖入窗口上传）</option>}
          {files.filter((f) => f.role !== "corpus").length > 0 && (
            <optgroup label="数据集">
              {files.filter((f) => f.role !== "corpus").map((f) => (
                <option key={f.path} value={f.path}>{f.name}</option>
              ))}
            </optgroup>
          )}
          {files.filter((f) => f.role === "corpus").length > 0 && (
            <optgroup label="知识库语料（多为图/统计产物）">
              {files.filter((f) => f.role === "corpus").map((f) => (
                <option key={f.path} value={f.path}>{f.name}</option>
              ))}
            </optgroup>
          )}
        </NativeSelect>
        {desc && (
          <div className="mt-2 space-y-1.5 text-[11px]">
            <div className="flex gap-3 text-[var(--color-ink-3)]">
              <span>{desc.n_rows} 行</span>
              <span>{desc.columns.length} 列</span>
              <span>{desc.numeric_columns.length} 数值 / {desc.categorical_columns.length} 类别</span>
            </div>
            <div className="flex gap-2">
              <label className="flex-1">
                <span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">目标列</span>
                <NativeSelect aria-label="目标列" value={target} onChange={(e) => setTarget(e.target.value)} className="text-[11.5px]">
                  {(desc.numeric_columns || []).map((c: string) => <option key={c} value={c}>{c}</option>)}
                </NativeSelect>
              </label>
              <label className="w-[104px]">
                <span className="mb-1 block text-[10px] text-[var(--color-ink-3)]">模型</span>
                <NativeSelect aria-label="模型类型" value={modelType} onChange={(e) => setModelType(e.target.value)} className="text-[11.5px]">
                  <option value="rf">随机森林</option>
                  <option value="gp">高斯过程</option>
                </NativeSelect>
              </label>
            </div>
            <div className="flex gap-2 pt-0.5">
              <Button variant="primary" size="sm" className="flex-1" onClick={() => train(false)} disabled={!!busy || !target}>
                {busy === "train" ? "训练中…" : "训练"}
              </Button>
              <Button variant="secondary" size="sm" className="flex-1" onClick={() => train(true)} disabled={!!busy}>
                {busy === "auto" ? "对比中…" : "自动比较 rf/gp"}
              </Button>
            </div>
            {(desc.warnings || []).slice(0, 3).map((w: string, i: number) => (
              <p key={i} className="m-0 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
            ))}
          </div>
        )}
      </Card>

      {err && <div className="rounded-[10px] border border-[#fecaca] bg-[var(--color-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--color-danger)]">{err}</div>}

      {trained && (
        <Card title={`模型 ${trained.model_id || trained.best_model_id || ""}`} right={<SourceChip s="model_prediction" />}>
          <dl className="space-y-1.5 text-[11.5px]">
            <Row k="目标" v={String(trained.target || "—")} />
            <Row k="类型" v={trained.model_type === "gp" ? "高斯过程" : "随机森林"} />
            <Row k="样本" v={String(trained.n_rows_used ?? "—")} />
            <Row k="交叉验证 R²" v={cv.r2 != null ? String(cv.r2) : "—"} />
            <Row k="CV RMSE" v={cv.rmse != null ? String(cv.rmse) : "—"} />
            <Row k="CV MAE" v={cv.mae != null ? String(cv.mae) : "—"} />
          </dl>
          {(trained.feature_importance || []).length > 0 && (
            <div className="mt-2 space-y-1">
              {(trained.feature_importance || []).slice(0, 5).map((x: any) => (
                <div key={x.feature} className="flex items-center gap-2 text-[10.5px]">
                  <span className="w-24 shrink-0 truncate text-[var(--color-ink-3)]" title={x.feature}>{x.feature}</span>
                  <Progress value={Math.min(100, x.importance * 100)} className="flex-1" label={`特征重要性 ${x.feature}`} />
                  <span className="w-9 text-right text-[var(--color-ink-3)]">{(x.importance * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>
          )}
          {(trained.warnings || []).slice(0, 3).map((w: string, i: number) => (
            <p key={i} className="m-0 mt-2 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
          ))}
        </Card>
      )}

      {trained?.model_id && (trained.features || []).length > 0 && (
        <Card title="预测">
          <div className="space-y-1.5">
            {(trained.features || []).map((f: string) => (
              <div key={f} className="flex items-center gap-2">
                <span className="w-[104px] shrink-0 truncate text-[10.5px] text-[var(--color-ink-3)]" title={f}>{f}</span>
                <Input value={inputs[f] ?? ""} onChange={(e) => setInputs({ ...inputs, [f]: e.target.value })}
                  placeholder={catCols.has(f) ? "类别值" : "数值"}
                  className="min-w-0 flex-1 py-1 text-[11.5px]" aria-label={f} />
              </div>
            ))}
            <div className="flex gap-2 pt-1">
              <Button variant="primary" size="sm" className="flex-1" onClick={predict} disabled={!!busy}>
                {busy === "predict" ? "预测中…" : "预测"}
              </Button>
              <Button variant="secondary" size="sm" className="flex-1" onClick={suggest} disabled={!!busy}>
                {busy === "suggest" ? "采样中…" : "下一批实验"}
              </Button>
            </div>
          </div>
          {pred && (
            <div className="mt-2 rounded-md bg-white px-2.5 py-2">
              <div className="text-[15px] font-semibold tracking-tight">
                {pred.prediction?.mean} <span className="text-[11px] font-normal text-[var(--color-ink-3)]">± {pred.prediction?.std}</span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--color-ink-3)]">
                95% 近似区间 {pred.prediction?.interval_approx_95?.join(" ~ ")} · {pred.target}
              </div>
              {(pred.warnings || []).map((w: string, i: number) => (
                <p key={i} className="m-0 mt-1 text-[10px] leading-relaxed text-[var(--color-amber)]">{w}</p>
              ))}
            </div>
          )}
          {sug && (
            <div className="mt-2 space-y-1">
              {(sug.candidates || []).map((c: any, i: number) => (
                <div key={i} className="rounded-md bg-white px-2 py-1.5 text-[10.5px]">
                  <div className="flex justify-between">
                    <span className="font-medium">{i + 1}. {c.predicted_mean} ± {c.predicted_std}</span>
                    <span className="text-[var(--color-ink-3)]">acq {c.acquisition}</span>
                  </div>
                  <div className="mono mt-0.5 truncate text-[10px] text-[var(--color-ink-3)]" title={JSON.stringify(c.inputs)}>
                    {Object.entries(c.inputs).map(([k, v]) => `${k}=${v}`).join(" · ")}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <Card title={`已训练模型（${models.length}）`}>
        {models.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">还没有模型。</div>}
        <div className="max-h-56 space-y-1 overflow-y-auto">
          {models.map((m) => (
            <div key={m.model_id} className="group flex items-center gap-2 rounded-md bg-white px-2 py-1.5 text-[11px]">
              <button onClick={() => pickModel(m)} className="min-w-0 flex-1 text-left">
                <div className="mono truncate font-medium" title={m.model_id}>{m.model_id}</div>
                <div className="truncate text-[10px] text-[var(--color-ink-3)]">
                  {m.model_type} → {m.target} · n={m.n_rows_used}
                </div>
              </button>
              <button onClick={() => remove(m.model_id)} aria-label="删除模型"
                className="shrink-0 rounded p-1 text-[var(--color-ink-3)] opacity-0 hover:bg-[var(--color-rail)] hover:text-[var(--color-danger)] group-hover:opacity-100">
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
