import { jwtVerify } from "jose";
import { cookies } from "next/headers";

const SESSION_COOKIE_NAME = "ts_auth";

interface SessionPayload {
  userId: string;
  username: string;
  displayName: string;
  avatar: string | null;
  roles: string[];
}

export interface DebriefViewer {
  discordId: string;
  displayName: string;
  avatarUrl: string | null;
  isAdmin: boolean;
  isEventAdmin: boolean;
  canHost: boolean;
}

const roleKey = (r: string) => r.toLowerCase().replace(/[\s_-]+/g, "");
const parseList = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

function matchesList(
  userId: string,
  roles: string[],
  idsEnv: string | undefined,
  rolesEnv: string | undefined,
): boolean {
  const ids = parseList(idsEnv);
  if (ids.includes(userId)) return true;
  const targetRoles = parseList(rolesEnv);
  if (targetRoles.length === 0) return false;
  return roles.some((r) => targetRoles.some((t) => roleKey(t) === roleKey(r)));
}

/**
 * Reads the shared `ts_auth` HS256 cookie set by TS Hub (`Domain=tacticalshift.ru`).
 * Returns null if the user is not logged in or the token is invalid.
 */
export async function getViewer(): Promise<DebriefViewer | null> {
  const secretStr = process.env.TS_AUTH_SECRET;
  if (!secretStr) {
    if (process.env.NODE_ENV !== "production") {
      return {
        discordId: "dev-admin",
        displayName: "Dev Admin",
        avatarUrl: null,
        isAdmin: true,
        isEventAdmin: true,
        canHost: true,
      };
    }
    return null;
  }

  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  try {
    const secret = new TextEncoder().encode(secretStr);
    const { payload } = await jwtVerify(token, secret);
    const s = payload as unknown as SessionPayload;
    if (!s?.userId) return null;
    const userId = String(s.userId);
    const roles = Array.isArray(s.roles) ? s.roles.map(String) : [];
    const displayName = String(s.displayName || s.username || s.userId);
    const avatarUrl = s.avatar
      ? `https://cdn.discordapp.com/avatars/${userId}/${s.avatar}.png?size=64`
      : null;

    const isAdmin = matchesList(
      userId,
      roles,
      process.env.HUB_ADMIN_IDS,
      process.env.HUB_ADMIN_ROLES,
    );
    const isEventAdmin =
      isAdmin ||
      matchesList(
        userId,
        roles,
        process.env.HUB_EVENT_ADMIN_IDS,
        process.env.HUB_EVENT_ADMIN_ROLES,
      );
    const canHost =
      isEventAdmin ||
      matchesList(
        userId,
        roles,
        process.env.DEBRIEF_HOST_IDS,
        process.env.DEBRIEF_HOST_ROLES,
      );

    return {
      discordId: userId,
      displayName,
      avatarUrl,
      isAdmin,
      isEventAdmin,
      canHost,
    };
  } catch {
    return null;
  }
}
