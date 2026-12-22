export interface DebriefViewer {
  discordId: string;
  displayName: string;
  avatarUrl: string | null;
  isAdmin: boolean;
  isEventAdmin: boolean;
  canHost: boolean;
}

export interface DebriefMeResponse {
  configured: boolean;
  viewer: DebriefViewer | null;
}

export interface DebriefRoomInfo {
  active: boolean;
  participantCount: number;
  memberCount: number;
  hostNames: string[];
  guestAllowed: boolean;
  viewer: DebriefViewer | null;
}

export interface DebriefSession {
  kind?: "debrief" | "plan";
  code: string;
  url: string;
  token: string;
  identity: string;
  /** Display name in the room (a guest's nickname included). */
  name?: string;
  isHost: boolean;
  /** Joined with the presenter role already held (see `DebriefPresenter`). */
  isPresenter?: boolean;
  isCreator?: boolean;
  hardMuted: boolean;
  hasOtherHost?: boolean;
  mock?: boolean;
}

/**
 * The one participant a host has handed the replay to. They can drive the
 * sync like a host, but have none of the host's moderation rights.
 */
export interface DebriefPresenter {
  identity: string;
  name: string;
  isLocal: boolean;
}

function nameSortKey(name: string): string {
  return name.trim().normalize("NFKC").toLowerCase();
}

/**
 * Participant list order: hosts first, then by name. People take turns going
 * down this list, so it must be identical in every browser. Don't use
 * `localeCompare` / `Intl` here: they follow the browser's language (a Russian
 * browser puts Cyrillic names before Latin ones, an English one after).
 */
export function compareParticipants(
  a: { identity: string; name: string; isHost: boolean },
  b: { identity: string; name: string; isHost: boolean },
): number {
  if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
  const an = nameSortKey(a.name);
  const bn = nameSortKey(b.name);
  if (an !== bn) return an < bn ? -1 : 1;
  if (a.identity === b.identity) return 0;
  return a.identity < b.identity ? -1 : 1;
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
  hostIdentity: string;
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
  /** Set on the packet that takes control (not on heartbeats). */
  takeover?: boolean;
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
  requestSync: (destinationIdentities?: string[]) => void;
}

export async function fetchDebriefMe(): Promise<DebriefMeResponse> {
  const res = await fetch("/api/debrief/me", { cache: "no-store" });
  if (!res.ok) {
    return { configured: false, viewer: null };
  }
  return (await res.json()) as DebriefMeResponse;
}

export async function inspectDebriefRoom(): Promise<{
  status: number;
  data?: DebriefRoomInfo;
  error?: string;
}> {
  const res = await fetch("/api/debrief", {
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return { status: res.status, error: err.error || `HTTP ${res.status}` };
  }
  return { status: res.status, data: (await res.json()) as DebriefRoomInfo };
}

export async function joinDebriefRoom(nickname?: string): Promise<{
  status: number;
  session?: DebriefSession;
  error?: string;
}> {
  const res = await fetch("/api/debrief/join", {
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
  action: "mute" | "unmute" | "kick" | "end" | "present" | "unpresent",
  targetIdentity?: string,
): Promise<void> {
  const res = await fetch("/api/debrief/moderate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, targetIdentity }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
}
