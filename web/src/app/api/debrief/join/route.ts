import { NextRequest, NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import { logVoiceEvent } from "@/lib/voiceLog";
import {
  createDebriefToken,
  DEBRIEF_ROOM_CODE,
  DEBRIEF_ROOM_NAME,
  getPublicLiveKitUrl,
  getRoomService,
  isDevMockDebrief,
  isLiveKitConfigured,
  parseParticipantMeta,
  parseRoomMeta,
  type DebriefRoomMeta,
} from "@/lib/livekitServer";

const GUEST_COOKIE = "ts_debrief_guest";
const GUEST_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

export async function POST(req: NextRequest) {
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
        code: DEBRIEF_ROOM_CODE,
        url: "mock://local",
        token: "mock",
        identity: viewer ? `discord:${viewer.discordId}` : "guest:dev",
        name: viewer?.displayName ?? "Guest",
        isHost: Boolean(viewer?.canHost),
        isPresenter: false,
        hardMuted: false,
        hasOtherHost: false,
        mock: true,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const roomService = getRoomService();
  const rooms = await roomService.listRooms([DEBRIEF_ROOM_NAME]);
  const room = rooms[0] ?? null;
  const participants = room
    ? await roomService.listParticipants(DEBRIEF_ROOM_NAME).catch(() => [])
    : [];
  const memberCount = participants.filter((p) =>
    p.identity.startsWith("discord:"),
  ).length;
  const meta = parseRoomMeta(room?.metadata);

  let identity: string;
  let name: string;
  let avatarUrl: string | null = null;
  let isHost = false;
  let newGuestCookieId: string | null = null;
  const createdRoom = Boolean(viewer && !room);

  if (viewer) {
    if (!room) {
      const initialMeta: DebriefRoomMeta = {
        createdAt: Date.now(),
        kickedIds: [],
        mutedIds: [],
      };
      await roomService.createRoom({
        name: DEBRIEF_ROOM_NAME,
        emptyTimeout: 180,
        maxParticipants: 60,
        metadata: JSON.stringify(initialMeta),
      });
    }
    identity = `discord:${viewer.discordId}`;
    name = viewer.displayName;
    avatarUrl = viewer.avatarUrl;
    isHost = viewer.canHost;
  } else {
    if (!room || memberCount === 0) {
      return NextResponse.json(
        { error: "members_required" },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
    let body: { nickname?: unknown } = {};
    try {
      body = (await req.json()) as { nickname?: unknown };
    } catch {
      body = {};
    }
    const nickname =
      typeof body.nickname === "string" ? body.nickname.trim() : "";
    if (nickname.length < 1 || nickname.length > 32) {
      return NextResponse.json(
        { error: "invalid_nickname" },
        { status: 400 },
      );
    }
    const existingGuest = req.cookies.get(GUEST_COOKIE)?.value?.trim();
    const guestId =
      existingGuest && /^[a-zA-Z0-9-]{8,64}$/.test(existingGuest)
        ? existingGuest
        : crypto.randomUUID();
    if (!existingGuest || guestId !== existingGuest) {
      newGuestCookieId = guestId;
    }
    identity = `guest:${guestId}`;
    name = nickname;
  }

  if (!isHost && meta.kickedIds.includes(identity)) {
    return NextResponse.json(
      { error: "kicked" },
      { status: 403 },
    );
  }

  const hardMuted = !isHost && meta.mutedIds.includes(identity);
  const isPresenter = !isHost && meta.presenterId === identity;
  // A presenter counts too: a host who joins mid-presentation must not start
  // syncing on their own and take the replay away.
  const hasOtherHost = participants.some((p) => {
    if (p.identity === identity) return false;
    const pMeta = parseParticipantMeta(p.metadata);
    return pMeta.role === "host" || pMeta.presenter;
  });
  const token = await createDebriefToken({
    roomName: DEBRIEF_ROOM_NAME,
    identity,
    name,
    isHost,
    avatarUrl,
    hardMuted,
    isPresenter,
  });

  void logVoiceEvent({
    app: "planner",
    kind: "debrief",
    event: createdRoom ? "create" : "join",
    code: DEBRIEF_ROOM_CODE,
    user: name,
    discordId: viewer?.discordId ?? null,
    guest: !viewer,
  });

  const res = NextResponse.json(
    {
      code: DEBRIEF_ROOM_CODE,
      url: getPublicLiveKitUrl(),
      token,
      identity,
      name,
      isHost,
      isPresenter,
      hardMuted,
      hasOtherHost,
    },
    { headers: { "Cache-Control": "no-store" } },
  );

  if (newGuestCookieId) {
    res.cookies.set(GUEST_COOKIE, newGuestCookieId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: GUEST_COOKIE_MAX_AGE,
    });
  }

  return res;
}
