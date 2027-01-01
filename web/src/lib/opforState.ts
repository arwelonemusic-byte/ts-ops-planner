import { readPosts, type OpforPost } from "@/lib/opforPosts";
import { CONTACT_AGAIN, STRIKE_CIRCLE, STRIKE_LINE, STRIKE_ROUNDS, TASK_KINDS } from "@/lib/opforTypes";
import type { GroupType, OpforData, OpforEntry, OpforMark, Roe, TaskKind } from "@/lib/opforTypes";

// What the Opfor PL knows, derived from the session log. Pure, so the map,
// the group list and a later debrief all read the same picture.
//
// Nothing here may sound like the truth: a position is where a leader said
// he was, a strength is what he claimed, and silence stays silence.

export type OrderState =
  | "sent" // no answer yet
  | "acked"
  | "refused"
  | "done"
  | "failed" // cannot get there
  | "replaced"; // a newer order for the same group

export type TroubleKind = "contact" | "casualty" | "fire" | "arty";

export interface OpforOrder {
  seq: number;
  at: number;
  kind: TaskKind | "regroup";
  data: OpforData;
  state: OrderState;
  /** Points of the route he has reported, 0 = none yet. */
  leg: number;
}

type Point = { x: number; z: number };

/** The points of a route or the ends of a line, one point for a simple order. */
export function orderPoints(d: OpforData): Point[] {
  if (d.pts) return d.pts.flatMap((x, i) => (i % 2 ? [] : [{ x, z: d.pts![i + 1] }]));
  return d.x === undefined || d.z === undefined ? [] : [{ x: d.x, z: d.z }];
}

/** "move" is called a patrol when it goes round and round. */
export const orderName = (kind: string, d: OpforData) => (kind === "move" && d.cycle ? "patrol" : kind);

export interface OpforGroup {
  gid: number;
  garrison: boolean;
  /** Mans a fortification: a group with a callsign, but it stays there. */
  fixed: boolean;
  c: number;
  p: number;
  s: number;
  place: string | null;
  /** Garrison: on which side of the place, 1 = north, clockwise to 8. 0 = at the place itself. */
  side: number;
  /** Garrison: tells those with the same name apart, 0 = the only one. */
  no: number;
  vehicle: boolean;
  /** Which one, as the game calls it. Null on foot, or when the game has no name for it. */
  vehicleName: string | null;
  /** Decides the NATO symbol. */
  type: GroupType;
  /** Its symbol in a vehicle, for a crew that gets in again. */
  rideType: GroupType;
  /** What it is called, a game string key or plain text. */
  name: string | null;
  /** What each of his men is, the fallen too. */
  roles: string[];
  /** Whom he has reported down, null = this game version never says who. */
  fallen: string[] | null;
  men: number | null;
  menAtStart: number | null;
  pos: { x: number; z: number; at: number } | null;
  /** Garrison: where its men were at the first report, [x, z, men, ...]. Losses don't change it. */
  area: number[] | null;
  /** His first report. */
  joinedAt: number;
  /** Last time he was heard at all. */
  heardAt: number;
  /** Last contact, casualty or fire report, and which of them it was. */
  troubleAt: number | null;
  trouble: TroubleKind | null;
  /** The ROE he confirmed. */
  roe: Roe;
  /** Ordered but not confirmed yet. */
  roePending: Roe | null;
  /** Latest movement order, if any. */
  order: OpforOrder | null;
  /** Oldest check-in or SITREP request he hasn't answered. */
  unansweredSince: number | null;
  /** Taken away from the PL by a Game Master, or its last man has joined another squad. */
  gone: boolean;
  /** Which one that is. */
  joined: number | null;
  /** Marked as lost by the PL. A later report brings him back. */
  lost: boolean;
}

export interface OpforContact {
  key: string;
  /** Who spoke about it last. */
  gid: number;
  /** Everybody else who has said that he sees it, latest first. */
  others: number[];
  type: string;
  /** What vehicle it is, as the game calls it. */
  vehicleName: string | null;
  count: number | null;
  x: number;
  z: number;
  err: number;
  at: number;
  dismissed: boolean;
}

export interface OpforStrike {
  seq: number;
  at: number;
  state: "sent" | "acked" | "shot" | "done";
  data: OpforData;
  ackedAt: number | null;
  shotAt: number | null;
  eta: number | null;
}

