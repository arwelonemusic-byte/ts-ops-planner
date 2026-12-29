"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/components/LanguageProvider";
import { Icon } from "@/components/opfor/icons";
import { ToolPanel } from "@/components/opfor/OpforToolbar";
import { FOCUS, HOVER_DARK } from "@/components/opfor/ui";
import { MESSAGE_MAX, messageText, type OpforGame } from "@/lib/opforMessages";
import type { OpforEntry } from "@/lib/opforTypes";
import type { OpforLink } from "@/lib/useOpfor";

// Messages between the PL and the admins in the game. Not radio: they have
// their own panel and never show in the log or on the map.

const READ_KEY = "ts-opfor-msg-read-v1";
/** How long a new message is announced at the bottom of the screen while the panel is closed. */
const NOTICE_MS = 10_000;
/** Characters left from which the counter shows. */
const COUNT_FROM = 60;

/** Last message he has seen. One session at a time is enough. */
function loadRead(code: string): number {
  try {
    const saved = JSON.parse(localStorage.getItem(READ_KEY) ?? "{}") as { code?: string; seq?: number };
    return saved.code === code && typeof saved.seq === "number" ? saved.seq : 0;
  } catch {
    return 0; // on the server, or blocked storage
  }
}

export interface OpforInbox {
  messages: OpforEntry[];
  unread: number;
  /** Just came in while the panel was closed. */
  fresh: OpforEntry | null;
  /** What he is writing. It outlives the panel. */
  text: string;
  setText: (text: string) => void;
}

export function useOpforMessages(code: string, log: OpforEntry[], ready: boolean, open: boolean): OpforInbox {
  const messages = useMemo(() => log.filter((e) => e.kind === "msg"), [log]);
  const received = useMemo(() => messages.filter((e) => e.dir === "net"), [messages]);
  const newest = received[received.length - 1] ?? null;
  const last = newest?.seq ?? 0;
  const [text, setText] = useState("");

  const [read, setRead] = useState(() => loadRead(code));
  if (open && last > read) setRead(last);
  useEffect(() => {
    if (!read) return;
    try {
      localStorage.setItem(READ_KEY, JSON.stringify({ code, seq: read }));
    } catch {
      // Not saved, still read.
    }
  }, [code, read]);

  // What was there when the page opened is only unread, not news.
  const [announced, setAnnounced] = useState<number | null>(null);
  if (ready && announced === null) setAnnounced(last);
  useEffect(() => {
    if (!last) return;
    const id = setTimeout(() => setAnnounced(last), NOTICE_MS);
    return () => clearTimeout(id);
  }, [last]);

  return {
    messages,
    unread: received.filter((e) => e.seq > read).length,
    fresh: !open && announced !== null && last > Math.max(announced, read) ? newest : null,
    text,
    setText,
  };
}

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function OpforMessages({
  inbox,
  game,
  linkOk,
  closed,
  send,
  onClose,
}: {
  inbox: OpforInbox;
  game: OpforGame | null;
  linkOk: boolean | null;
  /** After /opforpl off nobody reads them. */
  closed: boolean;
  send: OpforLink["order"];
  onClose: () => void;
}) {
  const { t } = useT();
  const { messages, text, setText } = inbox;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"rate" | "error" | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const oldMod = !!game && game.admins === null;
  const canWrite = !closed && !oldMod;

  useEffect(() => {
    if (canWrite) inputRef.current?.focus();
  }, [canWrite]);

  const left = MESSAGE_MAX - [...text].length;
  const ready = canWrite && !busy && left >= 0 && !!messageText(text);

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    const result = await send({ gid: 0, kind: "msg", text });
    setBusy(false);
    if (result === "ok") setText("");
    else setError(result);
    inputRef.current?.focus();
  };

  const note = closed
    ? t("opfor.sys.closed")
    : oldMod
      ? t("opfor.msg.oldMod")
      : linkOk === false
        ? t("opfor.msg.noLink")
        : game?.admins === 0
          ? t("opfor.msg.noAdmin")
          : null;

  return (
    <ToolPanel title={t("opfor.messages")} onClose={onClose}>
      {/* column-reverse keeps the newest one in view until he scrolls up. */}
      <div className="flex-1 min-h-0 px-[10px] pt-1 pb-[10px] overflow-y-auto [scrollbar-color:#4a545c_transparent] [scrollbar-width:thin] flex flex-col-reverse">
        <ol role="log" aria-label={t("opfor.messages")} className="flex flex-col gap-[6px]">
          {messages.length === 0 && <li className="px-1 py-1 text-white/75">{t("opfor.msg.empty")}</li>}
          {messages.map((e) => {
            const mine = e.dir === "pl";
            const arrived = !!game && game.ack >= e.seq;
            return (
              <li key={e.seq} className={`px-[10px] pt-[6px] pb-2 rounded-[10px] ${mine ? "ml-6 bg-[#39424a]" : "mr-6 bg-[#14181a]"}`}>
                <span className="flex items-baseline gap-2">
                  <span className={`flex-1 min-w-0 break-words font-medium ${mine ? "text-[#f4db50]" : ""}`}>
                    {mine ? t("opfor.msg.you") : t("opfor.msg.gso")}
                  </span>
                  <span className="text-[12px] leading-[16px] text-white/70 tabular-nums">{clock(e.at)}</span>
                </span>
                <span className="block break-words">{e.data.text}</span>
                {mine && (
                  <span className={`mt-[2px] flex items-center gap-[5px] text-[12px] leading-[16px] font-medium ${arrived ? "text-white/75" : "text-[#f4c84a]"}`}>
                    <Icon name={arrived ? "ok" : "wait"} size={15} stroke={2.25} />
                    {t(arrived ? "opfor.msg.delivered" : "opfor.msg.sent")}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      <form
        className="shrink-0 px-[10px] pt-[10px] pb-[10px] border-t border-[#2e3439] flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {note && (
          <p role="status" className="px-1 text-[12px] leading-[16px] text-[#f4db50]">
            {note}
          </p>
        )}
        <textarea
          ref={inputRef}
          rows={3}
          value={text}
          readOnly={busy}
          disabled={!canWrite}
          aria-label={t("opfor.msg.write")}
          placeholder={t("opfor.msg.write")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // The message is one line, so Enter always sends. Not while an input method is still composing.
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat) void submit();
            }
            if (e.key === "Escape") e.currentTarget.blur();
          }}
          className={`w-full resize-none [scrollbar-color:#4a545c_transparent] [scrollbar-width:thin] px-[10px] py-2 rounded-[10px] bg-[#14181a] border border-[#2e3439] placeholder:text-white/60 disabled:opacity-50 ${FOCUS}`}
        />
        <div className="flex items-center gap-2">
          <span role="status" className={`flex-1 px-1 text-[12px] leading-[16px] ${error || left < 0 ? "text-[#f58a80]" : "text-white/75"}`}>
            {error ? t(error === "rate" ? "opfor.err.rate" : "opfor.msg.failed") : left < 0 ? t("opfor.msg.tooLong", { n: -left }) : left <= COUNT_FROM ? t("opfor.msg.left", { n: left }) : ""}
          </span>
          <button
            type="submit"
            disabled={!ready}
            className={`h-9 px-4 rounded-[10px] font-bold bg-[#f4db50] text-[#202427] disabled:bg-[#3a4249] disabled:text-white/50 ${HOVER_DARK} ${FOCUS}`}
          >
            {t("opfor.msg.send")}
          </button>
        </div>
      </form>
    </ToolPanel>
  );
}
