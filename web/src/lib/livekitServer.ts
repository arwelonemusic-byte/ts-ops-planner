import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

export const DEBRIEF_ROOM_CODE = "MAIN";
export const DEBRIEF_ROOM_NAME = "debrief-main";
export const PLAN_ROOM_PREFIX = "plan-";

export function planRoomName(code: string): string {
  return `${PLAN_ROOM_PREFIX}${code}`;
}

export function normalizePlanRoomCode(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return null;
  return code;
}

export interface DebriefRoomMeta {
  createdAt: number;
  creatorId?: string;
  kickedIds: string[];
  mutedIds: string[];
  /** Debrief only: who currently holds the presenter role. */
  presenterId?: string;
}

export interface DebriefParticipantMeta {
  role: "host" | "guest";
  avatarUrl: string | null;
  hardMuted: boolean;
  /** May drive the replay sync; carries no moderation rights. */
  presenter: boolean;
}

export function isLiveKitConfigured(): boolean {
  return Boolean(
    process.env.LIVEKIT_API_KEY &&
      process.env.LIVEKIT_API_SECRET &&
      process.env.LIVEKIT_PUBLIC_URL,
  );
}

/** Dev-only mock mode when LiveKit env vars are absent locally. */
export function isDevMockDebrief(): boolean {
  return process.env.NODE_ENV !== "production" && !isLiveKitConfigured();
}

export function getPublicLiveKitUrl(): string {
  return process.env.LIVEKIT_PUBLIC_URL ?? "";
}

export function getRoomService(): RoomServiceClient {
  const httpUrl = process.env.LIVEKIT_HTTP_URL || "http://127.0.0.1:7880";
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error("LiveKit credentials are not configured");
  }
  return new RoomServiceClient(httpUrl, apiKey, apiSecret);
}

export function parseRoomMeta(raw: string | undefined): DebriefRoomMeta {
  if (!raw) {
    return {
      createdAt: 0,
      kickedIds: [],
      mutedIds: [],
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<DebriefRoomMeta>;
    return {
      createdAt: Number(parsed.createdAt ?? 0),
      creatorId:
        typeof parsed.creatorId === "string" ? parsed.creatorId : undefined,
      kickedIds: Array.isArray(parsed.kickedIds)
        ? parsed.kickedIds.map(String)
        : [],
      mutedIds: Array.isArray(parsed.mutedIds)
        ? parsed.mutedIds.map(String)
        : [],
      presenterId:
        typeof parsed.presenterId === "string" && parsed.presenterId
          ? parsed.presenterId
          : undefined,
    };
  } catch {
    return {
      createdAt: 0,
      kickedIds: [],
      mutedIds: [],
    };
  }
}

export function parseParticipantMeta(
  raw: string | undefined,
): DebriefParticipantMeta {
  if (!raw) {
    return { role: "guest", avatarUrl: null, hardMuted: false, presenter: false };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<DebriefParticipantMeta>;
    return {
      role: parsed.role === "host" ? "host" : "guest",
      avatarUrl: typeof parsed.avatarUrl === "string" ? parsed.avatarUrl : null,
      hardMuted: Boolean(parsed.hardMuted),
      presenter: Boolean(parsed.presenter),
    };
  } catch {
    return { role: "guest", avatarUrl: null, hardMuted: false, presenter: false };
  }
}

export async function createDebriefToken(opts: {
  roomName: string;
  identity: string;
  name: string;
  isHost: boolean;
  avatarUrl: string | null;
  hardMuted: boolean;
  isPresenter?: boolean;
}): Promise<string> {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error("LiveKit credentials are not configured");
  }

  const meta: DebriefParticipantMeta = {
    role: opts.isHost ? "host" : "guest",
    avatarUrl: opts.avatarUrl,
    hardMuted: opts.hardMuted,
    presenter: Boolean(opts.isPresenter),
  };

  const at = new AccessToken(apiKey, apiSecret, {
    identity: opts.identity,
    name: opts.name,
    metadata: JSON.stringify(meta),
    ttl: "8h",
  });

  at.addGrant({
    roomJoin: true,
    room: opts.roomName,
    canPublish: !opts.hardMuted,
    canSubscribe: true,
    canPublishData: true,
    roomAdmin: opts.isHost,
  });

  return at.toJwt();
}
