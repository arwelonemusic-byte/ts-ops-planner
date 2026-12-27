import { NextRequest, NextResponse } from "next/server";
import { hasDatabase, sql } from "@/lib/db";
import { getDevReplay } from "@/lib/devReplays";
import { dbError, requireOpforSeat } from "@/lib/opforAuth";
import { getFixtureReplay } from "@/lib/replayFixtures";

// Which map this session runs on, and nothing else. The full replay meta
// holds the code of the players' plan (planCode), which the Opfor PL must
// not get, so the fields are picked one by one.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  try {
    const seat = await requireOpforSeat(code);
    if (seat instanceof NextResponse) return seat;

    let row: { world?: string; meta?: Record<string, unknown> } | null | undefined;
    if (hasDatabase) {
      [row] = await sql<{ world: string; meta: Record<string, unknown> }[]>`
        SELECT world, meta FROM replays WHERE code = ${code}
      `;
    } else {
      row = getDevReplay(code) ?? ((await getFixtureReplay(code, 0, 0)) as typeof row);
    }
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return NextResponse.json({
      world: text(row?.world),
      terrainResource: text(row?.meta?.terrainResource),
      worldFileName: text(row?.meta?.worldFileName),
    });
  } catch (e) {
    return dbError(e);
  }
}
