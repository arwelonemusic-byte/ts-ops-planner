import type { OpforData } from "@/lib/opforTypes";

// Messages between the Opfor PL and the admins in the game. They travel in
// the session log like orders and reports (kind "msg", group 0), but nobody
// says them on the radio: the page keeps them out of the log and the map.
// Shared by server and browser.

/** Characters. The mod has the same limit. */
export const MESSAGE_MAX = 300;
const NAME_MAX = 60;

// Control characters, line and paragraph separators, and the marks that turn the direction of the text around.
const NOT_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069\ufffe\uffff]+/g;

/** One line, undefined when nothing is left. Counts whole characters, so an emoji is never cut in two. */
export function messageText(v: unknown, max = MESSAGE_MAX): string | undefined {
  if (typeof v !== "string") return undefined;
  const line = v.replace(/\p{Surrogate}/gu, "").replace(NOT_TEXT, " ").replace(/\s+/g, " ").trim();
  return [...line].slice(0, max).join("").trim() || undefined;
}

/** What an admin wrote: the text and his name, nothing else gets through. */
export function messageData(raw: unknown): OpforData {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const text = messageText(o.text);
  return text ? { text, from: messageText(o.from, NAME_MAX) ?? "?" } : {};
}

/** What the game said about itself with its last poll. */
export interface OpforGame {
  /** Highest order or message the game has. */
  ack: number;
  /** Admins on the server, null from a mod that knows no messages yet. */
  admins: number | null;
}

const g = globalThis as unknown as { __tsOpforGame?: Map<string, OpforGame> };
const games = (g.__tsOpforGame ??= new Map());

/** Kept in memory only: the next poll brings it back after a restart. Null when nothing changed. */
export function noteGame(code: string, ack: number, admins: number | null): OpforGame | null {
  const old = games.get(code);
  if (old && old.ack >= ack && old.admins === admins) return null;
  const next = { ack: Math.max(ack, old?.ack ?? 0), admins };
  games.set(code, next);
  return next;
}

export const getGame = (code: string): OpforGame | null => games.get(code) ?? null;
