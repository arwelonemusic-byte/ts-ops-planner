import { NextResponse } from "next/server";
import { getViewer, type DebriefViewer } from "@/lib/auth";
import { isValidCode } from "@/lib/code";
import { getSession, type PlSession } from "@/lib/plNet";

/**
 * Gate for the routes only the seated platoon leader may use. Returns the
 * viewer + session, or the error response to send.
 */
export async function requireSeat(
  code: string,
): Promise<{ viewer: DebriefViewer; session: PlSession } | NextResponse> {
  if (!isValidCode(code)) {
    return NextResponse.json({ error: "invalid_code" }, { status: 400 });
  }
  const viewer = await getViewer();
  if (!viewer) return NextResponse.json({ error: "login" }, { status: 401 });
  const session = await getSession(code);
  if (!session) return NextResponse.json({ error: "no_session" }, { status: 404 });
  if (session.plUserId !== viewer.discordId) {
    return NextResponse.json({ error: "not_seated" }, { status: 403 });
  }
  return { viewer, session };
}
