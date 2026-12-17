import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Network } from "lucide-react";
import { Card, Row, SourceChip } from "../shared";

export function PluginsPanel({ plugins, status }: { plugins: any[]; status: any }) {
  return (
    <div className="space-y-3">
      <Card title="模型服务商插件" right={<SourceChip s="domain_reference" />}>
        <p className="m-0 mb-2 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">
          清单格式同 Witness：<code className="mono">plugin.json</code> 的 <code className="mono">provider</code>（baseURL/models/auth）。
          工作区 <code className="mono">.harness/plugins/</code> 或 <code className="mono">~/.cdse-harness/plugins/</code>。
          本机 Trae 登录经 DSH 的 Trae 插件，不直接读凭据。
        </p>
        {plugins.length === 0 && <div className="text-[11.5px] text-[var(--color-ink-3)]">未发现插件。</div>}
        <div className="space-y-1.5">
          {plugins.map((p) => (
            <div key={p.name} className="rounded-md bg-white px-2.5 py-2 text-[11.5px]">
              <div className="flex items-center gap-2">
                <Network size={12} className="text-[var(--color-ink-3)]" />
                <span className="font-medium">{p.name}</span>
                <span className="text-[10px] text-[var(--color-ink-3)]">v{p.version}</span>
                {p.provider && (
                  <span className={`ml-auto rounded px-1.5 py-px text-[10px] ${p.provider.resolved_key ? "bg-emerald-50 text-emerald-700" : "bg-[var(--color-amber-soft)] text-[var(--color-amber)]"}`}>
                    {p.provider.resolved_key ? "可用" : "未配置"}
                  </span>
                )}
              </div>
              {p.description && <div className="mt-1 text-[10.5px] leading-relaxed text-[var(--color-ink-3)]">{p.description}</div>}
              {p.provider && (
                <div className="mono mt-1 truncate text-[10px] text-[var(--color-ink-3)]" title={p.provider.baseURL}>{p.provider.id} · {p.provider.baseURL}</div>
              )}
            </div>
          ))}
        </div>
      </Card>
      <Card title="本次会话后端状态">
        <dl className="space-y-1.5 text-[11.5px]">
          <Row k="工具数" v={String(status?.tools?.length ?? "—")} />
          <Row k="LLM" v={status?.llm?.configured ? `${status.llm.provider} · ${status.llm.model}` : "未配置"} />
          <Row k="证据语料" v={String(status?.evidence?.rows ?? "—")} />
          <Row k="专利样本" v={String(status?.patents?.n_sample ?? "—")} />
        </dl>
      </Card>
    </div>
  );
}
