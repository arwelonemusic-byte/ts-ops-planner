import { NextRequest, NextResponse } from "next/server";
import { getViewer } from "@/lib/auth";
import { logVoiceEvent } from "@/lib/voiceLog";
import {
  createDebriefToken,
  getPublicLiveKitUrl,
  getRoomService,
  isDevMockDebrief,
  isLiveKitConfigured,
  normalizePlanRoomCode,
  parseRoomMeta,
  planRoomName,
} from "@/lib/livekitServer";

const GUEST_COOKIE = "ts_debrief_guest";
const GUEST_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const devMock = isDevMockDebrief();
  if (!isLiveKitConfigured() && !devMock) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 503 },
    );
  }

  const { code: rawCode } = await params;
  const code = normalizePlanRoomCode(rawCode);
  if (!code) {
    return NextResponse.json(
      { error: "invalid_code" },
      { status: 400 },
    );
  }

  const viewer = await getViewer();

  if (devMock) {
    return NextResponse.json(
      {
        kind: "plan",
        code,
        url: "mock://local",
        token: "mock",
        identity: viewer ? `discord:${viewer.discordId}` : "guest:dev",
        isHost: Boolean(viewer),
        isCreator: false,
        hardMuted: false,
        mock: true,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const roomName = planRoomName(code);
  const roomService = getRoomService();
  const rooms = await roomService.listRooms([roomName]);
  const room = rooms[0] ?? null;
  if (!room) {
    return NextResponse.json(
      { error: "not_found" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const participants = await roomService
    .listParticipants(roomName)
    .catch(() => []);
  const memberCount = participants.filter((p) =>
    p.identity.startsWith("discord:"),
  ).length;
  const meta = parseRoomMeta(room.metadata);

  let identity: string;
  let name: string;
  let avatarUrl: string | null = null;
  let isHost = false;
  let isCreator = false;
  let newGuestCookieId: string | null = null;

  if (viewer) {
    identity = `discord:${viewer.discordId}`;
    name = viewer.displayName;
    avatarUrl = viewer.avatarUrl;
    isCreator = meta.creatorId === identity;
    isHost = isCreator || viewer.canHost;
  } else {
    if (memberCount === 0) {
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
  const token = await createDebriefToken({
    roomName,
    identity,
    name,
    isHost,
    avatarUrl,
    hardMuted,
  });

  void logVoiceEvent({
    app: "planner",
    kind: "plan",
    event: "join",
    code,
    user: name,
    discordId: viewer?.discordId ?? null,
    guest: !viewer,
  });

  const res = NextResponse.json(
    {
      kind: "plan",
      code,
      url: getPublicLiveKitUrl(),
      token,
      identity,
      isHost,
      isCreator,
      hardMuted,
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
