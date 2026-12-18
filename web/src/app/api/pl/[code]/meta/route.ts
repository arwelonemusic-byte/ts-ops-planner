import { NextRequest, NextResponse } from "next/server";
import { hasDatabase, sql } from "@/lib/db";
import { requireSeat } from "@/lib/plAuth";
import { getFixtureReplay } from "@/lib/replayFixtures";
import { getDevReplay } from "@/lib/devReplays";

// The session's replay header (world, meta with terrain + plan code) for the
// seated platoon leader — never the events: the PL must not see positions.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const seat = await requireSeat(code);
  if (seat instanceof NextResponse) return seat;

  if (!hasDatabase) {
    const dev = getDevReplay(code);
    if (dev) {
      return NextResponse.json({
        code,
        world: dev.world,
        meta: dev.meta,
        created_at: dev.created_at,
      });
    }
    const fx = await getFixtureReplay(code, 0, 0);
    return NextResponse.json({
      code,
      world: fx?.world ?? "",
      meta: fx?.meta ?? {},
      created_at: fx?.created_at ?? null,
    });
  }
  try {
    const rows = await sql`
      SELECT code, world, meta, created_at FROM replays WHERE code = ${code}
    `;
    if (rows.length === 0) {
      return NextResponse.json({ code, world: "", meta: {}, created_at: null });
    }
    return NextResponse.json(rows[0]);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "DB error", detail: msg }, { status: 500 });
  }
}
