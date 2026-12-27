import { NextRequest, NextResponse } from "next/server";
import { dbError, requireOpforSeat } from "@/lib/opforAuth";
import { isMarkKey, setMark } from "@/lib/opforNet";

// The PL's own bookkeeping: a group or town marked as lost, a contact taken
// off the map. Never sent to the game. Body: { key, on }.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  try {
    const seat = await requireOpforSeat(code);
    if (seat instanceof NextResponse) return seat;
    const body = (await req.json().catch(() => null)) as { key?: unknown; on?: unknown } | null;
    if (!isMarkKey(body?.key)) return NextResponse.json({ error: "key" }, { status: 400 });
    await setMark(code, body.key, body.on !== false);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return dbError(e);
  }
}
