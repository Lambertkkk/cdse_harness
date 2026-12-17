"use client"

import * as React from "react";

import { cn } from "@/lib/utils";
import type { BeamPaint } from "@/components/cilo/beam/beam";
import {
  THINKING_ORB_COUNT,
  THINKING_ORB_REST,
  THINKING_ORB_SETTLES,
  THINKING_ORB_STATES,
  THINKING_ORB_STEPS,
  thinkingOrbAlpha,
  thinkingOrbEase,
  thinkingOrbFrame,
  thinkingOrbStep,
  type ThinkingOrbDetail,
  type ThinkingOrbState,
} from "@/components/cilo/thinking-orb/thinking-orb-frames";

type ThinkingOrbProps = Omit<React.ComponentProps<"svg">, "children"> & {
  state?: ThinkingOrbState;
  detail?: ThinkingOrbDetail;
  play?: boolean;
  level?: number;
  paint?: BeamPaint;
  label?: string;
};

// What the frame loop reads and writes: the state drawn, its clock, the morph and the box it fills.
interface ThinkingOrbRun {
  state: ThinkingOrbState;
  detail: ThinkingOrbDetail;
  paint: BeamPaint | undefined;
  t: number;
  // How loud the voice is while listening, 0 to 1; below 0 the orb keeps a voice of its own.
  level: number;
  // How far a change of state has travelled, 0 to 1, from the frame held in `from`.
  mix: number;
  seen: boolean;
  // The smaller side of the box in px; 0 draws nothing.
  side: number;
  last: number;
  // Draw on the next frame whatever else holds: a new state, or the orb back in view.
  fresh: boolean;
  cur: Float32Array | null;
  from: Float32Array | null;
}

const DEFAULT_STATE: ThinkingOrbState = "working";
const STILL_QUERY = "(prefers-reduced-motion: reduce)";
// A change of state: the dots travel to their new places in 300 ms.
const MORPH = 0.3;
// The size each drawing is drawn at before the orb is measured: the server's and the first paint's.
const DEFAULT_SIDE: Record<ThinkingOrbDetail, number> = { full: 64, mini: 16 };

let reportedState = false;

// One frame callback for every orb on the page; the next frame is asked for before any runs.
const frames = new Set<(now: number) => void>();
let pending = 0;

function loop(now: number) {
  pending = frames.size ? requestAnimationFrame(loop) : 0;
  frames.forEach((frame) => frame(now));
}

function onFrame(frame: (now: number) => void) {
  frames.add(frame);
  if (!pending) pending = requestAnimationFrame(loop);

  return () => {
    frames.delete(frame);
    if (frames.size || !pending) return;
    cancelAnimationFrame(pending);
    pending = 0;
  };
}

function subscribeMotion(change: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(STILL_QUERY);
  query.addEventListener("change", change);

  return () => query.removeEventListener("change", change);
}

function motionAllowed() {
  return typeof window.matchMedia === "function"
    ? !window.matchMedia(STILL_QUERY).matches
    : true;
}

// Motion as the page allows it; the server and the hydrating client hold still.
function useMotionAllowed() {
  return React.useSyncExternalStore(
    subscribeMotion,
    motionAllowed,
    () => false,
  );
}

// A consumer's ref and the orb's own, both set: a React 19 callback ref with its cleanup.
function useComposedRef<E>(
  first: React.Ref<E> | undefined,
  second: React.Ref<E> | undefined,
): React.RefCallback<E> {
  return React.useCallback(
    (node: E | null) => {
      const cleanups = [first, second].map((ref) => {
        if (typeof ref === "function") {
          const cleanup = ref(node);

          return typeof cleanup === "function" ? cleanup : () => ref(null);
        }
        if (!ref) return undefined;
        const object = ref as React.RefObject<E | null>;
        object.current = node;

        return () => {
          object.current = null;
        };
      });

      return () => cleanups.forEach((cleanup) => cleanup?.());
    },
    [first, second],
  );
}

function isState(value: unknown): value is ThinkingOrbState {
  return (THINKING_ORB_STATES as readonly unknown[]).includes(value);
}

function isEnding(state: ThinkingOrbState) {
  return state === "done" || state === "failed" || state === "asking";
}

// A paint lays its three inks along the orb's rising diagonal in this many bands, foot to head.
const PAINT_BANDS = 5;

// A cross and an exclamation mark take the ink of what happened over any paint: the text colour.
function bandsOf(state: ThinkingOrbState, paint: BeamPaint | undefined) {
  return paint && state !== "failed" && state !== "asking" ? PAINT_BANDS : 1;
}

