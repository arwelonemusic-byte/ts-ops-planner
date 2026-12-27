import { NextRequest, NextResponse } from "next/server";
import { checkRecorderAuth } from "@/lib/recorderAuth";

// Basic Auth gate — recorder endpoints only. The commander-facing surface
// (pages, plan POST, all reads) is deliberately public: a plan's 6-char
// code is the capability token for reading, and plan codes stopped being a
// write capability when client-supplied codes were removed from POST
// /api/plans (server-mint only — nothing to overwrite). The only writers
// that remain privileged are the TS Replay recorder's POSTs, whose secret
// lives in ts_replay.json on the game server — keeping auth there costs no
// user any UX and stops strangers from creating/appending replay rows.

function unauthorized(): NextResponse {
  return new NextResponse("Authentication required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="TS Ops Planner", charset="UTF-8"',
    },
  });
}

export function middleware(req: NextRequest) {
  // Reads on the replay endpoints stay public (recent list + by-code); the
  // live-session lock is applied inside those route handlers.
  if (req.method === "GET") return NextResponse.next();
  // Cookie-authenticated (Hub admins), checked in the route itself.
  if (req.nextUrl.pathname.endsWith("/unlock")) return NextResponse.next();

  const verdict = checkRecorderAuth(req.headers.get("authorization"));
  if (verdict === "unconfigured") {
    // Dev convenience: running `next dev` locally without env vars shouldn't
    // require auth. In production, missing vars means the deploy was
    // misconfigured — fail closed on recorder writes so we don't silently
    // ship an open recorder endpoint.
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    return new NextResponse("Planner auth not configured", { status: 503 });
  }
  if (verdict !== "ok") return unauthorized();
  return NextResponse.next();
}

export const config = {
  // Only the game server's endpoints flow through the auth gate: the replay
  // recorder and the Platoon Net / Opfor PL polls. The admin-only replay unlock is a POST
  // under /api/replays too, so it is exempted in the function above. Pages,
  // plan routes, and static assets are fully public.
  matcher: ["/api/replays", "/api/replays/:path*", "/api/pl/:code/sync", "/api/opfor/:code/sync"],
};
