import * as React from "react";
import { cn } from "../../lib/cn";

/** 卡片：标题栏 + 内容区。原 shared.Card 迁入 ui 统一管理，shared 继续转发兼容旧导入。 */
export function Card({ title, children, right, className }: {
  title: string; children: React.ReactNode; right?: React.ReactNode; className?: string;
}) {
  return (
    <section className={cn("rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-canvas)]", className)}>
      <div className="flex items-center justify-between gap-2 border-b border-[var(--color-line)] px-3.5 py-2.5">
        <h3 className="m-0 text-[12px] font-semibold text-[var(--color-ink-2)]">{title}</h3>
        {right}
      </div>
      <div className="p-3.5">{children}</div>
    </section>
  );
}
