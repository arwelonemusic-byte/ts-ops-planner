import type { NextRequest } from "next/server";
import { getViewer } from "@/lib/auth";
import { hasDatabase, sql } from "@/lib/db";
import { checkRecorderAuth } from "@/lib/recorderAuth";

// A replay whose recorder flushed within the last few minutes belongs to a
// session still being played. It is not served to the public: a remote
// platoon leader (see lib/plNet.ts) must not be able to watch his squads
// move. Debrief hosts (Hub admins, event admins, the debrief-host role) and
// the recorder's own credentials still read it.
// An admin can lift the lock early (POST /api/replays/<code>/unlock) — the
// page does that when a host opens the replay in Debrief mode, so a debrief
// held while players are still on the server works for everyone.

export const LIVE_WINDOW_MS = 5 * 60 * 1000;

let columnsInit: Promise<void> | null = null;
/** Adds the two lock columns to `replays` once per process. */
export function ensureLockColumns(): Promise<void> {
  if (!hasDatabase) return Promise.resolve();
  if (!columnsInit) {
    columnsInit = (async () => {
      await sql`ALTER TABLE replays ADD COLUMN IF NOT EXISTS last_flush_at TIMESTAMPTZ`;
      await sql`ALTER TABLE replays ADD COLUMN IF NOT EXISTS unlocked_at TIMESTAMPTZ`;
    })().catch((e) => {
      columnsInit = null;
      throw e;
    });
  }
  return columnsInit;
}

export function isReplayLocked(
  lastFlushAt: Date | string | null | undefined,
  unlockedAt: Date | string | null | undefined,
): boolean {
  if (unlockedAt || !lastFlushAt) return false;
  return Date.now() - new Date(lastFlushAt).getTime() < LIVE_WINDOW_MS;
}

/**
 * Dev stand-in (no DATABASE_URL): the fixture named in PL_DEV_LIVE_REPLAY
 * counts as a running session, so the lock can be exercised locally.
 */
export function isDevFixtureLocked(code: string): boolean {
  return !hasDatabase && !!process.env.PL_DEV_LIVE_REPLAY && process.env.PL_DEV_LIVE_REPLAY === code;
}

export async function canSeeLiveReplays(req: NextRequest): Promise<boolean> {
  if (checkRecorderAuth(req.headers.get("authorization")) === "ok") return true;
  const viewer = await getViewer();
  return !!viewer?.canHost;
}
