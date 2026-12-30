import { hasDatabase, sql } from "@/lib/db";
import { messageData, messageText, noteGame, type OpforGame } from "@/lib/opforMessages";
import { hashToken, type ClaimResult } from "@/lib/plNet";
import { POST_FIELDS, POST_KIND_MAX, POSTS_PER_REPORT } from "@/lib/opforPosts";
import {
  DEFEND_LINE,
  DEFEND_RADIUS,
  GROUP_TYPES,
  ORDER_KINDS,
  REPORT_KINDS,
  ROES,
  ROUTE_MAX,
  SYS_KINDS,
  type OpforData,
  type OpforDir,
  type OpforEntry,
  type OpforMark,
  type OrderKind,
} from "@/lib/opforTypes";

// Opfor PL: link between a human commanding the enemy AI (browser) and the
// game server. Same transport as Platoon Net (lib/plNet.ts): the game polls
// POST /api/opfor/<code>/sync, the browser gets Server-Sent Events. Separate
// tables and state, so both seats can be used in one session and nothing
// here can break the Remote PL.
//
// The session is one append-only log of orders, reports and system lines.
// The browser derives groups, contacts and order states from it
// (lib/opforState.ts).

export interface OpforSession {
  code: string;
  plUserId: string | null;
  plName: string | null;
  lastSyncAt: number | null;
}

export type OpforEvent =
  | { type: "entry"; entry: OpforEntry }
  | { type: "mark"; key: string; at: number | null }
  | { type: "seat"; plUserId: string | null }
  | { type: "game"; game: OpforGame };

export interface OpforSyncBody {
  req: number; // echoed, so the game can drop a late answer
  ack: number; // highest order seq the game has stored
  outbox: {
    id: number;
    kind: string;
    gid: number;
    re: number | null;
    t: number | null;
    data: OpforData;
  }[];
  invite: string | null; // fresh one-time token from /opforpl
  admins: number | null; // admins on the server, null from an older mod
}

export interface OpforSyncResult {
  req: number;
  outAck: number; // highest outbox id stored; the game drops those
  plOnline: number; // 1 while the PL has the page open
  inbox: {
    seq: number;
    gid: number;
    kind: string;
    x: number;
    z: number;
    r: number;
    roe: string;
    pts: number[];
    cycle: number;
    slow: number;
    dir: number;
    text: string;
    n: number;
  }[];
}

const INBOX_BATCH = 20;
const OUTBOX_MAX = 100;
const COORD_MAX = 32768;
/** Men of a group whose role is kept. */
const KIT_MAX = 40;
/** Squares of a garrison's area. */
const AREA_MAX = 120;

// ---------------------------------------------------------------------------
// Input cleaning
// ---------------------------------------------------------------------------

function int(v: unknown, min: number, max: number): number | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

const INT_FIELDS: Record<string, [number, number]> = {
  c: [1, 26],
  p: [1, 99],
  s: [1, 99],
  veh: [0, 1],
  fix: [0, 1],
  start: [0, 1],
  near: [0, 1],
  side: [1, 8],
  no: [1, 99],
  px: [0, COORD_MAX],
  pz: [0, COORD_MAX],
  n: [0, 500],
  lost: [0, 500],
  who: [1, 1_000_000],
  cid: [0, 1_000_000],
  nid: [1, 1_000_000],
  rep: [0, 3],
  cn: [0, 500],
  x: [0, COORD_MAX],
  z: [0, COORD_MAX],
  err: [0, 2000],
  dir: [-1, 360],
  wdir: [0, 360],
  mood: [0, 2],
  busy: [0, 1],
  moved: [0, 1],
  leg: [1, ROUTE_MAX],
  lap: [1, 100_000],
  tone: [0, 2],
  v: [0, 1_000_000],
  rem: [-1, 100_000],
  max: [1, 50],
  cd: [0, 7200],
  cdMin: [0, 7200],
  cdMax: [0, 7200],
  cMin: [10, 500],
  cMax: [10, 1000],
  lMin: [10, 500],
  lMax: [10, 2000],
  eta: [1, 600],
};
const WORD_FIELDS: Record<string, readonly string[]> = {
  gk: ["group", "garrison"],
  gt: GROUP_TYPES,
  ct: ["inf", "car", "apc", "tank"],
  act: ["engage", "hold"],
  reason: ["pinned", "mounted", "broken", "cannot", "notalone"],
  task: ["hold", "move", "defend", "search", "patrol", "fight"],
  roe: ROES,
};

