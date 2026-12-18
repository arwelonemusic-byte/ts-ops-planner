"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useT } from "@/components/LanguageProvider";
import { HUB_URL } from "@/lib/hubLink";
import { PL_BODY_MAX, type PlMessage, type PlSquad } from "@/lib/plTypes";
import type { PlatoonNet } from "@/lib/usePlatoonNet";

// Remote platoon leader's comms panel (see lib/plNet.ts): the session's
// traffic as a chat-style log, addressee chips and a compose box. Floating
// card on the right of the map.

// One colour per squad, in roster order, so a squad is recognisable at a
// glance in the log and in the addressee row.
const SQUAD_COLORS = [
  "#7db4ff",
  "#b9a0ff",
  "#4fd0c7",
  "#f29ac0",
  "#f0a04b",
  "#9ad97a",
  "#ff9d8a",
  "#c9d2da",
];
const OK = "#7ad99a";
const BAD = "#f26f63";

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function squadColor(roster: PlSquad[], name: string | null): string {
  const i = roster.findIndex((s) => s.name === name);
  return i < 0 ? "#c9d2da" : SQUAD_COLORS[i % SQUAD_COLORS.length];
}

export function PlatoonNetPanel({
  code,
  token,
  net,
}: {
  code: string;
  /** The link's one-time token, kept so a Discord sign-in can come back with it. */
  token: string | null;
  net: PlatoonNet;
}) {
  const { t } = useT();
  const [picked, setTo] = useState<string | null>(null); // null = all squads
  // The addressed squad can leave the roster (everyone left the group).
  const to = picked !== null && net.roster.some((s) => s.name === picked) ? picked : null;
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true); // follow the newest line unless scrolled up

  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [net.messages]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setSendError(null);
    const result = await net.send(to, "text", body);
    setSending(false);
    if (result === "ok") {
      setDraft("");
      stickRef.current = true;
    } else {
      setSendError(result === "rate" ? t("pl.err.rate") : t("pl.err.send"));
    }
  }

  const toLabel = to ?? t("pl.all");
  const ready = net.status === "ready";

  return (
    <aside
      aria-label={t("pl.title")}
      className="absolute z-[1500] right-2 left-2 top-2 bottom-2 md:left-auto md:right-4 md:top-4 md:bottom-4 md:w-[360px] flex flex-col bg-[#202427] border border-[#2e3439] rounded-[12px] overflow-hidden shadow-[0px_16px_32px_0px_rgba(0,0,0,0.45)]"
    >
      <div className="px-4 pt-[14px] pb-3 border-b border-[#2e3439] flex flex-col gap-1 shrink-0">
        <div className="flex items-center gap-2">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden fill="none" stroke="#f4db50" strokeWidth="1.6" strokeLinecap="round">
            <path d="M8 9.5v5" />
            <circle cx="8" cy="7.5" r="1.6" fill="#f4db50" stroke="none" />
            <path d="M5 10.5a4 4 0 0 1 0-6M11 4.5a4 4 0 0 1 0 6M2.8 12.6a7 7 0 0 1 0-10.2M13.2 2.4a7 7 0 0 1 0 10.2" />
          </svg>
          <span className="text-[14px] leading-[20px] font-medium text-white">{t("pl.title")}</span>
          {ready && <LinkPill linkOk={net.linkOk} />}
        </div>
        <div className="text-[11px] leading-[15px] text-white/55">
          <span className="font-mono tracking-wide text-white/75">{code}</span>
          {ready && net.plName ? ` · ${t("pl.seat", { name: net.plName })}` : ""}
        </div>
      </div>

      {!ready ? (
        <StatusBody status={net.status} code={code} token={token} />
      ) : (
        <>
          <div
            ref={logRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
            className="flex-1 min-h-0 overflow-y-auto p-[10px] flex flex-col gap-2"
          >
            {/* Pushes a short log to the bottom of the card. */}
            <div className="flex-1" />
            {net.messages.length === 0 && (
              <p className="px-3 py-6 text-center text-[13px] leading-[18px] text-white/50">
                {net.linkOk === null ? t("pl.emptyWaiting") : t("pl.empty")}
              </p>
            )}
            {net.messages.map((m) => (
              <LogLine key={m.seq} m={m} roster={net.roster} />
            ))}
          </div>

          <form
            onSubmit={submit}
            className="border-t border-[#2e3439] px-[14px] pt-3 pb-[14px] flex flex-col gap-[10px] shrink-0"
          >
            <div className="flex flex-col gap-[6px]">
              <span className="text-[11px] leading-[15px] text-white/55">{t("pl.to")}</span>
              <div className="flex flex-wrap gap-[6px]">
                <Chip label={t("pl.all")} active={to === null} color="#ffffff" onClick={() => setTo(null)} />
                {net.roster.map((s) => (
                  <Chip
                    key={s.id}
                    label={s.name}
                    title={s.leader}
                    active={to === s.name}
                    color={squadColor(net.roster, s.name)}
                    onClick={() => setTo(s.name)}
                  />
                ))}
              </div>
            </div>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value.replace(/[\r\n]+/g, " ").slice(0, PL_BODY_MAX))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
              maxLength={PL_BODY_MAX}
              aria-label={t("pl.send", { to: toLabel })}
              placeholder={t("pl.placeholder")}
              className="w-full h-[64px] resize-none px-[10px] py-2 rounded-[8px] bg-[#14181a] border border-[#2e3439] text-white text-[13px] leading-[18px] placeholder:text-white/40 focus:outline-none focus:border-[#f4db50]/60"
            />
            <div className="flex items-center gap-[10px]">
              <span className="font-mono text-[11px] text-white/55">
                {draft.length} / {PL_BODY_MAX}
              </span>
              {sendError ? (
                <span className="text-[11px] text-[#f26f63]">{sendError}</span>
              ) : (
                <span className="text-[11px] text-white/50">{t("pl.enterSends")}</span>
              )}
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                className="ml-auto h-[36px] px-4 rounded-[8px] bg-[#f4db50] text-[#202427] text-[13px] font-medium flex items-center gap-2 transition-colors hover:bg-[#f9e278] disabled:bg-[#2e3439] disabled:text-white/30 disabled:cursor-not-allowed"
              >
                {t("pl.send", { to: toLabel })}
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="currentColor">
                  <path d="M1.2 1.4 15 8 1.2 14.6l1.6-5.4L9 8 2.8 6.8 1.2 1.4Z" />
                </svg>
              </button>
            </div>
          </form>
        </>
      )}
    </aside>
  );
}

