import { NextRequest, NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import {
  getRoomService,
  isDevMockDebrief,
  isLiveKitConfigured,
  normalizeDebriefCode,
  parseRoomMeta,
  roomNameForCode,
} from "@/lib/livekitServer";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
  const devMock = isDevMockDebrief();
  if (!isLiveKitConfigured() && !devMock) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 503 },
    );
  }

  const { code: rawCode } = await context.params;
  const code = normalizeDebriefCode(rawCode);
  if (!code) {
    return NextResponse.json(
      { error: "invalid_code" },
      { status: 400 },
    );
  }

  if (devMock) {
    const viewer = await getViewer();
    return NextResponse.json(
      {
        code,
        hostName: "Galaxy",
        participantCount: 5,
        viewer,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const roomService = getRoomService();
  const rooms = await roomService.listRooms([roomNameForCode(code)]);
  const room = rooms[0];
  if (!room) {
    return NextResponse.json(
      { error: "not_found" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const meta = parseRoomMeta(room.metadata);
  const viewer = await getViewer();

  return NextResponse.json(
    {
      code,
      hostName: meta.hostName,
      participantCount: room.numParticipants,
      viewer,
    },
    {
      headers: { "Cache-Control": "no-store" },
    },
  );
}