/** One line of printable text, undefined when there is none. */
function text(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  return v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) || undefined;
}

/** Keeps known fields only, so a mod mistake can't push the truth to the PL. */
function cleanData(raw: unknown): OpforData {
  const out: Record<string, number | string | string[] | number[]> = {};
  if (!raw || typeof raw !== "object") return {};
  const o = raw as Record<string, unknown>;
  for (const [k, [min, max]] of Object.entries(INT_FIELDS)) {
    const n = int(o[k], min, max);
    if (n !== undefined) out[k] = n;
  }
  for (const [k, words] of Object.entries(WORD_FIELDS)) {
    if (typeof o[k] === "string" && words.includes(o[k])) out[k] = o[k];
  }
  const place = text(o.place, 80);
  if (place) out.place = place;
  const name = text(o.name, 80);
  if (name) out.name = name;
  const role = text(o.role, 60);
  if (role) out.role = role;
  for (const k of ["vn", "cv"]) {
    const vehicle = text(o[k], 200);
    if (vehicle) out[k] = vehicle;
  }
  if (Array.isArray(o.kit)) {
    const kit = o.kit.slice(0, KIT_MAX).flatMap((v) => text(v, 60) ?? []);
    if (kit.length) out.kit = kit;
  }
  // An empty list says something, too: everybody is on his feet.
  if (Array.isArray(o.down)) out.down = o.down.slice(0, KIT_MAX).flatMap((v) => text(v, 60) ?? []);
  if (Array.isArray(o.area)) {
    const area: number[] = [];
    for (let i = 0; i + 2 < o.area.length && i < AREA_MAX * 3; i += 3) {
      const x = int(o.area[i], 0, COORD_MAX);
      const z = int(o.area[i + 1], 0, COORD_MAX);
      const n = int(o.area[i + 2], 1, 500);
      if (x !== undefined && z !== undefined && n !== undefined) area.push(x, z, n);
    }
    if (area.length) out.area = area;
  }
  if (Array.isArray(o.posts)) {
    const posts: number[] = [];
    for (let i = 0; i + POST_FIELDS <= o.posts.length && i < POSTS_PER_REPORT * POST_FIELDS; i += POST_FIELDS) {
      const kind = int(o.posts[i], 1, POST_KIND_MAX);
      const x = int(o.posts[i + 1], 0, COORD_MAX);
      const z = int(o.posts[i + 2], 0, COORD_MAX);
      const dir = int(o.posts[i + 3], -1, 360);
      if (kind !== undefined && x !== undefined && z !== undefined && dir !== undefined) posts.push(kind, x, z, dir);
    }
    if (posts.length) out.posts = posts;
  }
  return out as OpforData;
}

const isSys = (kind: string) => (SYS_KINDS as readonly string[]).includes(kind);
const isReport = (kind: string) => (REPORT_KINDS as readonly string[]).includes(kind);

