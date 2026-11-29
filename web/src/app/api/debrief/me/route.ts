import { NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import { isLiveKitConfigured } from "@/lib/livekitServer";

export async function GET() {
  const viewer = await getViewer();
  return NextResponse.json(
    {
      configured: isLiveKitConfigured(),
      viewer,
    },
    {
      headers: { "Cache-Control": "no-store" },
    },
  );
}