// The band a dot at x, y falls in: 0 at the lower left, the last at the upper right.
function bandOf(x: number, y: number, bands: number) {
  if (bands === 1) return 0;

  return Math.max(
    0,
    Math.min(bands - 1, Math.floor(((x + y) * 0.55 + 0.5) * bands)),
  );
}

// A band's ink: the paint's first, second and third ink, and an even mix between each pair.
function inkOf(paint: BeamPaint | undefined, band: number, bands: number) {
  if (!paint || bands === 1) return "currentColor";
  const ink = (n: number) => `var(--beam-${paint}-${n})`;
  if (band % 2 === 0) return ink(band / 2 + 1);

  return `color-mix(in oklab, ${ink((band + 1) / 2)}, ${ink((band + 3) / 2)})`;
}

// A dot keeps about its own weight as the orb grows: its radius follows the size by a root.
function gainOf(detail: ThinkingOrbDetail, side: number) {
  return ((detail === "full" ? 64 : 20) / side) ** 0.3;
}

function restFrame(state: ThinkingOrbState, detail: ThinkingOrbDetail) {
  const frame = new Float32Array(THINKING_ORB_COUNT[detail] * 4);

  return thinkingOrbFrame(state, detail, THINKING_ORB_REST[state], frame);
}

// Each band's light steps' dots as one path of closed circles in the 2-unit viewBox, dimmest first;
// circles of one path wind alike, so where they overlap they fill once.
function framePaths(frame: Float32Array, gain: number, bands = 1) {
  const paths: string[] = Array.from(
    { length: bands * THINKING_ORB_STEPS },
    () => "",
  );
  for (let o = 0; o < frame.length; o += 4) {
    const r = frame[o + 2]! * gain;
    const radius = r.toFixed(4);
    const across = (2 * r).toFixed(4);
    const left = (1 + frame[o]! - r).toFixed(4);
    const top = (1 - frame[o + 1]!).toFixed(4);
    const step =
      bandOf(frame[o]!, frame[o + 1]!, bands) * THINKING_ORB_STEPS +
      thinkingOrbStep(frame[o + 3]!);
    paths[step] =
      (paths[step] ?? "") +
      `M${left} ${top}a${radius} ${radius} 0 1 0 ${across} 0a${radius} ${radius} 0 1 0 -${across} 0`;
  }

  return paths;
}

function writePaths(
  svg: SVGSVGElement,
  frame: Float32Array,
  gain: number,
  bands: number,
) {
  const paths = framePaths(frame, gain, bands);
  for (let step = 0; step < paths.length; step++) {
    const node = svg.children[step];
    const d = paths[step];
    if (!node) continue;
    if (d) node.setAttribute("d", d);
    else node.removeAttribute("d");
  }
}

// Writes the picture the orb holds: the running frame, else the state's rest; nothing in a box of 0.
function show(svg: SVGSVGElement, run: ThinkingOrbRun) {
  if (run.side <= 0) return;
  const frame = run.cur ?? restFrame(run.state, run.detail);
  writePaths(
    svg,
    frame,
    gainOf(run.detail, run.side),
    bandsOf(run.state, run.paint),
  );
}