export function parseOpforSync(raw: unknown): OpforSyncBody | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const outbox: OpforSyncBody["outbox"] = [];
  if (Array.isArray(o.outbox)) {
    for (const m of o.outbox.slice(0, OUTBOX_MAX)) {
      if (!m || typeof m !== "object") continue;
      const r = m as Record<string, unknown>;
      const id = int(r.id, 1, 2_000_000_000);
      if (id === undefined) continue;
      const data = r.kind === "msg" ? messageData(r.data) : cleanData(r.data);
      // An unknown kind is still counted (id), so the game doesn't resend it
      // forever; storeEntry skips it. The same goes for a message without text.
      outbox.push({
        id,
        kind: typeof r.kind !== "string" || (r.kind === "msg" && !data.text) ? "" : r.kind,
        gid: int(r.gid, 0, 1_000_000) ?? 0,
        re: int(r.re, 1, Number.MAX_SAFE_INTEGER) ?? null,
        t: int(r.t, 0, 2_000_000_000) ?? null,
        data,
      });
    }
  }
  outbox.sort((a, b) => a.id - b.id);
  return {
    req: int(o.req, 0, 2_000_000_000) ?? 0,
    ack: int(o.ack, 0, Number.MAX_SAFE_INTEGER) ?? 0,
    outbox,
    invite: typeof o.invite === "string" && o.invite.length >= 8 ? o.invite.slice(0, 128) : null,
    admins: int(o.admins, 0, 1000) ?? null,
  };
}

export interface NewOrder {
  gid: number;
  kind: OrderKind;
  data: OpforData;
}

/** Flat list of points, null when it is not one. */
function points(raw: unknown, max: number): number[] | null {
  if (!Array.isArray(raw) || raw.length < 4 || raw.length > max * 2 || raw.length % 2) return null;
  const out = raw.map((v) => int(v, 0, COORD_MAX));
  return out.includes(undefined) ? null : (out as number[]);
}

/** Validates an order from the browser; a string is the error code. */
export function parseOrder(raw: unknown): NewOrder | string {
  if (!raw || typeof raw !== "object") return "invalid";
  const o = raw as Record<string, unknown>;
  const kind = o.kind as OrderKind;
  if (!ORDER_KINDS.includes(kind)) return "kind";
  if (kind === "msg") {
    const line = messageText(o.text);
    return line ? { gid: 0, kind, data: { text: line } } : "text";
  }
  if (kind === "strike") {
    const rounds = int(o.n, 1, 50);
    if (rounds === undefined) return "rounds";
    const data: OpforData = { n: rounds };
    if (o.pts !== undefined) {
      const pts = points(o.pts, 2);
      if (!pts) return "position";
      const [x0, z0, x1, z1] = pts;
      const length = Math.hypot(x1 - x0, z1 - z0);
      if (length < 10 - 1 || length > 2000 + 1) return "length";
      data.pts = pts;
      data.x = x0;
      data.z = z0;
      data.r = Math.round(length);
      data.dir = (Math.round((Math.atan2(x1 - x0, z1 - z0) * 180) / Math.PI) + 360) % 360;
    } else {
      data.x = int(o.x, 0, COORD_MAX);
      data.z = int(o.z, 0, COORD_MAX);
      if (data.x === undefined || data.z === undefined) return "position";
      const r = int(o.r, 10, 1000);
      if (r === undefined) return "radius";
      data.r = r;
    }
    return { gid: 0, kind, data };
  }
  const gid = int(o.gid, 1, 1_000_000);
  if (gid === undefined) return "group";
  const data: OpforData = {};
  if (kind === "move" && o.pts !== undefined) {
    const pts = points(o.pts, ROUTE_MAX);
    if (!pts) return "position";
    data.pts = pts;
    [data.x, data.z] = pts.slice(-2);
    if (o.cycle === 1) data.cycle = 1;
  } else if (kind === "defend" && o.pts !== undefined) {
    const pts = points(o.pts, 2);
    if (!pts) return "position";
    const [x0, z0, x1, z1] = pts;
    const length = Math.hypot(x1 - x0, z1 - z0);
    if (length < DEFEND_LINE.min - 1 || length > DEFEND_LINE.max + 1) return "length";
    data.pts = pts;
    data.x = Math.round((x0 + x1) / 2);
    data.z = Math.round((z0 + z1) / 2);
    data.r = Math.round(length / 2) + 15;
  } else if (kind === "move" || kind === "defend" || kind === "sd" || kind === "withdraw") {
    data.x = int(o.x, 0, COORD_MAX);
    data.z = int(o.z, 0, COORD_MAX);
    if (data.x === undefined || data.z === undefined) return "position";
  }
  if (kind === "move" && o.slow === 1) data.slow = 1;
  if (kind === "defend") {
    data.dir = int(o.dir, 0, 360);
    if (data.dir === undefined) {
      if (data.pts) return "direction"; // a line has a front
      delete data.dir;
    }
  }
  if (kind === "defend" && !data.pts) {
    const r = int(o.r, 0, 10_000) ?? DEFEND_RADIUS.default;
    data.r = Math.min(DEFEND_RADIUS.max, Math.max(DEFEND_RADIUS.min, r));
  }
  if (kind === "roe") {
    if (!(ROES as readonly unknown[]).includes(o.roe)) return "roe";
    data.roe = o.roe as string;
  }
  return { gid, kind, data };
}

