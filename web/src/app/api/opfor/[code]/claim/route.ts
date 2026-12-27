import { NextRequest, NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import { isValidCode } from "@/lib/code";
import { dbError } from "@/lib/opforAuth";
import { claimOpforSeat } from "@/lib/opforNet";

// Take (or re-enter) the Opfor PL seat. Body: { k?: string }, the one-time
// token from the in-game /opforpl link.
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

  const body = (await req.json().catch(() => null)) as { k?: unknown } | null;
  const token = typeof body?.k === "string" && body.k ? body.k.slice(0, 128) : null;
  try {
    const result = await claimOpforSeat(code, token, {
      id: viewer.discordId,
      name: viewer.displayName,
    });
    if (result === "ok") return NextResponse.json({ ok: true });
    return NextResponse.json({ error: result }, { status: result === "no_session" ? 404 : 403 });
  } catch (e) {
    return dbError(e);
  }
}