function LinkPill({ linkOk }: { linkOk: boolean | null }) {
  const { t } = useT();
  const color = linkOk === null ? "rgba(255,255,255,0.6)" : linkOk ? OK : BAD;
  const label =
    linkOk === null ? t("pl.link.waiting") : linkOk ? t("pl.link.ok") : t("pl.link.lost");
  return (
    <span
      role="status"
      className="ml-auto flex items-center gap-[6px] h-[22px] px-2 rounded-full text-[11px] font-medium"
      style={{ color, background: linkOk === false ? "rgba(242,111,99,0.14)" : linkOk ? "rgba(122,217,154,0.12)" : "rgba(255,255,255,0.08)" }}
    >
      <span className="w-[6px] h-[6px] rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

function Chip({
  label,
  title,
  active,
  color,
  onClick,
}: {
  label: string;
  title?: string;
  active: boolean;
  color: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className="h-[28px] px-[10px] rounded-[6px] font-mono text-[12px] font-bold transition-colors"
      style={
        active
          ? { background: "#f4db50", color: "#202427" }
          : { background: "#2e3439", color }
      }
    >
      {label}
    </button>
  );
}

function LogLine({ m, roster }: { m: PlMessage; roster: PlSquad[] }) {
  const { t } = useT();

  if (m.dir === "sys") {
    const text =
      m.kind === "leader" && m.author && m.squad
        ? t("pl.sys.leader", { name: m.author, squad: m.squad })
        : m.body;
    return (
      <div className="flex items-center gap-2 px-[2px] py-[2px] text-[11px] leading-[15px] text-white/60">
        <span className="flex-1 h-px bg-[#2e3439]" />
        <span className="font-mono text-white/50">{clock(m.at)}</span>
        <span>{text}</span>
        <span className="flex-1 h-px bg-[#2e3439]" />
      </div>
    );
  }

  if (m.dir === "sl") {
    return (
      <div className="rounded-[8px] bg-[#14181a]/75 border border-[#2e3439]/70 px-[10px] pt-[6px] pb-2 flex flex-col gap-[3px]">
        <div className="flex items-center gap-[6px]">
          <span
            className="h-[18px] px-[6px] flex items-center rounded-[4px] font-mono text-[11px] font-bold text-[#14181a]"
            style={{ background: squadColor(roster, m.squad) }}
          >
            {m.squad ?? "?"}
          </span>
          <span className="text-[11px] text-white/60 truncate">{m.author}</span>
          <span className="ml-auto font-mono text-[11px] text-white/50">{clock(m.at)}</span>
        </div>
        <div className="text-[13px] leading-[18px] text-white/92 break-words">{m.body}</div>
      </div>
    );
  }

  // Platoon leader's own line.
  const state = m.ackedAt ? "acked" : m.delivered ? "delivered" : "sending";
  return (
    <div className="rounded-[8px] bg-[#f4db50]/[0.06] border border-[#f4db50]/[0.28] px-[10px] pt-[6px] pb-2 flex flex-col gap-[3px]">
      <div className="flex items-center gap-[6px]">
        <span className="h-[18px] px-[6px] flex items-center rounded-[4px] bg-[#f4db50] text-[11px] font-bold text-[#202427]">
          PL
        </span>
        <span
          className="font-mono text-[11px] font-medium"
          style={{ color: m.squad ? squadColor(roster, m.squad) : "#f4db50" }}
        >
          → {m.squad ?? t("pl.all")}
        </span>
        <span className="ml-auto flex items-center gap-1 font-mono text-[11px] text-white/50">
          {state === "sending" && (
            <span role="img" aria-label={t("pl.state.sending")} title={t("pl.state.sending")} className="flex text-white/55">
              <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <circle cx="8" cy="8" r="6.2" />
                <path d="M8 4.6V8l2.4 1.6" />
              </svg>
            </span>
          )}
          {state === "delivered" && (
            <span role="img" aria-label={t("pl.state.delivered")} title={t("pl.state.delivered")} className="flex text-white/70">
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2.5 8.5l3.5 3.5 7.5-8" />
              </svg>
            </span>
          )}
          {state === "acked" && (
            <span role="img" aria-label={t("pl.state.acked")} title={t("pl.state.acked")} className="flex" style={{ color: OK }}>
              <svg width="18" height="14" viewBox="0 0 20 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1.5 8.5l3.5 3.5 7.5-8" />
                <path d="M8.5 11.5l.5.5 7.5-8" />
              </svg>
            </span>
          )}
          {clock(m.at)}
        </span>
      </div>
      <div className="text-[13px] leading-[18px] text-white/92 break-words">{m.body}</div>
    </div>
  );
}

function StatusBody({
  status,
  code,
  token,
}: {
  status: PlatoonNet["status"];
  code: string;
  token: string | null;
}) {
  const { t } = useT();
  const key = status === "ready" ? "connecting" : status;
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 px-8 text-center">
      <h2 className="font-slab text-[18px] leading-[24px] font-medium text-white">
        {t(`pl.status.${key}.title`)}
      </h2>
      <p className="text-[13px] leading-[18px] text-white/60">{t(`pl.status.${key}.body`)}</p>
      {status === "login" && (
        <button
          type="button"
          onClick={() => {
            const back = `${window.location.origin}/pl/${code}${token ? `?k=${encodeURIComponent(token)}` : ""}`;
            window.location.href = `${HUB_URL}/api/auth/login?next=${encodeURIComponent(back)}`;
          }}
          className="mt-1 h-[36px] px-4 rounded-[8px] bg-[#f4db50] text-[#202427] text-[13px] font-medium hover:bg-[#f9e278] transition-colors"
        >
          {t("pl.status.login.button")}
        </button>
      )}
    </div>
  );
}