export function isMarkKey(v: unknown): v is string {
  return typeof v === "string" && /^(g:\d{1,7}|c:\d{1,7}:\d{1,7})$/.test(v);
}

function toInbox(e: { seq: number; gid: number; kind: string; data: OpforData }) {
  // Every field is always present: the game's JSON reader is a fixed struct.
  return {
    seq: e.seq,
    gid: e.gid,
    kind: e.kind,
    x: e.data.x ?? 0,
    z: e.data.z ?? 0,
    r: e.data.r ?? 0,
    roe: e.data.roe ?? "",
    pts: e.data.pts ?? [],
    cycle: e.data.cycle ?? 0,
    slow: e.data.slow ?? 0,
    dir: e.data.dir ?? -1,
    text: e.data.text ?? "",
    n: e.data.n ?? 0,
  };
}

// ---------------------------------------------------------------------------
// In-process state (survives `next dev` hot reloads on globalThis)
// ---------------------------------------------------------------------------

interface MemSession extends OpforSession {
  inviteHash: string | null;
  outAck: number;
  log: OpforEntry[];
  marks: Map<string, number>;
}

interface OpforGlobal {
  listeners: Map<string, Set<(e: OpforEvent) => void>>;
  mem: Map<string, MemSession>;
  memSeq: number;
  budget: Map<string, { left: number; at: number }>;
}

const g = globalThis as unknown as { __tsOpforNet?: OpforGlobal };
const state: OpforGlobal = (g.__tsOpforNet ??= {
  listeners: new Map(),
  mem: new Map(),
  memSeq: 0,
  budget: new Map(),
});

/** Only the seat holder's page subscribes, so a listener also means "online". */
export function subscribeOpfor(code: string, fn: (e: OpforEvent) => void): () => void {
  let set = state.listeners.get(code);
  if (!set) {
    set = new Set();
    state.listeners.set(code, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0 && state.listeners.get(code) === set) state.listeners.delete(code);
  };
}

const isOnline = (code: string) => (state.listeners.has(code) ? 1 : 0);

function emit(code: string, e: OpforEvent) {
  for (const fn of [...(state.listeners.get(code) ?? [])]) {
    try {
      fn(e);
    } catch {
      // A broken stream must not stop the others.
    }
  }
}

const ORDER_BURST = 10;
const ORDERS_PER_SEC = 3;

/** Quick hotkeys may send 10 orders at once; a script or a stuck key runs dry. */
export function takeOrderSlot(code: string): boolean {
  const now = Date.now();
  const b = state.budget.get(code) ?? { left: ORDER_BURST, at: now };
  const left = Math.min(ORDER_BURST, b.left + ((now - b.at) / 1000) * ORDERS_PER_SEC);
  state.budget.set(code, { left: left >= 1 ? left - 1 : left, at: now });
  return left >= 1;
}

// ---------------------------------------------------------------------------
// PostgreSQL backend
// ---------------------------------------------------------------------------

