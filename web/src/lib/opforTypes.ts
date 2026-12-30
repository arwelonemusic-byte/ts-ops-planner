// Opfor PL shapes shared by the server store (lib/opforNet.ts) and the
// browser. No server-only imports here.
//
// A human commands the enemy AI groups from the browser. The game server
// decides what a group leader noticed, when he reports it and how wrong he
// is; the web only ever receives those reports, never the true state.

/** Orders move a group or change what it does; requests only want an answer. */
export const TASK_KINDS = ["move", "defend", "sd", "withdraw"] as const;
/** Go to nobody's radio: no group (gid 0). "msg" = admins, "strike" = artillery battery Hammer. */
export const NO_GROUP_KINDS = ["msg", "strike"] as const;
/**
 * "regroup": the one man left runs to the closest squad and joins it. He finds the place himself.
 * "unlock": the crew of a fortification is a regular group from now on. Nothing is said on the radio.
 */
export const ORDER_KINDS = [...TASK_KINDS, "regroup", "roe", "sitrep", "checkin", "unlock", ...NO_GROUP_KINDS] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
export type TaskKind = (typeof TASK_KINDS)[number];

export const ROES = ["green", "yellow", "red"] as const;
export type Roe = (typeof ROES)[number];

/** What kind of group it is, for its NATO symbol. */
export const GROUP_TYPES = ["inf", "rec", "at", "mg", "sni", "med", "mor", "veh", "arm"] as const;
export type GroupType = (typeof GROUP_TYPES)[number];

export const DEFEND_RADIUS = { min: 10, max: 150, default: 50 } as const;
/** A defence line, metres from end to end. */
export const DEFEND_LINE = { min: 10, max: 200 } as const;
/** A defence that watches one side covers this many degrees of it. */
export const DEFEND_ARC = 90;
/** Points of a move or patrol. */
export const ROUTE_MAX = 10;
/** Default artillery bounds (the mission's battery report can narrow or widen them). */
export const STRIKE_CIRCLE = { min: 25, max: 200, default: 50 } as const;
export const STRIKE_LINE = { min: 25, max: 400 } as const;
export const STRIKE_ROUNDS = { min: 1, max: 10, default: 5 } as const;

/** What a leader adds to a contact the net knows already. */
export const CONTACT_AGAIN = { confirm: 1, update: 2, still: 3 } as const;

/** Lines a group or garrison leader sends. */
export const REPORT_KINDS = [
  "join", // first report: who and where they are
  "ack", // order understood (re = order)
  "refuse", // order refused (re, reason)
  "arrived", // reached the ordered point (re)
  "leg", // reached a point on the way (re, leg) or walked a whole round (re, lap)
  "skip", // cannot get to a point of the route, leaves it out (re, leg)
  "stuck", // cannot get there (re)
  "clear", // search finished without contact (re)
  "contact", // enemy seen (nid = the contact on the net, rep = what is new about it)
  "casualty",
  "fire", // under fire
  "arty", // under artillery fire
  "sitrep", // answer to a SITREP request (re)
  "checkin", // answer to a check-in (re)
  "leader", // a new leader took over
  "ride", // got out of their vehicle for good (veh 0), or into one (veh 1)
  "msg", // an admin wrote to the PL (text, from), gid 0. Not a soldier, see lib/opforMessages.ts
  "posts", // fortifications and static weapons of his side (gid 0), only for the map
  "joined", // the last man of another squad is with them now (who, role)
  "areas", // when the mission's areas spawn (gid 0, near), not shown in the log
  "battery", // artillery battery capabilities and current pool/cooldown (gid 0), not shown in the log
  "strike_ack", // Hammer: roger, stand by (gid 0, re)
  "strike_shot", // Hammer: rounds complete, ETA (gid 0, re, eta, rem, cd)
  "strike_splash", // Hammer: splash (gid 0, re, rem)
  "strike_ready", // Hammer: cooldown finished, ready for fire missions (gid 0, rem)
] as const;
/**
 * Lines from the game itself, not from a soldier. `released`: the PL was
 * disconnected too long and his fire orders were lifted, `retaken`: he is back.
 */
export const SYS_KINDS = ["gone", "released", "retaken", "closed"] as const;

export type ReportKind = (typeof REPORT_KINDS)[number];
export type SysKind = (typeof SYS_KINDS)[number];

/**
 * Report values. Flat on purpose: the game writes the JSON by hand.
 * Everything here is what the leader SAID, not what is true.
 */
