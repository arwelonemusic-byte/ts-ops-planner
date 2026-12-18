"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PlKind, PlMessage, PlSquad } from "@/lib/plTypes";

// Browser side of Platoon Net (see lib/plNet.ts): takes the platoon leader
// seat with the one-time token from the in-game /remotepl link, then follows
// the session over Server-Sent Events.

export type PlNetStatus =
  | "connecting"
  | "ready"
  | "login" // not signed in with Discord
  | "invalid" // no token, or it was already used
  | "taken" // someone else holds the seat
  | "no_session" // the game never opened the net for this code
  | "lost_seat" // a new /remotepl link replaced this seat
  | "error";

/** Game link counts as lost when its last poll is older than this. */
const LINK_LOST_MS = 10_000;

export interface PlatoonNet {
  status: PlNetStatus;
  plName: string | null;
  roster: PlSquad[];
  messages: PlMessage[];
  /** null until the game server has polled at least once. */
  linkOk: boolean | null;
  send: (
    squad: string | null,
    kind: PlKind,
    body: string,
  ) => Promise<"ok" | "rate" | "error">;
}

export function usePlatoonNet(code: string | null, token: string | null): PlatoonNet {
  const [status, setStatus] = useState<PlNetStatus>("connecting");
  const [plName, setPlName] = useState<string | null>(null);
  const [roster, setRoster] = useState<PlSquad[]>([]);
  const [messages, setMessages] = useState<PlMessage[]>([]);
  const [linkOk, setLinkOk] = useState<boolean | null>(null);
  // Age of the game's last poll as last reported, and when we heard it.
  const linkRef = useRef<{ ageMs: number | null; heardAt: number }>({
    ageMs: null,
    heardAt: 0,
  });

  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const noteLink = (ageMs: number | null) => {
      linkRef.current = { ageMs, heardAt: Date.now() };
    };

    const open = () => {
      if (cancelled) return;
      es = new EventSource(`/api/pl/${encodeURIComponent(code)}/stream`);
      es.addEventListener("init", (ev) => {
        const d = JSON.parse((ev as MessageEvent).data) as {
          roster: PlSquad[];
          plName: string | null;
          linkAgeMs: number | null;
          messages: PlMessage[];
        };
        setRoster(d.roster);
        setPlName(d.plName);
        setMessages(d.messages);
        noteLink(d.linkAgeMs);
        setStatus("ready");
      });
      es.addEventListener("msg", (ev) => {
        const { msg } = JSON.parse((ev as MessageEvent).data) as { msg: PlMessage };
        setMessages((prev) =>
          prev.some((m) => m.seq === msg.seq) ? prev : [...prev, msg],
        );
      });
      es.addEventListener("update", (ev) => {
        const u = JSON.parse((ev as MessageEvent).data) as {
          seq: number;
          delivered: boolean;
          ackedAt: number | null;
        };
        setMessages((prev) =>
          prev.map((m) =>
            m.seq === u.seq ? { ...m, delivered: u.delivered, ackedAt: u.ackedAt } : m,
          ),
        );
      });
      es.addEventListener("roster", (ev) => {
        setRoster((JSON.parse((ev as MessageEvent).data) as { roster: PlSquad[] }).roster);
      });
      es.addEventListener("ping", (ev) => {
        noteLink(
          (JSON.parse((ev as MessageEvent).data) as { linkAgeMs: number | null }).linkAgeMs,
        );
      });
      es.addEventListener("seat", () => {
        es?.close();
        setStatus("lost_seat");
      });
      es.onerror = () => {
        // EventSource reconnects by itself while CONNECTING. CLOSED means the
        // server refused (seat gone, server restarted): go through claim again.
        if (es?.readyState === EventSource.CLOSED && !cancelled) {
          retry = setTimeout(claim, 3000);
        }
      };
    };

    const claim = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`/api/pl/${encodeURIComponent(code)}/claim`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(token ? { k: token } : {}),
        });
        if (cancelled) return;
        if (res.ok) {
          open();
          return;
        }
        const err = ((await res.json().catch(() => ({}))) as { error?: string }).error;
        if (err === "login" || err === "invalid" || err === "taken" || err === "no_session") {
          setStatus(err);
        } else {
          setStatus("error");
        }
      } catch {
        if (!cancelled) {
          setStatus("error");
          retry = setTimeout(claim, 5000);
        }
      }
    };

    void claim();

    // Re-evaluate the link between pings, so "lost" shows on time even when
    // the stream itself stalls.
    const tick = setInterval(() => {
      const { ageMs, heardAt } = linkRef.current;
      if (ageMs === null) setLinkOk(null);
      else setLinkOk(ageMs + (Date.now() - heardAt) < LINK_LOST_MS);
    }, 1000);

    return () => {
      cancelled = true;
      es?.close();
      if (retry) clearTimeout(retry);
      clearInterval(tick);
    };
  }, [code, token]);

  const send = useCallback<PlatoonNet["send"]>(
    async (squad, kind, body) => {
      if (!code) return "error";
      try {
        const res = await fetch(`/api/pl/${encodeURIComponent(code)}/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ squad, kind, body }),
        });
        if (res.ok) return "ok";
        return res.status === 429 ? "rate" : "error";
      } catch {
        return "error";
      }
    },
    [code],
  );

  return { status, plName, roster, messages, linkOk, send };
}