let schemaInit: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
  if (!schemaInit) {
    schemaInit = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS opfor_sessions (
          code         TEXT PRIMARY KEY,
          invite_hash  TEXT,
          pl_user_id   TEXT,
          pl_name      TEXT,
          claimed_at   TIMESTAMPTZ,
          last_sync_at TIMESTAMPTZ,
          out_ack      INTEGER NOT NULL DEFAULT 0
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS opfor_log (
          code    TEXT NOT NULL,
          seq     BIGSERIAL,
          at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          t       INTEGER,
          dir     TEXT NOT NULL,
          gid     INTEGER NOT NULL DEFAULT 0,
          kind    TEXT NOT NULL,
          re      BIGINT,
          data    JSONB NOT NULL DEFAULT '{}'::jsonb,
          game_id INTEGER,
          PRIMARY KEY (code, seq)
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS opfor_marks (
          code TEXT NOT NULL,
          key  TEXT NOT NULL,
          at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (code, key)
        )
      `;
    })().catch((e) => {
      schemaInit = null;
      throw e;
    });
  }
  return schemaInit;
}

type LogRow = {
  seq: string | number;
  at: Date | string;
  dir: string;
  gid: number;
  kind: string;
  re: string | number | null;
  data: OpforData;
};
type SessionRow = {
  code: string;
  invite_hash: string | null;
  pl_user_id: string | null;
  pl_name: string | null;
  last_sync_at: Date | string | null;
  out_ack: number;
};

const ms = (d: Date | string) => new Date(d).getTime();

function rowToEntry(r: LogRow): OpforEntry {
  return {
    seq: Number(r.seq),
    at: ms(r.at),
    dir: r.dir as OpforDir,
    gid: r.gid,
    kind: r.kind,
    re: r.re === null ? null : Number(r.re),
    data: r.data ?? {},
  };
}

async function dbSync(code: string, body: OpforSyncBody): Promise<OpforSyncResult> {
  await ensureSchema();
  const events: OpforEvent[] = [];
  const result = await sql.begin(async (tx) => {
    // Row lock: two overlapping polls must not both store the same outbox.
    await tx`INSERT INTO opfor_sessions (code) VALUES (${code}) ON CONFLICT (code) DO NOTHING`;
    const [sess] = await tx<SessionRow[]>`
      SELECT * FROM opfor_sessions WHERE code = ${code} FOR UPDATE
    `;
    let outAck = sess.out_ack;
    for (const m of body.outbox) {
      if (m.id <= outAck) continue;
      outAck = m.id;
      if (!isReport(m.kind) && !isSys(m.kind)) continue;
      const [row] = await tx<LogRow[]>`
        INSERT INTO opfor_log (code, t, dir, gid, kind, re, data, game_id)
        VALUES (${code}, ${m.t}, ${isSys(m.kind) ? "sys" : "net"}, ${m.gid}, ${m.kind}, ${m.re},
                ${tx.json(m.data as never)}::jsonb, ${m.id})
        RETURNING *
      `;
      events.push({ type: "entry", entry: rowToEntry(row) });
    }

    const inviteHash = body.invite ? hashToken(body.invite) : null;
    if (inviteHash !== null && inviteHash !== sess.invite_hash) {
      // A fresh /opforpl frees the seat for whoever gets the new link.
      await tx`
        UPDATE opfor_sessions
        SET invite_hash = ${inviteHash}, pl_user_id = NULL, pl_name = NULL, claimed_at = NULL
        WHERE code = ${code}
      `;
      events.push({ type: "seat", plUserId: null });
    }
    await tx`
      UPDATE opfor_sessions SET last_sync_at = NOW(), out_ack = ${outAck} WHERE code = ${code}
    `;
    const orders = await tx<LogRow[]>`
      SELECT * FROM opfor_log
      WHERE code = ${code} AND dir = 'pl' AND seq > ${body.ack}
      ORDER BY seq LIMIT ${INBOX_BATCH}
    `;
    return { outAck, inbox: orders.map((r) => toInbox(rowToEntry(r))) };
  });
  for (const e of events) emit(code, e);
  return { req: body.req, plOnline: isOnline(code), ...result };
}

// ---------------------------------------------------------------------------
// In-memory backend (dev without DATABASE_URL)
// ---------------------------------------------------------------------------

function memSession(code: string, create: boolean): MemSession | null {
  let s = state.mem.get(code);
  if (!s && create) {
    s = {
      code,
      plUserId: null,
      plName: null,
      lastSyncAt: null,
      inviteHash: null,
      outAck: 0,
      log: [],
      marks: new Map(),
    };
    state.mem.set(code, s);
  }
  return s ?? null;
}

function memSync(code: string, body: OpforSyncBody): OpforSyncResult {
  const s = memSession(code, true)!;
  for (const m of body.outbox) {
    if (m.id <= s.outAck) continue;
    s.outAck = m.id;
    if (!isReport(m.kind) && !isSys(m.kind)) continue;
    const entry: OpforEntry = {
      seq: ++state.memSeq,
      at: Date.now(),
      dir: isSys(m.kind) ? "sys" : "net",
      gid: m.gid,
      kind: m.kind,
      re: m.re,
      data: m.data,
    };
    s.log.push(entry);
    emit(code, { type: "entry", entry });
  }
  if (body.invite) {
    const h = hashToken(body.invite);
    if (h !== s.inviteHash) {
      s.inviteHash = h;
      s.plUserId = null;
      s.plName = null;
      emit(code, { type: "seat", plUserId: null });
    }
  }
  s.lastSyncAt = Date.now();
  return {
    req: body.req,
    outAck: s.outAck,
    plOnline: isOnline(code),
    inbox: s.log
      .filter((e) => e.dir === "pl" && e.seq > body.ack)
      .slice(0, INBOX_BATCH)
      .map(toInbox),
  };
}

// ---------------------------------------------------------------------------
// Public API (backend chosen once)
// ---------------------------------------------------------------------------

export async function syncOpfor(code: string, body: OpforSyncBody): Promise<OpforSyncResult> {
  const result = hasDatabase ? await dbSync(code, body) : memSync(code, body);
  const game = noteGame(code, body.ack, body.admins);
  if (game) emit(code, { type: "game", game });
  return result;
}

export async function getOpforSession(code: string): Promise<OpforSession | null> {
  if (!hasDatabase) {
    const s = memSession(code, false);
    return s
      ? { code, plUserId: s.plUserId, plName: s.plName, lastSyncAt: s.lastSyncAt }
      : null;
  }
  await ensureSchema();
  const [r] = await sql<SessionRow[]>`SELECT * FROM opfor_sessions WHERE code = ${code}`;
  if (!r) return null;
  return {
    code,
    plUserId: r.pl_user_id,
    plName: r.pl_name,
    lastSyncAt: r.last_sync_at ? ms(r.last_sync_at) : null,
  };
}

/** Same rules as the Remote PL seat (claimSeat in lib/plNet.ts). */
export async function claimOpforSeat(
  code: string,
  token: string | null,
  user: { id: string; name: string },
): Promise<ClaimResult> {
  const tokenHash = token ? hashToken(token) : null;
  let outcome: ClaimResult;
  if (!hasDatabase) {
    const s = memSession(code, false);
    if (!s) return "no_session";
    if (s.plUserId === user.id) return "ok";
    if (s.plUserId) return "taken";
    if (!tokenHash || tokenHash !== s.inviteHash) return "invalid";
    s.plUserId = user.id;
    s.plName = user.name;
    outcome = "ok";
  } else {
    await ensureSchema();
    outcome = await sql.begin(async (tx): Promise<ClaimResult> => {
      const [s] = await tx<SessionRow[]>`
        SELECT * FROM opfor_sessions WHERE code = ${code} FOR UPDATE
      `;
      if (!s) return "no_session";
      if (s.pl_user_id === user.id) return "ok";
      if (s.pl_user_id) return "taken";
      if (!tokenHash || tokenHash !== s.invite_hash) return "invalid";
      // invite_hash stays: the seat is taken, so the token is worthless, and
      // a repeated upload of the same invite must not free the seat again.
      await tx`
        UPDATE opfor_sessions
        SET pl_user_id = ${user.id}, pl_name = ${user.name}, claimed_at = NOW()
        WHERE code = ${code}
      `;
      return "ok";
    });
  }
  if (outcome === "ok") emit(code, { type: "seat", plUserId: user.id });
  return outcome;
}

export async function listOpforLog(code: string): Promise<OpforEntry[]> {
  if (!hasDatabase) return [...(memSession(code, false)?.log ?? [])];
  await ensureSchema();
  const rows = await sql<LogRow[]>`SELECT * FROM opfor_log WHERE code = ${code} ORDER BY seq`;
  return rows.map(rowToEntry);
}

/**
 * Has this group ever reported? The PL can only talk to groups he knows.
 * Garrisons and the crews of fortifications only answer questions, a crew
 * until he unlocks it.
 */
export async function isKnownGroup(code: string, gid: number): Promise<"group" | "crew" | "garrison" | null> {
  let join: OpforData | undefined;
  let unlocked = false;
  if (!hasDatabase) {
    const log = memSession(code, false)?.log.filter((e) => e.gid === gid) ?? [];
    join = log.find((e) => e.kind === "join")?.data;
    unlocked = log.some((e) => e.kind === "unlock");
  } else {
    await ensureSchema();
    const rows = await sql<{ kind: string; data: OpforData }[]>`
      SELECT kind, data FROM opfor_log WHERE code = ${code} AND kind IN ('join', 'unlock') AND gid = ${gid} ORDER BY seq
    `;
    join = rows.find((r) => r.kind === "join")?.data;
    unlocked = rows.some((r) => r.kind === "unlock");
  }
  if (join?.gk === "garrison") return "garrison";
  if (join?.gk !== "group") return null;
  return join.fix === 1 && !unlocked ? "crew" : "group";
}

export async function insertOrder(code: string, o: NewOrder): Promise<OpforEntry> {
  let entry: OpforEntry;
  if (!hasDatabase) {
    entry = {
      seq: ++state.memSeq,
      at: Date.now(),
      dir: "pl",
      gid: o.gid,
      kind: o.kind,
      re: null,
      data: o.data,
    };
    memSession(code, true)!.log.push(entry);
  } else {
    await ensureSchema();
    const [row] = await sql<LogRow[]>`
      INSERT INTO opfor_log (code, dir, gid, kind, data)
      VALUES (${code}, 'pl', ${o.gid}, ${o.kind}, ${sql.json(o.data as never)}::jsonb)
      RETURNING *
    `;
    entry = rowToEntry(row);
  }
  emit(code, { type: "entry", entry });
  return entry;
}

export async function listMarks(code: string): Promise<OpforMark[]> {
  if (!hasDatabase) {
    return [...(memSession(code, false)?.marks ?? [])].map(([key, at]) => ({ key, at }));
  }
  await ensureSchema();
  const rows = await sql<{ key: string; at: Date | string }[]>`
    SELECT key, at FROM opfor_marks WHERE code = ${code}
  `;
  return rows.map((r) => ({ key: r.key, at: ms(r.at) }));
}

/** on = false takes the mark off again. */
export async function setMark(code: string, key: string, on: boolean): Promise<void> {
  let at: number | null = null;
  if (!hasDatabase) {
    const marks = memSession(code, true)!.marks;
    if (on) marks.set(key, (at = Date.now()));
    else marks.delete(key);
  } else {
    await ensureSchema();
    if (on) {
      const [r] = await sql<{ at: Date | string }[]>`
        INSERT INTO opfor_marks (code, key) VALUES (${code}, ${key})
        ON CONFLICT (code, key) DO UPDATE SET at = NOW()
        RETURNING at
      `;
      at = ms(r.at);
    } else {
      await sql`DELETE FROM opfor_marks WHERE code = ${code} AND key = ${key}`;
    }
  }
  emit(code, { type: "mark", key, at });
}
