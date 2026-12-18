import { createHash } from "node:crypto";
import { hasDatabase, sql } from "@/lib/db";
import { PL_BODY_MAX, type PlDir, type PlKind, type PlMessage, type PlSquad } from "@/lib/plTypes";

// Platoon Net: text link between a remote platoon leader (browser) and the
// squad leaders in a running game. The game server has HTTP only, so it
// polls POST /api/pl/<code>/sync; the browser gets Server-Sent Events.
// <code> is the session's replay code (minted by the TS Replay recorder).
//
// The store has two backends: PostgreSQL, and an in-memory one for a dev
// machine without DATABASE_URL (same idea as lib/devPlans.ts). Live fan-out
// to open SSE streams is in-process: the app is one long-lived `next start`.

export { PL_BODY_MAX, PL_KINDS } from "@/lib/plTypes";
export type { PlDir, PlKind, PlMessage, PlSquad } from "@/lib/plTypes";

export interface PlSession {
  code: string;
  plUserId: string | null;
  plName: string | null;
  hasInvite: boolean;
  lastSyncAt: number | null;
  roster: PlSquad[];
}

export type PlEvent =
  | { type: "msg"; msg: PlMessage }
  | { type: "update"; seq: number; delivered: boolean; ackedAt: number | null }
  | { type: "roster"; roster: PlSquad[] }
  | { type: "seat"; plUserId: string | null };

/** What the game server posts on every poll. */
export interface PlSyncBody {
  ack: number; // highest PL seq the game has received
  outbox: { id: number; dir: PlDir; kind: string; squad: string; author: string; body: string }[];
  acks: number[]; // PL seqs a squad leader dismissed
  roster: PlSquad[] | null;
  invite: string | null; // fresh one-time token from /remotepl
}

export interface PlSyncResult {
  outAck: number; // highest outbox id stored; the game drops those
  inbox: { seq: number; squad: string; kind: string; author: string; body: string }[];
}

const INBOX_BATCH = 20;

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function cleanBody(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // One line, no control characters: the in-game widget is single-paragraph.
  // The game cuts long text by bytes, which can split a character: drop the
  // replacement characters that leaves at the end.
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\uFFFD+$/, "")
    .trim()
    .slice(0, PL_BODY_MAX);
}

function cleanRoster(raw: unknown): PlSquad[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PlSquad[] = [];
  for (const r of raw.slice(0, 32)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim().slice(0, 40) : "";
    if (!name) continue;
    out.push({
      id: Number.isFinite(Number(o.id)) ? Number(o.id) : out.length,
      name,
      leader: typeof o.leader === "string" ? o.leader.slice(0, 64) : "",
    });
  }
  return out;
}

export function parseSyncBody(raw: unknown): PlSyncBody | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const outbox: PlSyncBody["outbox"] = [];
  if (Array.isArray(o.outbox)) {
    for (const m of o.outbox.slice(0, 100)) {
      if (!m || typeof m !== "object") continue;
      const r = m as Record<string, unknown>;
      const id = Number(r.id);
      const body = cleanBody(r.body);
      if (!Number.isInteger(id) || id <= 0 || !body) continue;
      outbox.push({
        id,
        dir: r.dir === "sys" ? "sys" : "sl",
        // "leader" = a squad got a new leader (author = player, squad = squad);
        // the page words that line itself. Anything else is plain text.
        kind: r.kind === "leader" ? "leader" : "text",
        squad: typeof r.squad === "string" ? r.squad.trim().slice(0, 40) : "",
        author: typeof r.author === "string" ? r.author.slice(0, 64) : "",
        body,
      });
    }
  }
  outbox.sort((a, b) => a.id - b.id);
  const acks = Array.isArray(o.acks)
    ? o.acks.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 100)
    : [];
  const ack = Number(o.ack);
  return {
    ack: Number.isInteger(ack) && ack > 0 ? ack : 0,
    outbox,
    acks,
    roster: cleanRoster(o.roster),
    invite: typeof o.invite === "string" && o.invite.length >= 8 ? o.invite.slice(0, 128) : null,
  };
}

// ---------------------------------------------------------------------------
// In-process state: SSE listeners (both backends) and the dev store.
// Kept on globalThis so `next dev` hot reloads don't drop it.
// ---------------------------------------------------------------------------

interface MemSession extends PlSession {
  inviteHash: string | null;
  outAck: number;
  messages: PlMessage[];
}

