import { NextRequest, NextResponse } from "next/server";
import { TrackType, type RoomServiceClient } from "livekit-server-sdk";
import { getViewer } from "@/lib/auth";
import {
  DEBRIEF_ROOM_NAME,
  getRoomService,
  isDevMockDebrief,
  isLiveKitConfigured,
  parseParticipantMeta,
  parseRoomMeta,
} from "@/lib/livekitServer";

type ModerateAction =
  | "mute"
  | "unmute"
  | "kick"
  | "end"
  | "present"
  | "unpresent";

const ACTIONS: ModerateAction[] = [
  "mute",
  "unmute",
  "kick",
  "end",
  "present",
  "unpresent",
];

/**
 * Sets or clears the presenter flag in a participant's metadata. Permissions
 * are left alone, so a hard-muted presenter stays muted.
 */
async function setPresenterFlag(
  roomService: RoomServiceClient,
  identity: string,
  presenter: boolean,
): Promise<void> {
  const p = await roomService.getParticipant(DEBRIEF_ROOM_NAME, identity);
  const pMeta = parseParticipantMeta(p.metadata);
  if (pMeta.presenter === presenter) return;
  await roomService.updateParticipant(DEBRIEF_ROOM_NAME, identity, {
    metadata: JSON.stringify({ ...pMeta, presenter }),
  });
}

export async function POST(req: NextRequest) {
  const devMock = isDevMockDebrief();
  if (!isLiveKitConfigured() && !devMock) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 503 },
    );
  }

  const viewer = await getViewer();
  if (!viewer?.canHost) {
    return NextResponse.json(
      { error: "forbidden" },
      { status: 403 },
    );
  }

  if (devMock) {
    return NextResponse.json({ ok: true });
  }

  let body: { action?: unknown; targetIdentity?: unknown } = {};
  try {
    body = (await req.json()) as { action?: unknown; targetIdentity?: unknown };
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const action = body.action as ModerateAction;
  if (!ACTIONS.includes(action)) {
    return NextResponse.json({ error: "invalid_action" }, { status: 400 });
  }

  const roomService = getRoomService();
  const rooms = await roomService.listRooms([DEBRIEF_ROOM_NAME]);
  const room = rooms[0];
  if (!room) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (action === "end") {
    await roomService.deleteRoom(DEBRIEF_ROOM_NAME);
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

  let targetParticipant = null;
  try {
    targetParticipant = await roomService.getParticipant(
      DEBRIEF_ROOM_NAME,
      targetIdentity,
    );
  } catch {
    targetParticipant = null;
  }

  if (
    targetParticipant &&
    parseParticipantMeta(targetParticipant.metadata).role === "host"
  ) {
    return NextResponse.json(
      { error: "cannot_moderate_host" },
      { status: 403 },
    );
  }

  if (action === "present") {
    if (!targetParticipant) {
      return NextResponse.json({ error: "not_in_room" }, { status: 404 });
    }
    const previousId = meta.presenterId;
    if (previousId && previousId !== targetIdentity) {
      // The previous presenter may have left already.
      await setPresenterFlag(roomService, previousId, false).catch(() => {});
    }
    meta.presenterId = targetIdentity;
    await roomService.updateRoomMetadata(
      DEBRIEF_ROOM_NAME,
      JSON.stringify(meta),
    );
    try {
      await setPresenterFlag(roomService, targetIdentity, true);
    } catch {
      // Left between the lookup and the update: nobody holds the role now.
      meta.presenterId = undefined;
      await roomService.updateRoomMetadata(
        DEBRIEF_ROOM_NAME,
        JSON.stringify(meta),
      );
      return NextResponse.json({ error: "not_in_room" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "unpresent") {
    if (meta.presenterId === targetIdentity) {
      meta.presenterId = undefined;
      await roomService.updateRoomMetadata(
        DEBRIEF_ROOM_NAME,
        JSON.stringify(meta),
      );
    }
    if (targetParticipant) {
      await setPresenterFlag(roomService, targetIdentity, false);
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "mute") {
    if (!meta.mutedIds.includes(targetIdentity)) {
      meta.mutedIds.push(targetIdentity);
      await roomService.updateRoomMetadata(
        DEBRIEF_ROOM_NAME,
        JSON.stringify(meta),
      );
    }
    if (targetParticipant) {
      try {
        for (const track of targetParticipant.tracks) {
          if (track.type === TrackType.AUDIO && !track.muted) {
            await roomService.mutePublishedTrack(
              DEBRIEF_ROOM_NAME,
              targetIdentity,
              track.sid,
              true,
            );
          }
        }
        const pMeta = parseParticipantMeta(targetParticipant.metadata);
        await roomService.updateParticipant(DEBRIEF_ROOM_NAME, targetIdentity, {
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
    }
    return NextResponse.json({ ok: true });
  }

  if (action === "unmute") {
    meta.mutedIds = meta.mutedIds.filter((id) => id !== targetIdentity);
    await roomService.updateRoomMetadata(
      DEBRIEF_ROOM_NAME,
      JSON.stringify(meta),
    );
    if (targetParticipant) {
      try {
        const pMeta = parseParticipantMeta(targetParticipant.metadata);
        await roomService.updateParticipant(DEBRIEF_ROOM_NAME, targetIdentity, {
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
    }
    return NextResponse.json({ ok: true });
  }

  // kick
  const wasPresenter = meta.presenterId === targetIdentity;
  if (wasPresenter) meta.presenterId = undefined;
  if (wasPresenter || !meta.kickedIds.includes(targetIdentity)) {
    if (!meta.kickedIds.includes(targetIdentity)) {
      meta.kickedIds.push(targetIdentity);
    }
    await roomService.updateRoomMetadata(
      DEBRIEF_ROOM_NAME,
      JSON.stringify(meta),
    );
  }
  try {
    await roomService.removeParticipant(DEBRIEF_ROOM_NAME, targetIdentity);
  } catch {
    // Participant may have already left; kick list prevents rejoin.
  }
  return NextResponse.json({ ok: true });
}
