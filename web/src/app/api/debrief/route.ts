import { NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import {
  DEBRIEF_ROOM_NAME,
  getRoomService,
  isDevMockDebrief,
  isLiveKitConfigured,
  parseParticipantMeta,
} from "@/lib/livekitServer";

export async function GET() {
  const devMock = isDevMockDebrief();
  if (!isLiveKitConfigured() && !devMock) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 503 },
    );
  }

  const viewer = await getViewer();

  if (devMock) {
    return NextResponse.json(
      {
        active: true,
        participantCount: 4,
        memberCount: 3,
        hostNames: ["Galaxy"],
        guestAllowed: true,
        viewer,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const roomService = getRoomService();
  const rooms = await roomService.listRooms([DEBRIEF_ROOM_NAME]);
  const room = rooms[0];

  const participants = room
    ? await roomService.listParticipants(DEBRIEF_ROOM_NAME).catch(() => [])
    : [];
  const participantCount = participants.length;
  const memberCount = participants.filter((p) =>
    p.identity.startsWith("discord:"),
  ).length;
  const hostNames = participants
    .filter((p) => parseParticipantMeta(p.metadata).role === "host")
    .map((p) => p.name || p.identity);

  return NextResponse.json(
    {
      active: participantCount > 0,
      participantCount,
      memberCount,
      hostNames,
      guestAllowed: memberCount > 0,
      viewer,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