interface PlGlobal {
  listeners: Map<string, Set<(e: PlEvent) => void>>;
  mem: Map<string, MemSession>;
  memSeq: number;
  lastSend: Map<string, number>;
}

const g = globalThis as unknown as { __tsPlNet?: PlGlobal };
const state: PlGlobal = (g.__tsPlNet ??= {
  listeners: new Map(),
  mem: new Map(),
  memSeq: 0,
  lastSend: new Map(),
});

export function subscribe(code: string, fn: (e: PlEvent) => void): () => void {
  let set = state.listeners.get(code);
  if (!set) {
    set = new Set();
    state.listeners.set(code, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0) state.listeners.delete(code);
  };
}

function emit(code: string, e: PlEvent) {
  const set = state.listeners.get(code);
  if (!set) return;
  for (const fn of set) {
    try {
      fn(e);
    } catch {
      // A broken stream must not stop the others.
    }
  }
}

/** true when this sender may post now (1 message / second per session). */
export function takeSendSlot(code: string): boolean {
  const now = Date.now();
  if (now - (state.lastSend.get(code) ?? 0) < 1000) return false;
  state.lastSend.set(code, now);
  return true;
}

// ---------------------------------------------------------------------------
// PostgreSQL backend
// ---------------------------------------------------------------------------

