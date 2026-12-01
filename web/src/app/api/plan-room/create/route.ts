import { NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import { generateCode } from "@/lib/code";
import { logVoiceEvent } from "@/lib/voiceLog";
import {
  createDebriefToken,
  getPublicLiveKitUrl,
  getRoomService,
  isDevMockDebrief,
  isLiveKitConfigured,
  planRoomName,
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
  if (!viewer) {
    return NextResponse.json(
      { error: "auth_required" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const identity = `discord:${viewer.discordId}`;

  if (devMock) {
    return NextResponse.json(
      {
        kind: "plan",
        code: "MOCK01",
        url: "mock://local",
        token: "mock",
        identity,
        isHost: true,
        isCreator: true,
        hardMuted: false,
        mock: true,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const roomService = getRoomService();
  let code = "";
  let roomName = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateCode();
    const candidateRoom = planRoomName(candidate);
    const existing = await roomService.listRooms([candidateRoom]).catch(() => []);
    if (existing.length === 0) {
      code = candidate;
      roomName = candidateRoom;
      break;
    }
  }
  if (!code) {
    return NextResponse.json(
      { error: "code_collision" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  const initialMeta: DebriefRoomMeta = {
    createdAt: Date.now(),
    creatorId: identity,
    kickedIds: [],
    mutedIds: [],
  };

  await roomService.createRoom({
    name: roomName,
    emptyTimeout: 180,
    maxParticipants: 20,
    metadata: JSON.stringify(initialMeta),
  });

  const token = await createDebriefToken({
    roomName,
    identity,
    name: viewer.displayName,
    isHost: true,
    avatarUrl: viewer.avatarUrl,
    hardMuted: false,
  });

  void logVoiceEvent({
    app: "planner",
    kind: "plan",
    event: "create",
    code,
    user: viewer.displayName,
    discordId: viewer.discordId,
    guest: false,
  });

  return NextResponse.json(
    {
      kind: "plan",
      code,
      url: getPublicLiveKitUrl(),
      token,
      identity,
      isHost: true,
      isCreator: true,
      hardMuted: false,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
