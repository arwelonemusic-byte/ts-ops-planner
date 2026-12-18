import { NextRequest, NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import { isValidCode } from "@/lib/code";
import { hasDatabase, sql } from "@/lib/db";
import { ensureLockColumns, LIVE_WINDOW_MS } from "@/lib/replayLock";

// Lift the live-session lock on a replay (see lib/replayLock.ts). Debrief
// hosts only; exempt from the recorder Basic Auth gate in middleware.ts.
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  if (!isValidCode(code)) {
    return NextResponse.json({ error: "Invalid code format" }, { status: 400 });
  }
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "login" }, { status: 401 });
  if (!viewer.canHost) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (!hasDatabase) return NextResponse.json({ ok: true });
  try {
    await ensureLockColumns();
    // Writes only when there is a lock to lift: for a replay that is not
    // locked (the usual case) this is a no-op.
    await sql`
      UPDATE replays SET unlocked_at = NOW()
      WHERE code = ${code}
        AND unlocked_at IS NULL
        AND last_flush_at > NOW() - make_interval(secs => ${LIVE_WINDOW_MS / 1000})
    `;
    return NextResponse.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "DB error", detail: msg }, { status: 500 });
  }
}