let schemaInit: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
  if (!schemaInit) {
    schemaInit = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS pl_sessions (
          code         TEXT PRIMARY KEY,
          invite_hash  TEXT,
          pl_user_id   TEXT,
          pl_name      TEXT,
          claimed_at   TIMESTAMPTZ,
          last_sync_at TIMESTAMPTZ,
          out_ack      INTEGER NOT NULL DEFAULT 0,
          roster       JSONB NOT NULL DEFAULT '[]'::jsonb
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS pl_messages (
          code      TEXT NOT NULL,
          seq       BIGSERIAL,
          at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          dir       TEXT NOT NULL,
          squad     TEXT,
          author    TEXT NOT NULL DEFAULT '',
          kind      TEXT NOT NULL DEFAULT 'text',
          body      TEXT NOT NULL,
          game_id   INTEGER,
          delivered BOOLEAN NOT NULL DEFAULT FALSE,
          acked_at  TIMESTAMPTZ,
          PRIMARY KEY (code, seq)
        )
      `;
    })().catch((e) => {
      schemaInit = null;
      throw e;
    });
  }
  return schemaInit;
}

type MsgRow = {
  seq: string | number;
  at: Date | string;
  dir: string;
  squad: string | null;
  author: string;
  kind: string;
  body: string;
  delivered: boolean;
  acked_at: Date | string | null;
};

function rowToMsg(r: MsgRow): PlMessage {
  return {
    seq: Number(r.seq),
    at: new Date(r.at).getTime(),
    dir: r.dir as PlDir,
    squad: r.squad,
    author: r.author,
    kind: r.kind,
    body: r.body,
    delivered: r.delivered,
    ackedAt: r.acked_at ? new Date(r.acked_at).getTime() : null,
  };
}

type SessionRow = {
  code: string;
  invite_hash: string | null;
  pl_user_id: string | null;
  pl_name: string | null;
  last_sync_at: Date | string | null;
  out_ack: number;
  roster: PlSquad[];
};

function rowToSession(r: SessionRow): PlSession {
  return {
    code: r.code,
    plUserId: r.pl_user_id,
    plName: r.pl_name,
    hasInvite: !!r.invite_hash,
    lastSyncAt: r.last_sync_at ? new Date(r.last_sync_at).getTime() : null,
    roster: Array.isArray(r.roster) ? r.roster : [],
  };
}

async function dbSync(code: string, body: PlSyncBody): Promise<PlSyncResult> {
  await ensureSchema();
  const events: PlEvent[] = [];
  const result = await sql.begin(async (tx) => {
    // Row lock: two overlapping polls must not both store the same outbox.
    await tx`INSERT INTO pl_sessions (code) VALUES (${code}) ON CONFLICT (code) DO NOTHING`;
    const [sess] = await tx<SessionRow[]>`
      SELECT * FROM pl_sessions WHERE code = ${code} FOR UPDATE
    `;

    let outAck = sess.out_ack;
    for (const m of body.outbox) {
      if (m.id <= outAck) continue;
      const [row] = await tx<MsgRow[]>`
        INSERT INTO pl_messages (code, dir, squad, author, kind, body, game_id, delivered)
        VALUES (${code}, ${m.dir}, ${m.squad || null}, ${m.author}, ${m.kind}, ${m.body}, ${m.id}, TRUE)
        RETURNING *
      `;
      events.push({ type: "msg", msg: rowToMsg(row) });
      outAck = m.id;
    }

    if (body.ack > 0) {
      const rows = await tx<MsgRow[]>`
        UPDATE pl_messages SET delivered = TRUE
        WHERE code = ${code} AND dir = 'pl' AND seq <= ${body.ack} AND NOT delivered
        RETURNING *
      `;
      for (const r of rows) {
        const m = rowToMsg(r);
        events.push({ type: "update", seq: m.seq, delivered: true, ackedAt: m.ackedAt });
      }
    }
    if (body.acks.length > 0) {
      const rows = await tx<MsgRow[]>`
        UPDATE pl_messages SET acked_at = NOW(), delivered = TRUE
        WHERE code = ${code} AND dir = 'pl' AND seq IN ${tx(body.acks)} AND acked_at IS NULL
        RETURNING *
      `;
      for (const r of rows) {
        const m = rowToMsg(r);
        events.push({ type: "update", seq: m.seq, delivered: true, ackedAt: m.ackedAt });
      }
    }

    const rosterChanged =
      body.roster !== null && JSON.stringify(body.roster) !== JSON.stringify(sess.roster);
    const roster = rosterChanged ? body.roster! : sess.roster;
    if (rosterChanged) events.push({ type: "roster", roster });

    const inviteHash = body.invite ? hashToken(body.invite) : null;
    const newInvite = inviteHash !== null && inviteHash !== sess.invite_hash;
    if (newInvite) {
      // A fresh /remotepl frees the seat for whoever gets the new link.
      await tx`
        UPDATE pl_sessions
        SET invite_hash = ${inviteHash}, pl_user_id = NULL, pl_name = NULL, claimed_at = NULL
        WHERE code = ${code}
      `;
      events.push({ type: "seat", plUserId: null });
    }
    await tx`
      UPDATE pl_sessions
      SET last_sync_at = NOW(), out_ack = ${outAck}, roster = ${tx.json(roster as never)}::jsonb
      WHERE code = ${code}
    `;

    const inboxRows = await tx<MsgRow[]>`
      SELECT * FROM pl_messages
      WHERE code = ${code} AND dir = 'pl' AND seq > ${body.ack}
      ORDER BY seq LIMIT ${INBOX_BATCH}
    `;
    return {
      outAck,
      inbox: inboxRows.map((r) => ({
        seq: Number(r.seq),
        squad: r.squad ?? "",
        kind: r.kind,
        author: r.author,
        body: r.body,
      })),
    };
  });
  for (const e of events) emit(code, e);
  return result;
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
      hasInvite: false,
      lastSyncAt: null,
      roster: [],
      inviteHash: null,
      outAck: 0,
      messages: [],
    };
    state.mem.set(code, s);
  }
  return s ?? null;
}

function memSync(code: string, body: PlSyncBody): PlSyncResult {
  const s = memSession(code, true)!;
  for (const m of body.outbox) {
    if (m.id <= s.outAck) continue;
    const msg: PlMessage = {
      seq: ++state.memSeq,
      at: Date.now(),
      dir: m.dir,
      squad: m.squad || null,
      author: m.author,
      kind: m.kind,
      body: m.body,
      delivered: true,
      ackedAt: null,
    };
    s.messages.push(msg);
    s.outAck = m.id;
    emit(code, { type: "msg", msg });
  }
  for (const m of s.messages) {
    if (m.dir !== "pl") continue;
    const ackNow = body.acks.includes(m.seq) && m.ackedAt === null;
    const deliverNow = !m.delivered && (m.seq <= body.ack || ackNow);
    if (!ackNow && !deliverNow) continue;
    m.delivered = true;
    if (ackNow) m.ackedAt = Date.now();
    emit(code, { type: "update", seq: m.seq, delivered: true, ackedAt: m.ackedAt });
  }
  if (body.roster !== null && JSON.stringify(body.roster) !== JSON.stringify(s.roster)) {
    s.roster = body.roster;
    emit(code, { type: "roster", roster: s.roster });
  }
  if (body.invite) {
    const h = hashToken(body.invite);
    if (h !== s.inviteHash) {
      s.inviteHash = h;
      s.hasInvite = true;
      s.plUserId = null;
      s.plName = null;
      emit(code, { type: "seat", plUserId: null });
    }
  }
  s.lastSyncAt = Date.now();
  return {
    outAck: s.outAck,
    inbox: s.messages
      .filter((m) => m.dir === "pl" && m.seq > body.ack)
      .slice(0, INBOX_BATCH)
      .map((m) => ({
        seq: m.seq,
        squad: m.squad ?? "",
        kind: m.kind,
        author: m.author,
        body: m.body,
      })),
  };
}

// ---------------------------------------------------------------------------
// Public API (backend chosen once)
// ---------------------------------------------------------------------------

export async function syncFromGame(code: string, body: PlSyncBody): Promise<PlSyncResult> {
  return hasDatabase ? dbSync(code, body) : memSync(code, body);
}

export async function getSession(code: string): Promise<PlSession | null> {
  if (!hasDatabase) {
    const s = memSession(code, false);
    return s ? { ...s } : null;
  }
  await ensureSchema();
  const rows = await sql<SessionRow[]>`SELECT * FROM pl_sessions WHERE code = ${code}`;
  return rows.length ? rowToSession(rows[0]) : null;
}

export type ClaimResult = "ok" | "no_session" | "invalid" | "taken";

/**
 * Bind the PL seat to a signed-in user. The seat holder gets back in without
 * a token; anyone else needs the unused one-time token from /remotepl.
 */
export async function claimSeat(
  code: string,
  token: string | null,
  user: { id: string; name: string },
): Promise<ClaimResult> {
  const tokenHash = token ? hashToken(token) : null;
  if (!hasDatabase) {
    const s = memSession(code, false);
    if (!s) return "no_session";
    if (s.plUserId === user.id) return "ok";
    if (s.plUserId) return "taken";
    if (!tokenHash || tokenHash !== s.inviteHash) return "invalid";
    s.plUserId = user.id;
    s.plName = user.name;
    s.inviteHash = null;
    s.hasInvite = false;
    emit(code, { type: "seat", plUserId: user.id });
    return "ok";
  }
  await ensureSchema();
  const outcome = await sql.begin(async (tx): Promise<ClaimResult> => {
    const rows = await tx<SessionRow[]>`
      SELECT * FROM pl_sessions WHERE code = ${code} FOR UPDATE
    `;
    if (!rows.length) return "no_session";
    const s = rows[0];
    if (s.pl_user_id === user.id) return "ok";
    if (s.pl_user_id) return "taken";
    if (!tokenHash || tokenHash !== s.invite_hash) return "invalid";
    await tx`
      UPDATE pl_sessions
      SET pl_user_id = ${user.id}, pl_name = ${user.name}, claimed_at = NOW(), invite_hash = NULL
      WHERE code = ${code}
    `;
    return "ok";
  });
  if (outcome === "ok") emit(code, { type: "seat", plUserId: user.id });
  return outcome;
}

export async function listMessages(code: string): Promise<PlMessage[]> {
  if (!hasDatabase) return [...(memSession(code, false)?.messages ?? [])];
  await ensureSchema();
  const rows = await sql<MsgRow[]>`
    SELECT * FROM pl_messages WHERE code = ${code} ORDER BY seq
  `;
  return rows.map(rowToMsg);
}

export async function insertPlMessage(
  code: string,
  m: { squad: string | null; kind: PlKind; body: string; author: string },
): Promise<PlMessage> {
  let msg: PlMessage;
  if (!hasDatabase) {
    msg = {
      seq: ++state.memSeq,
      at: Date.now(),
      dir: "pl",
      squad: m.squad,
      author: m.author,
      kind: m.kind,
      body: m.body,
      delivered: false,
      ackedAt: null,
    };
    memSession(code, true)!.messages.push(msg);
  } else {
    await ensureSchema();
    const [row] = await sql<MsgRow[]>`
      INSERT INTO pl_messages (code, dir, squad, author, kind, body)
      VALUES (${code}, 'pl', ${m.squad}, ${m.author}, ${m.kind}, ${m.body})
      RETURNING *
    `;
    msg = rowToMsg(row);
  }
  emit(code, { type: "msg", msg });
  return msg;
}
