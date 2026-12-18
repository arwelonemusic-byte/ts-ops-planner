import { NextRequest, NextResponse } from "next/server";
import { requireSeat } from "@/lib/plAuth";
import { cleanBody, insertPlMessage, PL_KINDS, takeSendSlot, type PlKind } from "@/lib/plNet";

// Platoon leader → squad leaders. Body: { squad: string | null, kind, body }.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const seat = await requireSeat(code);
  if (seat instanceof NextResponse) return seat;

  let raw: Record<string, unknown>;
  try {
    raw = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = cleanBody(raw?.body);
  if (!body) return NextResponse.json({ error: "empty" }, { status: 400 });

  const kind: PlKind = PL_KINDS.includes(raw.kind as PlKind) ? (raw.kind as PlKind) : "text";
  // Addressee must be a squad the game reported; anything else means "all".
  const wanted = typeof raw.squad === "string" ? raw.squad.trim() : "";
  const squad = seat.session.roster.some((s) => s.name === wanted) ? wanted : null;

  if (!takeSendSlot(code)) {
    return NextResponse.json({ error: "rate" }, { status: 429 });
  }
  try {
    const msg = await insertPlMessage(code, {
      squad,
      kind,
      body,
      author: seat.viewer.displayName,
    });
    return NextResponse.json({ ok: true, seq: msg.seq });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "DB error", detail: msg }, { status: 500 });
  }
}
