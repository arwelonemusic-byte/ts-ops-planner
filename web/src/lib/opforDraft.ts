import {
  DEFEND_LINE,
  DEFEND_RADIUS,
  ROUTE_MAX,
  type TaskKind,
} from "@/lib/opforTypes";
import type { OrderInput } from "@/lib/useOpfor";

// The order the PL is putting together. Clicks on the map fill in its parts
// one after the other, nothing is sent until he says so. Pure, so the map, the
// command bar and the keys all agree on what is still missing.

export type Point = { x: number; z: number };

/** defend: all round, one side of the area, or along a line */
export const SHAPES = ["round", "side", "line"] as const;
export type Shape = (typeof SHAPES)[number];

export interface Draft {
  kind: TaskKind;
  gid: number;
  /** move: the route. Others: one point; defend along a line: its two ends */
  pts: Point[];
  cursor: Point | null;
  /** defend */
  shape: Shape;
  r: number | null;
  dir: number | null;
  /** move */
  cycle: boolean;
  slow: boolean;
}

/** What the next click on the map sets. */
export type DraftStep = "point" | "center" | "radius" | "start" | "end" | "dir";

/** Two clicks closer than this are one: he double-clicked. */
const SAME_M = 5;

export const newDraft = (kind: TaskKind, gid: number): Draft => ({
  kind,
  gid,
  pts: [],
  cursor: null,
  shape: "round",
  r: null,
  dir: null,
  cycle: false,
  slow: false,
});

const far = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z);
const bearing = (a: Point, b: Point) =>
  (Math.round((Math.atan2(b.x - a.x, b.z - a.z) * 180) / Math.PI) + 360) % 360;
const clamp = (v: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, v));

/** Middle of the line, or the centre. */
export function draftCenter(d: Draft): Point | null {
  if (d.kind !== "defend" || d.shape !== "line") return d.pts[0] ?? null;
  return d.pts.length < 2 ? null : { x: (d.pts[0].x + d.pts[1].x) / 2, z: (d.pts[0].z + d.pts[1].z) / 2 };
}

/** The part that is still missing, null when it can go out. */
export function missing(d: Draft): DraftStep | null {
  if (d.kind !== "defend") return d.pts.length < (d.kind === "move" && d.cycle ? 2 : 1) ? "point" : null;
  if (d.shape === "line") {
    if (d.pts.length === 0) return "start";
    if (d.pts.length === 1) return "end";
    return d.dir === null ? "dir" : null;
  }
  if (d.pts.length === 0) return "center";
  if (d.r === null) return "radius";
  return d.shape === "side" && d.dir === null ? "dir" : null;
}

/** Sets one part from a place on the map. */
function put(d: Draft, step: DraftStep, p: Point): Draft {
  switch (step) {
    case "center":
    case "start":
      return { ...d, pts: [p] };
    case "end": {
      // Longer than allowed: the end stays in that direction.
      const a = d.pts[0];
      const length = far(a, p);
      const k = length > DEFEND_LINE.max ? DEFEND_LINE.max / length : 1;
      return { ...d, pts: [a, { x: a.x + (p.x - a.x) * k, z: a.z + (p.z - a.z) * k }] };
    }
    case "radius":
      return { ...d, r: Math.round(clamp(far(d.pts[0], p), DEFEND_RADIUS) / 5) * 5 };
    case "dir":
      return { ...d, dir: bearing(draftCenter(d)!, p) };
    case "point":
      return d.kind === "move" ? { ...d, pts: [...d.pts, p] } : { ...d, pts: [p] };
  }
}

/** Complete orders take more clicks: a route grows, anything else moves its last part. */
export function nextStep(d: Draft): DraftStep | null {
  const step = missing(d);
  if (step) return step;
  if (d.kind === "defend") return d.shape === "round" ? "radius" : "dir";
  return d.kind === "move" && d.pts.length >= ROUTE_MAX ? null : "point";
}

export function click(d: Draft, p: Point): Draft {
  const step = nextStep(d);
  const last = d.pts[d.pts.length - 1];
  if (!step) return d;
  if (last && step === "end" && far(last, p) < DEFEND_LINE.min) return d;
  if (last && far(last, p) < SAME_M) return d;
  return { ...put(d, step, p), cursor: p };
}

/** Takes the last part back; the same draft when there is none. */
export function undo(d: Draft): Draft {
  if (d.dir !== null) return { ...d, dir: null };
  if (d.r !== null) return { ...d, r: null };
  return d.pts.length ? { ...d, pts: d.pts.slice(0, -1) } : d;
}

/** What the map shows: the draft with the part under the cursor filled in. */
export function preview(d: Draft): Draft {
  const last = d.pts[d.pts.length - 1];
  if (!d.cursor || (last && far(last, d.cursor) < SAME_M)) return d;
  const step = d.kind === "move" ? nextStep(d) : missing(d);
  return step ? put(d, step, d.cursor) : d;
}

export function setShape(d: Draft, shape: Shape): Draft {
  if (shape === d.shape) return d;
  // Between all round and one side the area stays, a line has nothing in common with them.
  const keep = shape !== "line" && d.shape !== "line";
  return { ...d, shape, pts: keep ? d.pts : [], r: keep ? d.r : null, dir: null };
}

/** Metres to walk: from where he last said he was, along all points, and once round. */
export function routeLength(d: Draft, from: Point | null): number | null {
  const all = d.cycle ? [...d.pts, ...d.pts.slice(0, 1)] : from ? [from, ...d.pts] : d.pts;
  if (all.length < 2) return null;
  return all.slice(1).reduce((sum, p, i) => sum + far(all[i], p), 0);
}

export const lineLength = (d: Draft) => (d.pts.length < 2 ? null : far(d.pts[0], d.pts[1]));

/** The order as it goes out, null while something is missing. */
export function toOrder(d: Draft): OrderInput | null {
  if (missing(d)) return null;
  const pts = d.pts.flatMap((p) => [Math.round(p.x), Math.round(p.z)]);
  const o: OrderInput = { gid: d.gid, kind: d.kind };
  if (d.kind === "move" && d.pts.length > 1) o.pts = pts;
  else if (d.kind === "defend" && d.shape === "line") o.pts = pts;
  else [o.x, o.z] = pts;
  if (d.kind === "move" && d.cycle) o.cycle = 1;
  if (d.kind === "move" && d.slow) o.slow = 1;
  if (d.kind === "defend" && d.shape !== "line") o.r = d.r!;
  if (d.kind === "defend" && d.dir !== null) o.dir = d.dir;
  return o;
}
