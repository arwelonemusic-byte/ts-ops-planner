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
}

const roleKey = (r: string) => r.toLowerCase().replace(/[\s_-]+/g, "");
const parseList = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

function checkIsAdmin(userId: string, roles: string[]): boolean {
  const adminIds = parseList(process.env.HUB_ADMIN_IDS);
  if (adminIds.includes(userId)) return true;
  const adminRoles = parseList(process.env.HUB_ADMIN_ROLES);
  if (adminRoles.length === 0) return false;
  return roles.some((r) => adminRoles.some((t) => roleKey(t) === roleKey(r)));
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
    const roles = Array.isArray(s.roles) ? s.roles.map(String) : [];
    const displayName = String(s.displayName || s.username || s.userId);
    const avatarUrl = s.avatar
      ? `https://cdn.discordapp.com/avatars/${s.userId}/${s.avatar}.png?size=64`
      : null;

    return {
      discordId: String(s.userId),
      displayName,
      avatarUrl,
      isAdmin: checkIsAdmin(String(s.userId), roles),
    };
  } catch {
    return null;
  }
}