export interface OpforBattery {
  /** Remaining HE rounds (-1 = unlimited). */
  rounds: number;
  maxRounds: number;
  cooldownMin: number;
  cooldownMax: number;
  circleMin: number;
  circleMax: number;
  lineMin: number;
  lineMax: number;
  /** Epoch ms; active while now < cooldownUntil. */
  cooldownFrom: number;
  cooldownUntil: number;
  /** Latest fire mission, for map overlay and busy state. */
  active: OpforStrike | null;
}

export interface OpforPicture {
  groups: OpforGroup[];
  contacts: OpforContact[];
  byId: Map<number, OpforGroup>;
  /** Fortifications and static weapons of his side, as they were at the start. */
  posts: OpforPost[];
  /** Off-map artillery battery ("Hammer"), null when the mission has none enabled. */
  battery: OpforBattery | null;
  /** Order seq → state, for the log. */
  orderStates: Map<number, OrderState>;
  /** The mission spawns its areas only when players come near: his groups turn up bit by bit. */
  near: boolean;
  /** When the game said so (ms), null = it didn't. */
  nearAt: number | null;
  /** The game closed the net (/opforpl off). */
  closed: boolean;
  /** When it did, null while it is open. */
  closedAt: number | null;
  /** ROE was reset while the PL was disconnected, and he hasn't given an order since. */
  released: boolean;
}

/** Active strike zone shown faintly on the map until Splash (or timeout if Hammer went silent). */
export function activeStrike(b: OpforBattery | null, now: number): OpforStrike | null {
  const s = b?.active;
  if (!s || s.state === "done") return null;
  if (s.state === "sent") return now - s.at < 60_000 ? s : null;
  if (s.state === "acked") return s.ackedAt !== null && now - s.ackedAt < 60_000 ? s : null;
  return s.shotAt !== null && now - s.shotAt < ((s.eta ?? 60) + 15) * 1000 ? s : null;
}

/** Cooldown progress while the battery is reloading, null when ready. */
export function batteryCooldown(b: OpforBattery | null, now: number): { leftMs: number; totalMs: number; ratio: number } | null {
  if (!b || b.cooldownUntil <= now) return null;
  const leftMs = b.cooldownUntil - now;
  const totalMs = Math.max(1000, b.cooldownUntil - b.cooldownFrom);
  return { leftMs, totalMs, ratio: Math.min(1, Math.max(0, leftMs / totalMs)) };
}

/** Hammer is currently acknowledging or calculating a fire mission. Unlocks automatically if silent. */
export function batteryBusy(b: OpforBattery | null, now: number): boolean {
  const s = b?.active;
  if (!s) return false;
  if (s.state === "sent") return now - s.at < 8_000;
  if (s.state === "acked") return s.ackedAt !== null && now - s.ackedAt < 60_000;
  return false;
}

/** Garrisons and the crews of fortifications only answer questions, a crew until he unlocks it. */
export const takesOrders = (g: Pick<OpforGroup, "garrison" | "fixed">) => !g.garrison && !g.fixed;

type RoleCount = { role: string; n: number };

function countRoles(roles: string[]): RoleCount[] {
  const n = new Map<string, number>();
  for (const role of roles) n.set(role, (n.get(role) ?? 0) + 1);
  return [...n].map(([role, count]) => ({ role, n: count })).sort((a, b) => b.n - a.n);
}

/** His men by role, most frequent first: who should still be standing, and whom he has reported down. */
export function kit(g: Pick<OpforGroup, "roles" | "fallen">): { up: RoleCount[]; down: RoleCount[] } {
  const up = [...g.roles];
  for (const role of g.fallen ?? []) {
    const i = up.indexOf(role);
    if (i >= 0) up.splice(i, 1);
  }
  return { up: countRoles(up), down: countRoles(g.fallen ?? []) };
}