export interface OpforData {
  /** join: "group" | "garrison" */
  gk?: string;
  /** join: kind of group (GROUP_TYPES), infantry or motorized when missing */
  gt?: string;
  /** join: what the group is called, a game string key ("#AR-Group_MGTeam") or plain text */
  name?: string;
  /** join, later only when men came or left: what each man is, the same way ("#AR-Role_Medic"), the dead too */
  kit?: string[];
  /** join: callsign as company, platoon, squad (1-based) */
  c?: number;
  p?: number;
  s?: number;
  /** Place: a game string key ("#AR-MapLocation_Provins") or plain text */
  place?: string;
  /** join of a garrison: on which side of the place, 1 = north, 2 = north-east... 8 = north-west. None = at the place. */
  side?: number;
  /** join of a garrison: from 2 on when others have the same name, from 1 on when there is no place near */
  no?: number;
  /** join: 1 = mans a fortification. Reports like any group, but only answers questions. */
  fix?: number;
  /** join: 1 = there from the start, or in an area that has only now been spawned. It appears on the map without a radio line. */
  start?: number;
  /** areas: 1 = an area only spawns when players come near it */
  near?: number;
  /** Every report of a group (before 2026-12-29 only join and sitrep): 1 = in a vehicle */
  veh?: number;
  /** That vehicle, a string key, several of them or plain text (vehicleName). In a "ride" with veh 0 the one they left. */
  vn?: string;
  /** The leader's own reported position */
  px?: number;
  pz?: number;
  /** join of a garrison: where its men are, flat [x, z, men, ...], one entry per 20 m square */
  area?: number[];
  /** posts: flat [kind, x, z, bearing, ...], see lib/opforPosts.ts */
  posts?: number[];
  /** Men he says he has */
  n?: number;
  /** casualty: men he says he lost */
  lost?: number;
  /** With every n of a group: what the men are he has lost so far, written like kit. Missing before 2026-12-29. */
  down?: string[];
  /** joined: gid of the squad that is no more, and what its last man is */
  who?: number;
  role?: string;
  /** contact: the leader's own number for it */
  cid?: number;
  /**
   * contact: its number on the net, the same for every squad that sees it (since 2026-12-30). The
   * other fields are then what stands on the net, which may be another leader's word.
   */
  nid?: number;
  /** contact with a nid: missing or 0 = new, else CONTACT_AGAIN */
  rep?: number;
  ct?: string; // inf | car | apc | tank
  cv?: string; // what vehicle it is, written like vn
  cn?: number; // how many he thinks they are
  x?: number;
  z?: number;
  err?: number; // metres of uncertainty
  act?: string; // engage | hold
  /** fire: bearing it comes from, -1 = unknown. Defend order: bearing to watch */
  dir?: number;
  /** fire: wrong bearing shouted before self-correction when broken */
  wdir?: number;
  /** refuse: pinned | mounted | broken | cannot | notalone */
  reason?: string;
  /** sitrep: hold | move | defend | search | patrol | fight */
  task?: string;
  /** sitrep: 0 strong, 1 shaken, 2 broken */
  mood?: number;
  /** sitrep: 1 = broken and actively in contact, brush-off without grid/strength */
  busy?: number;
  /** ack of a ROE order, join: current ROE */
  roe?: string;
  /** arrived on a DEFEND order: 0 = he was inside the radius already */
  moved?: number;
  /** Order: defend radius */
  r?: number;
  /**
   * Order, flat [x0, z0, x1, z1, ...]. Move: every point of the route when
   * there are several, x and z are the last one. Defend: the two ends of a
   * line, x and z are its middle and r reaches past its ends.
   */
  pts?: number[];
  /** Move order: 1 = round and round, until the next order */
  cycle?: number;
  /** Move order: 1 = walking, and they stop to fight */
  slow?: number;
  /** leg, skip, stuck: number of the point in the route, from 1 */
  leg?: number;
  /** leg: rounds finished */
  lap?: number;
  /** How he sounds (morale): 0 strong, 1 shaken, 2 broken */
  tone?: number;
  /** Picks one of the wordings */
  v?: number;
  /** msg: what was written, and the admin's name in the game. The page calls all of them GSO (user, 2026-12-29). */
  text?: string;
  from?: string;
  /** artillery battery & strike reports */
  rem?: number; // rounds remaining (-1 = unlimited)
  max?: number; // max rounds per fire mission
  cd?: number; // cooldown seconds remaining / started
  cdMin?: number; // battery cooldown min [s]
  cdMax?: number; // battery cooldown max [s]
  cMin?: number; // circle radius min [m]
  cMax?: number; // circle radius max [m]
  lMin?: number; // line length min [m]
  lMax?: number; // line length max [m]
  eta?: number; // shell flight time [s]
}

export type OpforDir = "pl" | "net" | "sys";

/** One line of the session log: an order, a report or a system line. */
export interface OpforEntry {
  seq: number;
  at: number; // epoch ms, server clock
  dir: OpforDir;
  gid: number; // 0 = nobody in particular
  kind: string;
  re: number | null; // order this answers
  data: OpforData;
}

/** What the PL marked on his own map: "g:<gid>" lost, "c:<gid>:<cid>" dismissed, gid 0 = a contact of the whole net. */
export interface OpforMark {
  key: string;
  at: number;
}
