import { NextRequest, NextResponse } from "next/server";
import { TrackType } from "livekit-server-sdk";
import { getViewer } from "@/lib/auth";
import {
  getRoomService,
  isDevMockDebrief,
  isLiveKitConfigured,
  normalizeDebriefCode,
  parseParticipantMeta,
  parseRoomMeta,
  roomNameForCode,
} from "@/lib/livekitServer";

type ModerateAction = "mute" | "unmute" | "kick" | "end";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ code: string }> },
) {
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
    return NextResponse.json({ ok: true });
  }

  const { code: rawCode } = await context.params;
  const code = normalizeDebriefCode(rawCode);
  if (!code) {
    return NextResponse.json(
      { error: "invalid_code" },
      { status: 400 },
    );
  }

  let body: { action?: unknown; targetIdentity?: unknown } = {};
  try {
    body = (await req.json()) as { action?: unknown; targetIdentity?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const action = body.action as ModerateAction;
  if (!["mute", "unmute", "kick", "end"].includes(action)) {
    return NextResponse.json({ error: "invalid_action" }, { status: 400 });
  }

  const roomName = roomNameForCode(code);
  const roomService = getRoomService();
  const rooms = await roomService.listRooms([roomName]);
  const room = rooms[0];
  if (!room) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (action === "end") {
    await roomService.deleteRoom(roomName);
    return NextResponse.json({ ok: true });
  }

  const targetIdentity =
    typeof body.targetIdentity === "string" ? body.targetIdentity.trim() : "";
  const selfIdentity = `discord:${viewer.discordId}`;
  if (!targetIdentity || targetIdentity === selfIdentity) {
    return NextResponse.json(
      { error: "invalid_target" },
      { status: 400 },
    );
  }

  const meta = parseRoomMeta(room.metadata);

  if (action === "mute") {
    if (!meta.mutedIds.includes(targetIdentity)) {
      meta.mutedIds.push(targetIdentity);
      await roomService.updateRoomMetadata(roomName, JSON.stringify(meta));
    }
    try {
      const p = await roomService.getParticipant(roomName, targetIdentity);
      for (const track of p.tracks) {
        if (track.type === TrackType.AUDIO && !track.muted) {
          await roomService.mutePublishedTrack(
            roomName,
            targetIdentity,
            track.sid,
            true,
          );
        }
      }
      const pMeta = parseParticipantMeta(p.metadata);
      await roomService.updateParticipant(roomName, targetIdentity, {
        metadata: JSON.stringify({ ...pMeta, hardMuted: true }),
        permission: {
          canPublish: false,
          canSubscribe: true,
          canPublishData: true,
        },
      });
    } catch {
      // Participant may have already disconnected; room metadata keeps them muted.
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "unmute") {
    meta.mutedIds = meta.mutedIds.filter((id) => id !== targetIdentity);
    await roomService.updateRoomMetadata(roomName, JSON.stringify(meta));
    try {
      const p = await roomService.getParticipant(roomName, targetIdentity);
      const pMeta = parseParticipantMeta(p.metadata);
      await roomService.updateParticipant(roomName, targetIdentity, {
        metadata: JSON.stringify({ ...pMeta, hardMuted: false }),
        permission: {
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
        },
      });
    } catch {
      // Participant may have already disconnected.
    }
    return NextResponse.json({ ok: true });
  }

  // kick
  if (!meta.kickedIds.includes(targetIdentity)) {
    meta.kickedIds.push(targetIdentity);
    await roomService.updateRoomMetadata(roomName, JSON.stringify(meta));
  }
  try {
    await roomService.removeParticipant(roomName, targetIdentity);
  } catch {
    // Participant may have already left; kick list prevents rejoin.
  }
  return NextResponse.json({ ok: true });
}
