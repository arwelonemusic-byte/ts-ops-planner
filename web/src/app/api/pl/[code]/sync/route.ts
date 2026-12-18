import { NextRequest, NextResponse } from "next/server";
import { isValidCode } from "@/lib/code";
import { parseSyncBody, syncFromGame } from "@/lib/plNet";

// Game server poll (Basic Auth, see middleware.ts). One request carries both
// directions: squad-leader messages, system lines, acknowledgements and the
// squad roster go up; platoon-leader messages newer than `ack` come back.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  if (!isValidCode(code)) {
    return NextResponse.json({ error: "Invalid code format" }, { status: 400 });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = parseSyncBody(raw);
  if (!body) {
    return NextResponse.json({ error: "Body must be a JSON object" }, { status: 400 });
  }
  try {
    return NextResponse.json(await syncFromGame(code, body));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "DB error", detail: msg }, { status: 500 });
  }
}