function ThinkingOrb({
  state,
  detail = "mini",
  play = true,
  level,
  paint,
  label,
  className,
  ref,
  ...props
}: ThinkingOrbProps) {
  const known = state === undefined || isState(state);
  const drawn = state !== undefined && isState(state) ? state : DEFAULT_STATE;
  const bands = bandsOf(drawn, paint);
  const live = useMotionAllowed() && play;
  const named = Boolean(
    label || props["aria-label"] || props["aria-labelledby"],
  );

  const root = React.useRef<SVGSVGElement>(null);
  const composedRef = useComposedRef(root, ref);
  const run = React.useRef<ThinkingOrbRun>({
    state: drawn,
    detail,
    paint,
    t: THINKING_ORB_REST[drawn],
    level: -1,
    mix: 1,
    seen: true,
    side: 0,
    last: 0,
    fresh: false,
    cur: null,
    from: null,
  });

  // The server and the first paint draw the rest frame at the default size; effects redraw it measured.
  const rest = React.useMemo(
    () =>
      framePaths(
        restFrame(drawn, detail),
        gainOf(detail, DEFAULT_SIDE[detail]),
        bands,
      ),
    [drawn, detail, bands],
  );

  React.useEffect(() => {
    if (known || reportedState) return;
    reportedState = true;
    console.error(
      `ThinkingOrb: state must be one of ${THINKING_ORB_STATES.join(", ")}, got "${String(state)}". It draws ${DEFAULT_STATE} instead.`,
    );
  }, [known, state]);

  // The voice reaches the running loop on its next frame; the still frame never reads it.
  React.useLayoutEffect(() => {
    run.current.level = level ?? -1;
  }, [level]);

  // The box, read before the first frame (clientWidth ignores transforms), then followed on resize.
  React.useLayoutEffect(() => {
    const svg = root.current;
    if (!svg) return;
    const r = run.current;
    r.side = Math.min(svg.clientWidth, svg.clientHeight);
    const sized =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(([entry]) => {
            if (!entry) return;
            const side = Math.min(
              entry.contentRect.width,
              entry.contentRect.height,
            );
            if (side === r.side) return;
            const empty = side <= 0;
            const wasEmpty = r.side <= 0;
            // Into or out of a box of 0, time does not jump and the frame is drawn again.
            if (empty !== wasEmpty) {
              r.last = 0;
              r.fresh = true;
            }
            r.side = side;
            show(svg, r);
          })
        : null;
    sized?.observe(svg);

    return () => sized?.disconnect();
  }, []);

  // A change of state seen running travels from where the dots stand, and an ending starts its own
  // clock; held still or unseen, the new state is simply there at its rest.
  React.useLayoutEffect(() => {
    const r = run.current;
    if (r.state === drawn) return;
    r.state = drawn;
    r.fresh = true;
    if (r.cur && r.from && r.seen && r.side > 0) {
      r.from.set(r.cur);
      r.mix = 0;
      if (isEnding(drawn)) r.t = 0;
    } else {
      r.mix = 1;
      r.t = THINKING_ORB_REST[drawn];
    }
  }, [drawn]);

  // The loop: it starts at the state's rest, the frame the still drawing showed, before paint.
  React.useLayoutEffect(() => {
    const svg = root.current;
    if (!live || !svg) return;
    const r = run.current;
    const cur = new Float32Array(THINKING_ORB_COUNT[detail] * 4);
    const from = new Float32Array(cur.length);
    r.cur = cur;
    r.from = from;
    r.mix = 1;
    r.t = THINKING_ORB_REST[r.state];
    r.seen = true;
    r.last = 0;
    r.fresh = false;

    const advance = (dt: number) => {
      r.t += dt;
      thinkingOrbFrame(r.state, detail, r.t, cur, r.level);
      if (r.mix < 1) {
        r.mix = Math.min(1, r.mix + dt / MORPH);
        const eased = thinkingOrbEase(r.mix);
        for (let i = 0; i < cur.length; i++)
          cur[i] = from[i]! + (cur[i]! - from[i]!) * eased;
      }
      if (r.side > 0)
        writePaths(svg, cur, gainOf(detail, r.side), bandsOf(r.state, r.paint));
    };

    const watch =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver(([entry]) => {
            r.seen = entry?.isIntersecting ?? true;
            if (r.seen) r.fresh = true;
            else r.last = 0;
          })
        : null;
    watch?.observe(svg);

    const off = onFrame((now) => {
      if (!r.seen || r.side <= 0) return;
      const dt = r.last ? Math.min(0.05, (now - r.last) / 1000) : 0;
      r.last = now;
      const fresh = r.fresh;
      r.fresh = false;
      // A tick or a cross that has landed holds: it is drawn again only when something moved it.
      const lands = THINKING_ORB_SETTLES[r.state];
      if (lands !== undefined && r.mix >= 1 && r.t > lands && !fresh) return;
      advance(dt);
    });
    advance(0);

    return () => {
      off();
      watch?.disconnect();
      r.cur = null;
      r.from = null;
    };
  }, [live, detail]);

  // React writes the rest frame at the default size; after each change, the held picture goes back.
  React.useLayoutEffect(() => {
    const svg = root.current;
    if (!svg) return;
    const r = run.current;
    r.detail = detail;
    r.paint = paint;
    if (!live) r.cur = null;
    show(svg, r);
  }, [drawn, detail, live, paint]);

  return (
    <svg
      ref={composedRef}
      data-slot="thinking-orb"
      data-state={drawn}
      data-paint={paint}
      viewBox="0 0 2 2"
      role={named ? "img" : undefined}
      aria-label={label}
      aria-hidden={named ? undefined : true}
      className={cn("size-4 shrink-0", className)}
      {...props}
    >
      {rest.map((d, step) => (
        <path
          key={step}
          d={d || undefined}
          fill={inkOf(paint, Math.floor(step / THINKING_ORB_STEPS), bands)}
          fillOpacity={thinkingOrbAlpha(step % THINKING_ORB_STEPS)}
          suppressHydrationWarning
        />
      ))}
    </svg>
  );
}

export { ThinkingOrb };
export type { ThinkingOrbDetail, ThinkingOrbProps, ThinkingOrbState };
