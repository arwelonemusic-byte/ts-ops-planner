// Basic Auth check for the game server's writers (TS Replay recorder and
// the Platoon Net poll). Pure: used by middleware.ts and by route handlers
// that let the recorder's credentials through a read gate.

function constantTimeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** "ok" | "bad" (missing or wrong credentials) | "unconfigured" (no env). */
export function checkRecorderAuth(header: string | null): "ok" | "bad" | "unconfigured" {
  const user = process.env.PLANNER_USER;
  const pass = process.env.PLANNER_PASS;
  if (!user || !pass) return "unconfigured";
  if (!header || !header.toLowerCase().startsWith("basic ")) return "bad";
  let decoded = "";
  try {
    decoded = atob(header.slice(6).trim());
  } catch {
    return "bad";
  }
  const sep = decoded.indexOf(":");
  if (sep < 0) return "bad";
  const ok =
    constantTimeEq(decoded.slice(0, sep), user) && constantTimeEq(decoded.slice(sep + 1), pass);
  return ok ? "ok" : "bad";
}