const isTask = (k: string): k is OpforOrder["kind"] => k === "regroup" || (TASK_KINDS as readonly string[]).includes(k);
/** One man left on foot, as far as he has said: he can be sent to the closest squad. */
export const canRegroup = (g: OpforGroup) => takesOrders(g) && !g.gone && !g.vehicle && g.men === 1;
const TROUBLE = new Set(["contact", "casualty", "fire", "arty"]);
/** Lines that must not be overlooked in the log and on the map. */
export const isHot = (kind: string) => TROUBLE.has(kind) || kind === "leader";
/** One marker per contact on the net. Mods before 2026-12-30 number them per squad. */
export const contactKey = (e: OpforEntry) => (e.data.nid ? `c:0:${e.data.nid}` : `c:${e.gid}:${e.data.cid ?? 0}`);
/** "Still there": nothing is new, so nothing pops up. */
export const isQuiet = (e: OpforEntry) => e.kind === "contact" && e.data.rep === CONTACT_AGAIN.still;
/** Contact lines (by seq) about something the same leader has reported before. */
export function repeatedContacts(log: OpforEntry[]): Set<number> {
  const known = new Set<string>();
  const again = new Set<number>();
  for (const e of log) {
    if (e.dir !== "net" || e.kind !== "contact" || (e.data.cid === undefined && !e.data.nid)) continue;
    const key = `${e.gid}:${contactKey(e)}`;
    if (known.has(key)) again.add(e.seq);
    known.add(key);
  }
  return again;
}
/** Trouble shows on the map and in the lists this long after the report. */
const TROUBLE_MS = 2 * 60_000;
/** Silence after a radio check that is worth pointing out. */
const UNANSWERED_MS = 3 * 60_000;

/** What he is in right now as far as anybody knows, null when nothing or too long ago. */
export function troubleNow(g: OpforGroup, now: number): TroubleKind | null {
  return !g.lost && !g.gone && g.troubleAt !== null && now - g.troubleAt < TROUBLE_MS ? g.trouble : null;
}

/** Minutes without an answer to a radio check or SITREP request, null while it is too early to say. */
export function silentMinutes(g: OpforGroup, now: number): number | null {
  if (g.lost || g.gone || g.unansweredSince === null) return null;
  const ms = now - g.unansweredSince;
  return ms >= UNANSWERED_MS ? Math.floor(ms / 60_000) : null;
}

