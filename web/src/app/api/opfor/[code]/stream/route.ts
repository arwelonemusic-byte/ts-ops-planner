import { NextRequest, NextResponse } from "next/server";
import { requireOpforSeat } from "@/lib/opforAuth";
import { getGame } from "@/lib/opforMessages";
import {
  getOpforSession,
  listMarks,
  listOpforLog,
  subscribeOpfor,
  type OpforEvent,
} from "@/lib/opforNet";

export const dynamic = "force-dynamic";

const PING_MS = 4000;

// Server-Sent Events for the seated Opfor PL: `init` (whole log + marks),
// then `entry` / `mark` / `seat` / `game`, and a `ping` with the age of the game
// server's last poll and the server clock (report ages are shown against it).
// An open stream is also what tells the game that the PL is present.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  const seat = await requireOpforSeat(code);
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
      const link = (lastSyncAt: number | null | undefined) => ({
        now: Date.now(),
        linkAgeMs: lastSyncAt ? Math.max(0, Date.now() - lastSyncAt) : null,
      });

      // Subscribe before reading history, buffer what arrives in between,
      // then drop anything the history already holds.
      const pending: OpforEvent[] = [];
      let live = false;
      const onEvent = (e: OpforEvent) => {
        if (!live) {
          pending.push(e);
          return;
        }
        if (e.type === "seat") {
          if (e.plUserId === userId) return;
          send("seat", { lost: true });
          close();
          return;
        }
        send(e.type, e);
      };
      const unsubscribe = subscribeOpfor(code, onEvent);

      const ping = setInterval(async () => {
        try {
          send("ping", link((await getOpforSession(code))?.lastSyncAt));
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
      if (req.signal.aborted) return close();
      req.signal.addEventListener("abort", close);

      try {
        const log = await listOpforLog(code);
        const marks = await listMarks(code);
        const session = await getOpforSession(code);
        const lastSeq = log.length ? log[log.length - 1].seq : 0;
        send("init", { ...link(session?.lastSyncAt), plName: session?.plName ?? null, log, marks, game: getGame(code) });
        live = true;
        for (const e of pending) {
          if (e.type === "entry" && e.entry.seq <= lastSeq) continue;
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
