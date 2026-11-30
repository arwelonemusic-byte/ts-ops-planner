import { NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import { generateCode } from "@/lib/code";
import {
  createDebriefToken,
  getPublicLiveKitUrl,
  getRoomService,
  isDevMockDebrief,
  isLiveKitConfigured,
  roomNameForCode,
  type DebriefRoomMeta,
} from "@/lib/livekitServer";

export async function POST() {
  const devMock = isDevMockDebrief();
  if (!isLiveKitConfigured() && !devMock) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 503 },
    );
  }

  const viewer = await getViewer();
  if (!viewer?.isAdmin) {
    return NextResponse.json(
      { error: "forbidden" },
      { status: 403 },
    );
  }

  if (devMock) {
    return NextResponse.json(
      {
        code: "DEV123",
        url: "mock://local",
        token: "mock",
        identity: `discord:${viewer.discordId}`,
        isHost: true,
        hardMuted: false,
        mock: true,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const roomService = getRoomService();
  let code = "";
  let roomName = "";

  // Retry once on the off-chance of a 6-char room code collision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateCode();
    const candidateRoom = roomNameForCode(candidate);
    const existing = await roomService.listRooms([candidateRoom]);
    if (existing.length === 0) {
      code = candidate;
      roomName = candidateRoom;
      break;
    }
  }

  if (!code) {
    return NextResponse.json(
      { error: "code_exhausted" },
      { status: 500 },
    );
  }

  const meta: DebriefRoomMeta = {
    hostDiscordId: viewer.discordId,
    hostName: viewer.displayName,
    createdAt: Date.now(),
    kickedIds: [],
    mutedIds: [],
  };

  await roomService.createRoom({
    name: roomName,
    emptyTimeout: 180,
    maxParticipants: 60,
    metadata: JSON.stringify(meta),
  });

  const identity = `discord:${viewer.discordId}`;
  const token = await createDebriefToken({
    roomName,
    identity,
    name: viewer.displayName,
    isHost: true,
    avatarUrl: viewer.avatarUrl,
    hardMuted: false,
  });

  return NextResponse.json(
    {
      code,
      url: getPublicLiveKitUrl(),
      token,
      identity,
      isHost: true,
      hardMuted: false,
    },
    {
      headers: { "Cache-Control": "no-store" },
    },
  );
}
