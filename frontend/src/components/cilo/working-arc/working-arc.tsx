import * as React from "react";

import { cn } from "@/lib/utils";

type WorkingArcProps = Omit<React.ComponentProps<"span">, "children">;

// SVG has no conic paint, so the arc is 28 dashes of one circle, each a step further round and fainter.
const STEPS = 28;
const SWEEP = 140;

// A working arc round its positioned parent, a mark's box, 3px beyond it in the text colour: 1.5px,
// full at its head and gone by 140 degrees, a turn every 1.2s, still under reduced motion.
function WorkingArc({ className, ...props }: WorkingArcProps) {
  return (
    <span
      aria-hidden="true"
      data-slot="working-arc"
      className={cn(
        // animation-duration-* 在 Tailwind 4.3 不生成，改为任意值属性
        "pointer-events-none absolute -inset-0.75 motion-safe:animate-spin motion-safe:[animation-duration:1.2s]",
        className,
      )}
      {...props}
    >
      <svg className="size-full -rotate-90 overflow-visible fill-none stroke-current">
        {Array.from({ length: STEPS }, (_, step) => (
          <circle
            key={step}
            cx="50%"
            cy="50%"
            r="47.5%"
            strokeWidth={1.5}
            pathLength={360}
            strokeDasharray={`${SWEEP / STEPS} 360`}
            strokeDashoffset={(-SWEEP * step) / STEPS}
            strokeOpacity={1 - (step + 0.5) / STEPS}
          />
        ))}
      </svg>
    </span>
  );
}

export { WorkingArc };
export type { WorkingArcProps };
