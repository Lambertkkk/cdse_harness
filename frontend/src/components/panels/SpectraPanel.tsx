import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { FlaskConical } from "lucide-react";
import { Card, SourceChip } from "../shared";
import { SpectraResult } from "../ResultCards";

export function SpectraPanel({ files, showToast }: { files: any[]; showToast: (m: string) => void }) {
  const spectra = files.filter((f) => /\.(csv|txt|xlsx)$/i.test(f.name)).slice(0, 40);
  const [manual, setManual] = useState("");
  const [res, setRes] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const fit = async (p: string) => {
    setBusy(true);
    try { setRes(await api.spectraFit(p)); } catch (e: any) { showToast(String(e?.message || e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <Card title="光谱拟合（CSV / TXT / XLSX）" right={<SourceChip s="computed_from_spectrum" />}>
        <div className="flex gap-2">
          <input value={manual} onChange={(e) => setManual(e.target.value)}
            placeholder="本地文件绝对路径，或从下面列表选"
            className="min-w-0 flex-1 rounded-md border border-[var(--color-line-strong)] bg-white px-2 py-1.5 text-[12px] outline-none focus:border-[var(--color-teal)]" />
          <button onClick={() => manual.trim() && fit(manual.trim())} disabled={busy || !manual.trim()}
            className="rounded-md bg-[var(--color-teal)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50">{busy ? "拟合中" : "拟合"}</button>
        </div>
      </Card>
      {res && <SpectraResult r={res} />}
      <Card title={`可用光谱文件（${spectra.length}）`}>
        {spectra.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">data/ 或桌面「文献」目录下没有 CSV/TXT/XLSX。</div>}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {spectra.map((f) => (
            <button key={f.path} onClick={() => fit(f.path)} title={f.path}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[11.5px] hover:bg-[var(--color-teal-soft)]">
              <FlaskConical size={12} className="shrink-0 text-[var(--color-ink-3)]" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-[10px] text-[var(--color-ink-3)]">{Math.round(f.size / 1024)} KB</span>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
