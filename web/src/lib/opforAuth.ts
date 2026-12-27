import { NextResponse } from "next/server";
import { getViewer, type DebriefViewer } from "@/lib/auth";
import { isValidCode } from "@/lib/code";
import { getOpforSession, type OpforSession } from "@/lib/opforNet";

/** Gate for the routes only the seated Opfor PL may use (see plAuth.ts). */
export async function requireOpforSeat(
  code: string,
): Promise<{ viewer: DebriefViewer; session: OpforSession } | NextResponse> {
  if (!isValidCode(code)) {
    return NextResponse.json({ error: "invalid_code" }, { status: 400 });
  }
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "login" }, { status: 401 });
  const session = await getOpforSession(code);
  if (!session) return NextResponse.json({ error: "no_session" }, { status: 404 });
  if (session.plUserId !== viewer.discordId) {
    return NextResponse.json({ error: "not_seated" }, { status: 403 });
  }
  return { viewer, session };
}

export function dbError(e: unknown): NextResponse {
  const detail = e instanceof Error ? e.message : String(e);
  return NextResponse.json({ error: "DB error", detail }, { status: 500 });
}
