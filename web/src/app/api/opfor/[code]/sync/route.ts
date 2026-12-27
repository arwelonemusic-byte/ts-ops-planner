import { NextRequest, NextResponse } from "next/server";
import { isValidCode } from "@/lib/code";
import { dbError } from "@/lib/opforAuth";
import { parseOpforSync, syncOpfor } from "@/lib/opforNet";

// Game server poll (Basic Auth, see middleware.ts). Reports go up, orders
// newer than `ack` come back.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  if (!isValidCode(code)) {
    return NextResponse.json({ error: "Invalid code format" }, { status: 400 });
  }
  const body = parseOpforSync(await req.json().catch(() => null));
  if (!body) {
    return NextResponse.json({ error: "Body must be a JSON object" }, { status: 400 });
  }
  try {
    return NextResponse.json(await syncOpfor(code, body));
  } catch (e) {
    return dbError(e);
  }
}
