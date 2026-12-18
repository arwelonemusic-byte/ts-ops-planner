import { NextRequest, NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import { isValidCode } from "@/lib/code";
import { claimSeat } from "@/lib/plNet";

// Take (or re-enter) the platoon leader seat. Body: { k?: string } — the
// one-time token from the in-game /remotepl link. The seat holder needs no
// token on later visits.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  if (!isValidCode(code)) {
    return NextResponse.json({ error: "invalid_code" }, { status: 400 });
  }
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "login" }, { status: 401 });

  let token: string | null = null;
  try {
    const body = (await req.json()) as { k?: unknown };
    if (typeof body?.k === "string" && body.k.length > 0) token = body.k.slice(0, 128);
  } catch {
    // No body = returning seat holder.
  }

  try {
    const result = await claimSeat(code, token, {
      id: viewer.discordId,
      name: viewer.displayName,
    });
    if (result === "ok") {
      return NextResponse.json({ ok: true, name: viewer.displayName });
    }
    const status = result === "no_session" ? 404 : 403;
    return NextResponse.json({ error: result }, { status });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "DB error", detail: msg }, { status: 500 });
  }
}
