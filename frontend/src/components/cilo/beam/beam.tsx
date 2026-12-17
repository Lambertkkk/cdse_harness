import * as React from "react";

import { cn } from "@/lib/utils";

type BeamPaint = "halo" | "aurora" | "ember" | "mint";

type BeamEdge = "inside" | "border";

type BeamShape = "comet" | "ring";

type BeamProps = Omit<React.ComponentProps<"span">, "children"> & {
  active?: boolean;
  paint?: BeamPaint;
  edge?: BeamEdge;
  shape?: BeamShape;
};

// The comet: a clear arc, then the paint's three inks from its tail to its head, round one turn.
function comet(paint: BeamPaint) {
  return `conic-gradient(from 0deg, transparent 0 58%, var(--beam-${paint}-1) 74%, var(--beam-${paint}-2) 85%, var(--beam-${paint}-3) 93%, transparent 100%)`;
}

// The ring: the paint's three inks all the way round and back, and a second band, turned, that
// runs the other way over it while the ring is active, so the edge shimmers.
function ring(paint: BeamPaint, from: number) {
  return `conic-gradient(from ${from}deg, var(--beam-${paint}-3), var(--beam-${paint}-2), var(--beam-${paint}-1), var(--beam-${paint}-2), var(--beam-${paint}-3))`;
}

// A light running round the edge of its positioned parent, rounded as that parent: a turning comet
// the mask lets through only in the padding; on edge="border" that band is the parent's own 1px border.
function Beam({
  active = true,
  paint = "halo",
  edge = "inside",
  shape = "comet",
  className,
  ...props
}: BeamProps) {
  return (
    <span
      aria-hidden="true"
      data-slot="beam"
      data-paint={paint}
      data-edge={edge}
      data-shape={shape}
      data-active={active ? "" : undefined}
      className={cn(
        "group/beam pointer-events-none absolute overflow-hidden rounded-[inherit] opacity-0 transition-opacity duration-200 ease-linear [mask-clip:content-box,no-clip] [mask-image:linear-gradient(black_0_0),linear-gradient(black_0_0)] mask-exclude data-active:opacity-100",
        edge === "border" ? "-inset-px p-px" : "inset-0 p-0.5",
        shape === "ring" && "opacity-70 duration-300 ease-out",
        className,
      )}
      {...props}
    >
      {shape === "ring" ? (
        <>
          {/* Always turning, slowly; the band over it turns the other way and pauses where it is. */}
          <span
            data-slot="beam-ray"
            style={{ "--beam-comet": ring(paint, 200) } as React.CSSProperties}
            className={cn(
              "absolute top-1/2 left-1/2 aspect-square min-h-full min-w-full -translate-x-1/2 -translate-y-1/2 scale-150 animate-spin bg-(image:--beam-comet) motion-reduce:animate-none",
              // Tailwind 4.3 不生成 animation-duration-* / paused / running / direction-reverse，
              // 用任意值属性写法（实测可生成 CSS）。
              "[animation-duration:8s]",
            )}
          />
          <span
            data-slot="beam-ray"
            style={{ "--beam-comet": ring(paint, 20) } as React.CSSProperties}
            className={cn(
              "absolute top-1/2 left-1/2 aspect-square min-h-full min-w-full -translate-x-1/2 -translate-y-1/2 scale-150 animate-spin bg-(image:--beam-comet) motion-reduce:animate-none",
              "[animation-play-state:paused] opacity-0 transition-opacity duration-300 ease-out [animation-direction:reverse] [animation-duration:4s] group-data-active/beam:[animation-play-state:running] group-data-active/beam:opacity-60",
            )}
          />
        </>
      ) : (
        <span
          data-slot="beam-ray"
          style={{ "--beam-comet": comet(paint) } as React.CSSProperties}
          className={cn(
            "absolute top-1/2 left-1/2 aspect-square min-h-full min-w-full -translate-x-1/2 -translate-y-1/2 scale-150 animate-spin bg-(image:--beam-comet) motion-reduce:animate-none",
            "[animation-play-state:paused] [animation-duration:3.2s] group-data-active/beam:[animation-play-state:running]",
          )}
        />
      )}
    </span>
  );
}

export { Beam };
export type { BeamEdge, BeamPaint, BeamProps, BeamShape };
