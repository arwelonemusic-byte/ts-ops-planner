"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { OpforGame } from "@/lib/opforMessages";
import type { OpforEntry, OpforMark, OrderKind, Roe } from "@/lib/opforTypes";

// Browser side of Opfor PL: takes the seat with the one-time token from the
// in-game /opforpl link, then follows the session over Server-Sent Events.

export type OpforStatus =
  | "connecting"
  | "ready"
  | "login"
  | "invalid"
  | "taken"
  | "no_session"
  | "lost_seat"
  | "error";

/** Game link counts as lost when its last poll is older than this. */
const LINK_LOST_MS = 10_000;

export interface OrderInput {
  gid: number;
  kind: OrderKind;
  x?: number;
  z?: number;
  r?: number;
  /** Route of a move or the two ends of a defence line, see OpforData */
  pts?: number[];
  cycle?: 1;
  slow?: 1;
  dir?: number;
  roe?: Roe;
  /** msg */
  text?: string;
  /** strike: number of rounds */
  n?: number;
}

export interface OpforLink {
  status: OpforStatus;
  log: OpforEntry[];
  marks: OpforMark[];
  /** null until the game server has polled at least once. */
  linkOk: boolean | null;
  /** null until then, too. */
  game: OpforGame | null;
  /** Server clock, refreshed every few seconds. Report ages count from it. */
  now: number;
  order: (o: OrderInput) => Promise<"ok" | "rate" | "error">;
  mark: (key: string, on: boolean) => void;
}

const byseq = (a: OpforEntry, b: OpforEntry) => a.seq - b.seq;

export function useOpfor(code: string, token: string | null): OpforLink {
  const [status, setStatus] = useState<OpforStatus>("connecting");
  const [log, setLog] = useState<OpforEntry[]>([]);
  const [marks, setMarks] = useState<OpforMark[]>([]);
  const [linkOk, setLinkOk] = useState<boolean | null>(null);
  const [game, setGame] = useState<OpforGame | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const linkRef = useRef({ ageMs: null as number | null, heardAt: 0, offset: 0 });
  const api = `/api/opfor/${encodeURIComponent(code)}`;

  useEffect(() => {
    let cancelled = false;
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const noteLink = (d: { linkAgeMs: number | null; now: number }) => {
      linkRef.current = {
        ageMs: d.linkAgeMs,
        heardAt: Date.now(),
        offset: d.now - Date.now(),
      };
    };
    const on = <T,>(name: string, fn: (d: T) => void) =>
      es!.addEventListener(name, (ev) => fn(JSON.parse((ev as MessageEvent).data) as T));

    const open = () => {
      if (cancelled) return;
      es = new EventSource(`${api}/stream`);
      on<{ log: OpforEntry[]; marks: OpforMark[]; game: OpforGame | null; linkAgeMs: number | null; now: number }>(
        "init",
        (d) => {
          setLog(d.log);
          setMarks(d.marks);
          setGame(d.game);
          noteLink(d);
          setNow(d.now);
          setStatus("ready");
        },
      );
      on<{ entry: OpforEntry }>("entry", ({ entry }) => {
        setLog((prev) => {
          if (prev.some((e) => e.seq === entry.seq)) return prev;
          const next = [...prev, entry];
          // Two writers (orders, reports) can finish out of order.
          return prev.length && prev[prev.length - 1].seq > entry.seq ? next.sort(byseq) : next;
        });
        setNow((n) => Math.max(n, entry.at));
      });
      on<{ key: string; at: number | null }>("mark", ({ key, at }) => {
        setMarks((prev) => {
          const rest = prev.filter((m) => m.key !== key);
          return at === null ? rest : [...rest, { key, at }];
        });
      });
      on<{ game: OpforGame }>("game", (d) => setGame(d.game));
      on("ping", noteLink);
      es.addEventListener("seat", () => {
        es?.close();
        setStatus("lost_seat");
      });
      es.onerror = () => {
        // EventSource reconnects by itself while CONNECTING. CLOSED means the
        // server refused (seat gone, server restarted): claim again.
        if (es?.readyState === EventSource.CLOSED && !cancelled) {
          retry = setTimeout(claim, 3000);
        }
      };
    };

    const claim = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`${api}/claim`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(token ? { k: token } : {}),
        });
        if (cancelled) return;
        if (res.ok) return open();
        const err = ((await res.json().catch(() => ({}))) as { error?: string }).error;
        if (err === "login" || err === "invalid" || err === "taken" || err === "no_session") {
          setStatus(err);
          return;
        }
      } catch {
        if (cancelled) return;
      }
      setStatus("error");
      retry = setTimeout(claim, 5000);
    };
    void claim();

    const tick = setInterval(() => {
      const { ageMs, heardAt, offset } = linkRef.current;
      setLinkOk(ageMs === null ? null : ageMs + (Date.now() - heardAt) < LINK_LOST_MS);
      setNow((n) => {
        const t = Date.now() + offset;
        return t - n > 5000 ? t : n;
      });
    }, 1000);

    return () => {
      cancelled = true;
      es?.close();
      if (retry) clearTimeout(retry);
      clearInterval(tick);
    };
  }, [api, token]);

  const order = useCallback<OpforLink["order"]>(
    async (o) => {
      try {
        const res = await fetch(`${api}/order`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(o),
        });
        return res.ok ? "ok" : res.status === 429 ? "rate" : "error";
      } catch {
        return "error";
      }
    },
    [api],
  );

  const mark = useCallback<OpforLink["mark"]>(
    (key, on) => {
      // The stream echoes the mark back; a failed request simply changes nothing.
      void fetch(`${api}/mark`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, on }),
      }).catch(() => {});
    },
    [api],
  );

  return { status, log, marks, linkOk, game, now, order, mark };
}
