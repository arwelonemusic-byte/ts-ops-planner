import type { Point } from "@/lib/opforDraft";
import type { OpforBattery } from "@/lib/opforState";
import { STRIKE_CIRCLE, STRIKE_LINE, STRIKE_ROUNDS } from "@/lib/opforTypes";
import type { OrderInput } from "@/lib/useOpfor";

// Pure map-drawing state for an Opfor PL artillery fire mission.
// Circle: click center, then click radius.
// Line:   click start, then click end (bearing is start → end).

export type StrikePattern = "circle" | "line";

export interface StrikeDraft {
  pattern: StrikePattern;
  rounds: number;
  /** circle: [center]; line: [start, end] */
  pts: Point[];
  /** circle radius in metres */
  r: number | null;
  cursor: Point | null;
  /** true while map clicks set/redraw the target */
  picking: boolean;
}

export type StrikeStep = "center" | "radius" | "start" | "end";

const SAME_M = 5;

const far = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z);
export const strikeBearing = (a: Point, b: Point) =>
  (Math.round((Math.atan2(b.x - a.x, b.z - a.z) * 180) / Math.PI) + 360) % 360;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export const newStrikeDraft = (rounds = STRIKE_ROUNDS.default): StrikeDraft => ({
  pattern: "circle",
  rounds,
  pts: [],
  r: null,
  cursor: null,
  picking: false,
});

export function strikeLimits(b: OpforBattery | null) {
  return {
    circleMin: b?.circleMin ?? STRIKE_CIRCLE.min,
    circleMax: b?.circleMax ?? STRIKE_CIRCLE.max,
    lineMin: b?.lineMin ?? STRIKE_LINE.min,
    lineMax: b?.lineMax ?? STRIKE_LINE.max,
    maxRounds:
      b && b.rounds >= 0
        ? Math.min(b.maxRounds, b.rounds)
        : (b?.maxRounds ?? STRIKE_ROUNDS.max),
  };
}

export function strikeMissing(d: StrikeDraft): StrikeStep | null {
  if (d.pattern === "circle") {
    if (d.pts.length === 0) return "center";
    return d.r === null ? "radius" : null;
  }
  if (d.pts.length === 0) return "start";
  return d.pts.length < 2 ? "end" : null;
}

export function strikeReady(d: StrikeDraft): boolean {
  return strikeMissing(d) === null;
}

function put(d: StrikeDraft, step: StrikeStep, p: Point, b: OpforBattery | null): StrikeDraft {
  const lim = strikeLimits(b);
  switch (step) {
    case "center":
    case "start":
      return { ...d, pts: [p], r: null };
    case "radius":
      return { ...d, r: Math.round(clamp(far(d.pts[0], p), lim.circleMin, lim.circleMax) / 5) * 5 };
    case "end": {
      const a = d.pts[0];
      const length = far(a, p);
      const k = length > lim.lineMax ? lim.lineMax / length : 1;
      return { ...d, pts: [a, { x: a.x + (p.x - a.x) * k, z: a.z + (p.z - a.z) * k }] };
    }
  }
}

export function strikeClick(d: StrikeDraft, p: Point, b: OpforBattery | null): StrikeDraft {
  if (!d.picking) return d;
  const lim = strikeLimits(b);
  const step = strikeMissing(d);
  if (!step) {
    // Already complete while still picking: start a fresh shape at this click.
    return { ...d, pts: [p], r: null, cursor: p };
  }
  const last = d.pts[d.pts.length - 1];
  if (last && step === "end" && far(last, p) < lim.lineMin) return d;
  if (last && far(last, p) < SAME_M) return d;
  const next = put(d, step, p, b);
  return { ...next, cursor: p, picking: strikeMissing(next) !== null };
}

export function strikeUndo(d: StrikeDraft): StrikeDraft {
  if (d.r !== null) return { ...d, r: null, picking: true };
  if (d.pts.length > 0) return { ...d, pts: d.pts.slice(0, -1), picking: true };
  return { ...d, picking: false, cursor: null };
}

export function strikePreview(d: StrikeDraft, b: OpforBattery | null): StrikeDraft {
  if (!d.picking || !d.cursor) return d;
  const step = strikeMissing(d);
  if (!step) return d;
  const last = d.pts[d.pts.length - 1];
  if (last && far(last, d.cursor) < SAME_M) return d;
  return put(d, step, d.cursor, b);
}

export function strikeSetPattern(d: StrikeDraft, pattern: StrikePattern): StrikeDraft {
  if (d.pattern === pattern) return d;
  return { ...d, pattern, pts: [], r: null, cursor: null };
}

export function strikeLength(d: StrikeDraft): number | null {
  if (d.pattern === "circle") return d.r;
  return d.pts.length < 2 ? null : Math.round(far(d.pts[0], d.pts[1]));
}

export function strikeToOrder(d: StrikeDraft, b: OpforBattery | null): OrderInput | null {
  if (!strikeReady(d)) return null;
  const lim = strikeLimits(b);
  if (lim.maxRounds < 1) return null;
  const n = clamp(Math.round(d.rounds), 1, lim.maxRounds);
  if (d.pattern === "line") {
    const [a, e] = d.pts;
    return {
      gid: 0,
      kind: "strike",
      pts: [Math.round(a.x), Math.round(a.z), Math.round(e.x), Math.round(e.z)],
      n,
    };
  }
  const [c] = d.pts;
  return {
    gid: 0,
    kind: "strike",
    x: Math.round(c.x),
    z: Math.round(c.z),
    r: d.r!,
    n,
  };
}
