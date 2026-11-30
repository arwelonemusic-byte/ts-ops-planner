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
