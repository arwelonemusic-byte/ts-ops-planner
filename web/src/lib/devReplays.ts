// Dev-only stand-in for the `replays` table, so a local game (Workbench Play)
// can open a recorder session against `npm run dev` without a database. Only
// the session header is kept: events are counted and dropped. Production
// always has a database and never reaches this.

import { hasDatabase } from "@/lib/db";

export const DEV_REPLAY_STORE = !hasDatabase && process.env.NODE_ENV !== "production";

type DevReplay = {
  code: string;
  world: string;
  meta: Record<string, unknown>;
  created_at: string;
  eventCount: number;
};

const g = globalThis as unknown as { __tsDevReplays?: Map<string, DevReplay> };

function store(): Map<string, DevReplay> {
  if (!g.__tsDevReplays) g.__tsDevReplays = new Map();
  return g.__tsDevReplays;
}

export function createDevReplay(
  code: string,
  world: string,
  meta: Record<string, unknown>,
): boolean {
  const s = store();
  if (s.has(code)) return false;
  s.set(code, { code, world, meta, created_at: new Date().toISOString(), eventCount: 0 });
  return true;
}

export function getDevReplay(code: string): DevReplay | null {
  return store().get(code) ?? null;
}

/** Returns the new event count, or null when the session does not exist. */
export function appendDevReplayEvents(
  code: string,
  count: number,
  planCode: string | null,
): number | null {
  const r = store().get(code);
  if (!r) return null;
  r.eventCount += count;
  if (planCode) r.meta = { ...r.meta, planCode };
  return r.eventCount;
}