export function buildPicture(log: OpforEntry[], marks: OpforMark[]): OpforPicture {
  const byId = new Map<number, OpforGroup>();
  const contacts = new Map<string, OpforContact>();
  const posts: OpforPost[] = [];
  const state: { battery: OpforBattery | null } = { battery: null };
  const orderStates = new Map<number, OrderState>();
  const asked = new Map<number, Map<number, number>>(); // gid → request seq → at
  let closed = false;
  let closedAt: number | null = null;
  let released = false;
  let near = false;
  let nearAt: number | null = null;

  const setOrder = (g: OpforGroup | undefined, seq: number | null, next: OrderState) => {
    if (seq === null) return;
    const now = orderStates.get(seq);
    if (now === undefined || now === "replaced") return;
    orderStates.set(seq, next);
    if (g?.order?.seq === seq) g.order = { ...g.order, state: next };
  };

  for (const e of log) {
    if (e.kind === "msg") continue; // between him and the admins
    const g = byId.get(e.gid);

    if (e.dir === "sys") {
      if (e.kind === "closed") {
        closed = true;
        closedAt = e.at;
      }
      if (e.kind === "released") {
        // Groups keep their last order, only the fire orders are gone.
        released = true;
        for (const it of byId.values()) {
          it.roe = "green";
          it.roePending = null;
        }
      }
      if (e.kind === "gone" && g) g.gone = true;
      continue;
    }

    if (e.dir === "pl") {
      released = false;
      orderStates.set(e.seq, "sent");
      if (e.kind === "strike") {
        if (state.battery) {
          state.battery = {
            ...state.battery,
            active: { seq: e.seq, at: e.at, state: "sent", data: e.data, ackedAt: null, shotAt: null, eta: null },
          };
        }
        continue;
      }
      if (!g) continue;
      if (e.kind === "unlock") {
        g.fixed = false;
        continue;
      }
      if (isTask(e.kind)) {
        if (g.order && (g.order.state === "sent" || g.order.state === "acked")) {
          orderStates.set(g.order.seq, "replaced");
        }
        g.order = { seq: e.seq, at: e.at, kind: e.kind, data: e.data, state: "sent", leg: 0 };
      } else if (e.kind === "sitrep" || e.kind === "checkin") {
        let m = asked.get(e.gid);
        if (!m) asked.set(e.gid, (m = new Map()));
        m.set(e.seq, e.at);
      } else if (e.kind === "roe") {
        g.roePending = (e.data.roe as Roe) ?? null;
      }
      continue;
    }

    if (closed) {
      // A new /opforpl after an "off": the game counts its groups anew, and
      // nobody from before will ever answer again.
      closed = released = near = false;
      closedAt = null;
      byId.clear();
      contacts.clear();
      asked.clear();
      posts.length = 0;
      state.battery = null;
    }
    const d = e.data;
    if (e.kind === "areas") {
      near = d.near === 1;
      nearAt = e.at;
      continue;
    }
    if (e.kind === "posts") {
      posts.push(...readPosts(d.posts));
      continue;
    }
    if (e.kind === "battery") {
      const cd = d.cd ?? 0;
      const prev = state.battery;
      state.battery = {
        rounds: d.rem ?? prev?.rounds ?? 0,
        maxRounds: d.max ?? prev?.maxRounds ?? STRIKE_ROUNDS.max,
        cooldownMin: d.cdMin ?? prev?.cooldownMin ?? 0,
        cooldownMax: d.cdMax ?? prev?.cooldownMax ?? 0,
        circleMin: d.cMin ?? prev?.circleMin ?? STRIKE_CIRCLE.min,
        circleMax: d.cMax ?? prev?.circleMax ?? STRIKE_CIRCLE.max,
        lineMin: d.lMin ?? prev?.lineMin ?? STRIKE_LINE.min,
        lineMax: d.lMax ?? prev?.lineMax ?? STRIKE_LINE.max,
        cooldownFrom: cd > 0 ? e.at : 0,
        cooldownUntil: cd > 0 ? e.at + cd * 1000 : 0,
        active: prev?.active ?? null,
      };
      continue;
    }
    if (e.kind === "strike_ack") {
      setOrder(undefined, e.re, "acked");
      if (state.battery?.active?.seq === e.re) {
        state.battery = {
          ...state.battery,
          active: { ...state.battery.active, state: "acked", ackedAt: e.at },
        };
      }
      continue;
    }
    if (e.kind === "strike_shot") {
      setOrder(undefined, e.re, "acked");
      if (state.battery) {
        const cd = d.cd ?? 0;
        const active =
          state.battery.active?.seq === e.re
            ? { ...state.battery.active, state: "shot" as const, shotAt: e.at, eta: d.eta ?? null }
            : state.battery.active;
        state.battery = {
          ...state.battery,
          rounds: d.rem ?? state.battery.rounds,
          cooldownFrom: cd > 0 ? e.at : state.battery.cooldownFrom,
          cooldownUntil: cd > 0 ? e.at + cd * 1000 : state.battery.cooldownUntil,
          active,
        };
      }
      continue;
    }
    if (e.kind === "strike_splash") {
      setOrder(undefined, e.re, "done");
      if (state.battery) {
        const active =
          state.battery.active?.seq === e.re
            ? { ...state.battery.active, state: "done" as const }
            : state.battery.active;
        state.battery = { ...state.battery, rounds: d.rem ?? state.battery.rounds, active };
      }
      continue;
    }
    if (e.kind === "strike_ready") {
      if (state.battery) {
        state.battery = {
          ...state.battery,
          rounds: d.rem ?? state.battery.rounds,
          cooldownFrom: 0,
          cooldownUntil: 0,
        };
      }
      continue;
    }
    let who = g;
    if (e.kind === "join") {
      who = {
        gid: e.gid,
        garrison: d.gk === "garrison",
        fixed: d.gk !== "garrison" && d.fix === 1,
        c: d.c ?? 2,
        p: d.p ?? 1,
        s: d.s ?? e.gid,
        place: d.place ?? null,
        side: d.side ?? 0,
        no: d.no ?? 0,
        vehicle: d.veh === 1,
        vehicleName: null,
        type: (d.gt as GroupType) ?? (d.veh === 1 ? "veh" : "inf"),
        rideType: d.gt === "arm" ? "arm" : "veh",
        name: d.name ?? null,
        roles: [],
        fallen: null,
        men: d.n ?? null,
        menAtStart: d.n ?? null,
        pos: null,
        area: d.gk === "garrison" ? (d.area ?? null) : null,
        joinedAt: e.at,
        heardAt: e.at,
        troubleAt: null,
        trouble: null,
        roe: "green",
        roePending: null,
        order: null,
        unansweredSince: null,
        gone: false,
        joined: null,
        lost: false,
      };
      byId.set(e.gid, who);
    }
    if (!who) continue; // a report from somebody who never introduced himself

    who.heardAt = e.at;
    if (d.px !== undefined && d.pz !== undefined) who.pos = { x: d.px, z: d.pz, at: e.at };
    if (d.n !== undefined) who.men = d.n;
    if (d.kit) who.roles = d.kit;
    if (d.down) who.fallen = d.down;
    if (d.veh !== undefined) {
      const riding = d.veh === 1;
      if (who.type === "inf" && riding) who.type = who.rideType;
      if (who.type === who.rideType && !riding) who.type = "inf";
      who.vehicle = riding;
      who.vehicleName = riding ? (d.vn ?? null) : null;
    }
    if (d.roe) {
      who.roe = d.roe as Roe;
      if (who.roePending === who.roe) who.roePending = null;
    }
    if (TROUBLE.has(e.kind)) {
      who.troubleAt = e.at;
      who.trouble = e.kind as TroubleKind;
    }
    if (e.kind === "joined") {
      if (d.role && !d.kit) who.roles = [...who.roles, d.role]; // a kit has him already
      const from = d.who === e.gid ? undefined : byId.get(d.who ?? 0);
      if (from) {
        from.gone = true;
        from.joined = e.gid;
        if (from.order?.kind === "regroup") setOrder(from, from.order.seq, "done");
      }
    }
    // Anything he says answers "are you still there?"
    asked.delete(e.gid);

    if (e.kind === "leg" || e.kind === "skip") {
      setOrder(who, e.re, "acked");
      if (who.order && who.order.seq === e.re) who.order = { ...who.order, leg: d.leg ?? 1 };
    } else if (e.kind === "ack" || e.kind === "sitrep" || e.kind === "checkin") {
      setOrder(who, e.re, "acked");
    } else if (e.kind === "refuse") setOrder(who, e.re, "refused");
    else if (e.kind === "arrived" || e.kind === "clear") setOrder(who, e.re, "done");
    else if (e.kind === "stuck") setOrder(who, e.re, "failed");
    else if (e.kind === "contact" && d.x !== undefined && d.z !== undefined) {
      const key = contactKey(e);
      const known = contacts.get(key);
      contacts.set(key, {
        key,
        gid: e.gid,
        others: known ? [known.gid, ...known.others].filter((gid) => gid !== e.gid) : [],
        type: d.ct ?? "inf",
        vehicleName: d.cv ?? null,
        count: d.cn ?? null,
        x: d.x,
        z: d.z,
        err: d.err ?? 0,
        at: e.at,
        dismissed: false,
      });
    }
  }

  for (const [gid, m] of asked) {
    const g = byId.get(gid);
    if (g && m.size > 0) g.unansweredSince = Math.min(...m.values());
  }
  // A mark counts until the next report: a town written off that answers
  // again has to come back on the map.
  for (const m of marks) {
    if (m.key.startsWith("g:")) {
      const g = byId.get(Number(m.key.slice(2)));
      if (g && g.joined === null && m.at >= g.heardAt) g.lost = true;
    } else {
      const c = contacts.get(m.key);
      if (c && m.at >= c.at) c.dismissed = true;
    }
  }

  const groups = [...byId.values()].sort(
    (a, b) => Number(a.garrison) - Number(b.garrison) || a.c - b.c || a.p - b.p || a.s - b.s || a.gid - b.gid,
  );
  return { groups, contacts: [...contacts.values()], byId, posts, battery: state.battery, orderStates, near, nearAt, closed, closedAt, released };
}

/** 1 = just heard, falling to `floor` after `fullMs`. */
export function fade(ageMs: number, fullMs: number, floor: number): number {
  return Math.max(floor, 1 - (Math.max(0, ageMs) / fullMs) * (1 - floor));
}
