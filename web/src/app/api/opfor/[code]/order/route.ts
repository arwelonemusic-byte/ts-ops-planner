import { NextRequest, NextResponse } from "next/server";
import { dbError, requireOpforSeat } from "@/lib/opforAuth";
import { insertOrder, isKnownGroup, parseOrder, takeOrderSlot } from "@/lib/opforNet";
import { NO_GROUP_KINDS } from "@/lib/opforTypes";

// Opfor PL → one group, or the admins (kind "msg", text). Body: { gid, kind, x?, z?, r?, roe? }. Whether the
// group is still alive is never checked or revealed here: an order to a dead
// group is accepted like any other and simply gets no answer.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  try {
    const seat = await requireOpforSeat(code);
    if (seat instanceof NextResponse) return seat;

    const order = parseOrder(await req.json().catch(() => null));
    if (typeof order === "string") {
      return NextResponse.json({ error: order }, { status: 400 });
    }
    if (!(NO_GROUP_KINDS as readonly string[]).includes(order.kind)) {
      const who = await isKnownGroup(code, order.gid);
      if (!who) return NextResponse.json({ error: "group" }, { status: 400 });
      const isAllowed =
        who === "group" || order.kind === "sitrep" || order.kind === "checkin" || (who === "crew" && order.kind === "unlock");
      if (!isAllowed) {
        return NextResponse.json({ error: "static" }, { status: 400 });
      }
    }
    if (!takeOrderSlot(code)) return NextResponse.json({ error: "rate" }, { status: 429 });
    const entry = await insertOrder(code, order);
    return NextResponse.json({ ok: true, seq: entry.seq });
  } catch (e) {
    return dbError(e);
  }
}
