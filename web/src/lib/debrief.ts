export interface DebriefViewer {
  discordId: string;
  displayName: string;
  avatarUrl: string | null;
  isAdmin: boolean;
}

export interface DebriefMeResponse {
  configured: boolean;
  viewer: DebriefViewer | null;
}

export interface DebriefRoomInfo {
  code: string;
  hostName: string;
  participantCount: number;
  viewer: DebriefViewer | null;
}

export interface DebriefSession {
  code: string;
  url: string;
  token: string;
  identity: string;
  isHost: boolean;
  hardMuted: boolean;
  mock?: boolean;
}

export interface DebriefCameraState {
  /** World center (X, Y) and fit-square half-size in meters (works for 2D & mobile fallback). */
  x: number;
  z: number;
  radius: number;
  /** Exact 3D camera vectors when host is in 3D view (Three.js world space). */
  cam3d?: {
    tx: number;
    ty: number;
    tz: number;
    px: number;
    py: number;
    pz: number;
  };
}

export interface DebriefSyncState {
  syncEnabled: boolean;
  hostName: string;
  mode: "plan" | "replay";
  replayCode: string | null;
  playing: boolean;
  speed: number;
  playbackTime: number;
  sentAt: number;
  view3D: boolean;
  satLayer: boolean;
  showNames: boolean;
  showPlan: boolean;
  planOpacity: number;
  planCode: string;
  mapOverride: string | null;
  camera: DebriefCameraState | null;
}

export interface DebriefPointer {
  worldX: number;
  worldY: number;
}

export type DebriefSyncPacket =
  | { type: "sync-state"; state: DebriefSyncState }
  | { type: "sync-camera"; camera: DebriefCameraState }
  | { type: "sync-pointer"; pointer: DebriefPointer | null }
  | { type: "sync-request" };

export interface DebriefSyncSender {
  sendState: (state: DebriefSyncState, destinationIdentities?: string[]) => void;
  sendCamera: (camera: DebriefCameraState, reliable: boolean) => void;
  sendPointer: (pointer: DebriefPointer | null, reliable: boolean) => void;
  requestSync: () => void;
}

export async function fetchDebriefMe(): Promise<DebriefMeResponse> {
  const res = await fetch("/api/debrief/me", { cache: "no-store" });
  if (!res.ok) {
    return { configured: false, viewer: null };
  }
  return (await res.json()) as DebriefMeResponse;
}

export async function createDebriefRoom(): Promise<DebriefSession> {
  const res = await fetch("/api/debrief", { method: "POST" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return (await res.json()) as DebriefSession;
}

export async function inspectDebriefRoom(
  code: string,
): Promise<{ status: number; data?: DebriefRoomInfo; error?: string }> {
  const res = await fetch(`/api/debrief/${encodeURIComponent(code)}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return { status: res.status, error: err.error || `HTTP ${res.status}` };
  }
  return { status: res.status, data: (await res.json()) as DebriefRoomInfo };
}

export async function joinDebriefRoom(
  code: string,
  nickname?: string,
): Promise<{ status: number; session?: DebriefSession; error?: string }> {
  const res = await fetch(`/api/debrief/${encodeURIComponent(code)}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(nickname ? { nickname } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return { status: res.status, error: err.error || `HTTP ${res.status}` };
  }
  return { status: res.status, session: (await res.json()) as DebriefSession };
}

export async function moderateDebrief(
  code: string,
  action: "mute" | "unmute" | "kick" | "end",
  targetIdentity?: string,
): Promise<void> {
  const res = await fetch(
    `/api/debrief/${encodeURIComponent(code)}/moderate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, targetIdentity }),
    },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
}
