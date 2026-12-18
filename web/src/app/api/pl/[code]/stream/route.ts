import { NextRequest, NextResponse } from "next/server";
import { requireSeat } from "@/lib/plAuth";
import { getSession, listMessages, subscribe, type PlEvent } from "@/lib/plNet";

export const dynamic = "force-dynamic";

const PING_MS = 4000;

// Server-Sent Events for the seated platoon leader: `init` (session +
// history), then `msg` / `update` / `roster` / `seat` as they happen, and a
// `ping` every few seconds carrying the age of the game server's last poll
// (drives the "Game link" pill and keeps proxies from closing the stream).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const seat = await requireSeat(code);
  if (seat instanceof NextResponse) return seat;
  const userId = seat.viewer.discordId;

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          close();
        }
      };
      const linkAge = (lastSyncAt: number | null) =>
        lastSyncAt === null ? null : Math.max(0, Date.now() - lastSyncAt);

      // Subscribe before reading history, buffer what arrives in between,
      // then drop anything the history already holds.
      const pending: PlEvent[] = [];
      let live = false;
      const onEvent = (e: PlEvent) => {
        if (!live) {
          pending.push(e);
          return;
        }
        if (e.type === "seat" && e.plUserId !== userId) {
          // A new /remotepl link was issued or someone else took the seat.
          send("seat", { lost: true });
          close();
          return;
        }
        send(e.type, e);
      };
      const unsubscribe = subscribe(code, onEvent);

      const ping = setInterval(async () => {
        try {
          const s = await getSession(code);
          send("ping", { linkAgeMs: linkAge(s?.lastSyncAt ?? null) });
        } catch {
          // Next tick retries.
        }
      }, PING_MS);

      function close() {
        if (closed) return;
        closed = true;
        clearInterval(ping);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      }
      cleanup = close;
      req.signal.addEventListener("abort", close);

      try {
        const messages = await listMessages(code);
        const session = await getSession(code);
        const lastSeq = messages.length ? messages[messages.length - 1].seq : 0;
        send("init", {
          roster: session?.roster ?? [],
          plName: session?.plName ?? null,
          linkAgeMs: linkAge(session?.lastSyncAt ?? null),
          messages,
        });
        live = true;
        for (const e of pending) {
          if (e.type === "msg" && e.msg.seq <= lastSeq) continue;
          onEvent(e);
        }
      } catch {
        send("error", { error: "history" });
        close();
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
