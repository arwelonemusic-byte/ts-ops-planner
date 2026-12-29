"use client";

import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/components/LanguageProvider";
import { Icon, messageLook, type IconName, type MessageLook } from "@/components/opfor/icons";
import { FOCUS, PLATE, SHADOW } from "@/components/opfor/ui";
import { isHot, repeatedContacts, type OpforGroup, type OpforPicture, type OrderState } from "@/lib/opforState";
import { batteryName, groupName, groupShort, wordOrder, wordReport, wordStrikeOrder, wordStrikeReport } from "@/lib/opforText";
import type { OpforEntry } from "@/lib/opforTypes";

/** Lines drawn at once; the button above them brings more. */
const PAGE = 150;

const STATE: Record<OrderState, { icon: IconName; ink: string }> = {
  sent: { icon: "wait", ink: "#f4c84a" },
  acked: { icon: "ok", ink: "rgba(255,255,255,0.75)" },
  done: { icon: "ok", ink: "#7ad99a" },
  refused: { icon: "bad", ink: "#f58a80" },
  failed: { icon: "bad", ink: "#f58a80" },
  replaced: { icon: "bad", ink: "rgba(255,255,255,0.75)" },
};

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * Everything said on the net, newest at the bottom, every message a plate of
 * its own over the map. With a group selected it shows that group only.
 */
export const OpforLog = memo(function OpforLog({
  log,
  picture,
  selected,
  sinceSeq,
  onOpen,
  onShowAll,
}: {
  log: OpforEntry[];
  picture: OpforPicture;
  selected: OpforGroup | null;
  /** Last line when he selected the group: later ones from others are counted. */
  sinceSeq: number;
  onOpen: (e: OpforEntry) => void;
  onShowAll: () => void;
}) {
  const { t, locale } = useT();
  const [more, setMore] = useState(0);
  const gid = selected?.gid ?? null;
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // Distance of each rendered item from the bottom of the list, for smooth FLIP motion.
  const prevDistRef = useRef<Map<number, number>>(new Map());
  const prevViewRef = useRef<{ gid: number | null; more: number; ready: boolean; maxSeq: number }>({
    gid: null,
    more: 0,
    ready: false,
    maxSeq: 0,
  });

  const orders = useMemo(() => new Map(log.filter((e) => e.dir === "pl").map((e) => [e.seq, e])), [log]);
  const again = useMemo(() => repeatedContacts(log), [log]);
  const lines = useMemo(
    () => log.filter((e) => gid === null || e.gid === gid),
    [log, gid],
  );
  const others = useMemo(
    () => (gid === null ? [] : log.filter((e) => e.seq > sinceSeq && e.dir === "net" && e.gid !== gid)),
    [log, gid, sinceSeq],
  );
  const shown = lines.slice(-(PAGE + more));

  useLayoutEffect(() => {
    const list = listRef.current;
    const scroll = scrollRef.current;
    if (!list) return;

    const nodes = [...list.querySelectorAll<HTMLElement>("[data-seq]")];
    const totalH = list.offsetHeight;
    const nextDist = new Map<number, number>();
    let maxSeq = 0;
    for (const el of nodes) {
      const seq = Number(el.dataset.seq);
      nextDist.set(seq, totalH - (el.offsetTop + el.offsetHeight));
      if (seq > maxSeq) maxSeq = seq;
    }

    const prevView = prevViewRef.current;
    const prevDist = prevDistRef.current;
    const sameView = prevView.ready && prevView.gid === gid && prevView.more === more;
    const atBottom = !scroll || Math.abs(scroll.scrollTop) < 20;
    const reduced = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (sameView && atBottom && !reduced) {
      const fresh: HTMLElement[] = [];
      for (const el of nodes) {
        const seq = Number(el.dataset.seq);
        if (!prevDist.has(seq) && seq > prevView.maxSeq) fresh.push(el);
      }

      if (fresh.length > 0 && fresh.length <= 6) {
        const ease = "cubic-bezier(0.22, 1, 0.36, 1)";
        // Previous messages glide smoothly upward to make room (interruption-safe).
        for (const el of nodes) {
          const seq = Number(el.dataset.seq);
          const oldD = prevDist.get(seq);
          const newD = nextDist.get(seq);
          if (oldD === undefined || newD === undefined) continue;
          const dy = newD - oldD;
          if (Math.abs(dy) < 1) continue;
          const curY = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
          for (const a of el.getAnimations()) a.cancel();
          el.animate(
            [{ transform: `translateY(${dy + curY}px)` }, { transform: "translateY(0)" }],
            { duration: 300, easing: ease },
          );
        }

        // New message(s) pop and glide up from the bottom.
        fresh.forEach((el, i) => {
          for (const a of el.getAnimations()) a.cancel();
          el.animate(
            [
              { opacity: 0, transform: "translateY(14px) scale(0.96)" },
              { opacity: 1, transform: "translateY(0) scale(1)" },
            ],
            { duration: 280, delay: Math.min(i * 35, 105), easing: ease, fill: "backwards" },
          );
        });
      }
    }

    prevDistRef.current = nextDist;
    prevViewRef.current = { gid, more, ready: true, maxSeq: Math.max(maxSeq, prevView.maxSeq) };
  }, [shown, gid, more]);

  return (
    <section
      aria-label={t("opfor.log.title")}
      className="absolute z-[1500] right-4 top-[60px] bottom-4 w-[336px] flex flex-col gap-[6px] pointer-events-none text-[13px] leading-[18px]"
    >
      {/* column-reverse keeps the newest line in view until he scrolls up. */}
      <div ref={scrollRef} className="opfor-log-fade flex-1 min-h-0 -mx-3 px-3 pt-3 pb-1 overflow-y-auto flex flex-col-reverse">
        <div ref={listRef} role="log" className="relative flex flex-col gap-[6px]">
          {shown.length < lines.length && (
            <button
              type="button"
              onClick={() => setMore((n) => n + PAGE)}
              className={`self-center pointer-events-auto h-8 px-3 rounded-[12px] text-[12px] font-medium ${PLATE} ${SHADOW} hover:bg-[#2e3439] ${FOCUS}`}
            >
              {t("opfor.log.earlier")}
            </button>
          )}
          {lines.length === 0 && (
            <p className={`px-[14px] py-[10px] rounded-[12px] bg-[#202427] ${SHADOW} text-white/75`}>{t("opfor.log.empty")}</p>
          )}
          {shown.map((e) => {
            const g = picture.byId.get(e.gid);
            if (e.dir === "sys") {
              return (
                <div
                  key={e.seq}
                  data-seq={e.seq}
                  className={`self-center px-3 py-[6px] rounded-[12px] bg-[#202427] ${SHADOW} text-center text-[12px] leading-[16px] text-white/75`}
                >
                  {t(`opfor.sys.${e.kind}`, { who: g ? groupName(g, locale) : "?" })} · {clock(e.at)}
                </div>
              );
            }
            if (e.kind === "strike" || e.kind.startsWith("strike_")) {
              const mine = e.dir === "pl";
              const bat = batteryName(locale);
              const order = e.re === null ? undefined : orders.get(e.re);
              return (
                <Line
                  key={e.seq}
                  seq={e.seq}
                  look={mine ? null : messageLook(e, order)}
                  head={mine ? t("opfor.log.youTo", { who: bat }) : bat}
                  time={clock(e.at)}
                  text={mine ? wordStrikeOrder(e, locale) : wordStrikeReport(e, locale)}
                  state={mine ? picture.orderStates.get(e.seq) : undefined}
                  onClick={() => onOpen(order ?? e)}
                />
              );
            }
            if (!g) return null;
            const mine = e.dir === "pl";
            const name = groupName(g, locale);
            const order = e.re === null ? undefined : orders.get(e.re);
            return (
              <Line
                key={e.seq}
                seq={e.seq}
                look={mine ? null : messageLook(e, order, again.has(e.seq))}
                head={mine ? t("opfor.log.youTo", { who: name }) : name}
                time={clock(e.at)}
                text={mine ? wordOrder(e, g, locale) : wordReport(e, g, order, locale, picture.byId.get(e.data.who ?? 0))}
                state={mine ? picture.orderStates.get(e.seq) : undefined}
                onClick={() => onOpen(e)}
              />
            );
          })}
        </div>
      </div>

      <div className="shrink-0 self-start max-w-full flex items-center gap-[6px] pointer-events-auto whitespace-nowrap">
        {selected ? (
          <>
            <button
              type="button"
              onClick={onShowAll}
              title={t("opfor.log.showAll")}
              className={`min-w-0 h-10 pl-[14px] pr-[10px] rounded-[12px] bg-[#f4db50] hover:bg-[#f9e278] text-[#202427] font-bold flex items-center gap-2 ${SHADOW} ${FOCUS}`}
            >
              <span className="truncate">
                {t("opfor.log.only", { who: selected.garrison ? groupShort(selected, locale) || groupName(selected, locale) : groupName(selected, locale) })}
              </span>
              <Icon name="close" size={16} stroke={2} />
            </button>
            <button
              type="button"
              onClick={onShowAll}
              className={`shrink-0 h-10 px-[14px] rounded-[12px] font-medium flex items-center gap-2 ${PLATE} ${SHADOW} hover:bg-[#2e3439] ${FOCUS}`}
            >
              {t("opfor.log.all")}
              {others.length > 0 && (
                <span
                  aria-label={t("opfor.log.others", { n: others.length })}
                  className={`min-w-5 h-5 px-[6px] rounded-full text-[12px] leading-[20px] font-bold text-center text-[#202427] ${others.some((e) => isHot(e.kind)) ? "bg-[#ff7a1a]" : "bg-white"}`}
                >
                  {others.length}
                </span>
              )}
            </button>
          </>
        ) : (
          <span className={`h-10 px-[14px] rounded-[12px] font-medium flex items-center ${PLATE} ${SHADOW}`}>
            {t("opfor.log.allTitle")}
          </span>
        )}
      </div>
    </section>
  );
});

function Line({
  seq,
  look,
  head,
  time,
  text,
  state,
  onClick,
}: {
  seq: number;
  /** Null: an order of his own. */
  look: MessageLook | null;
  head: string;
  time: string;
  text: string;
  state: OrderState | undefined;
  onClick: () => void;
}) {
  const { t } = useT();
  return (
    <button
      type="button"
      data-seq={seq}
      onClick={onClick}
      className={`pointer-events-auto w-full text-left rounded-[12px] pl-2 pr-[10px] pt-2 pb-[9px] flex items-start gap-[10px] ${SHADOW} ${
        !look
          ? "bg-[#39424a] hover:bg-[#454f58]"
          : look.fire
            ? "bg-[#5a1d19] hover:bg-[#6e2620]"
            : "bg-[#202427] hover:bg-[#2e3439]"
      } ${FOCUS}`}
    >
      <span
        className={`shrink-0 w-7 h-7 mt-[2px] rounded-[8px] flex items-center justify-center ${
          look ? "" : "bg-[#f4db50]/[0.16] text-[#f4db50]"
        }`}
        style={look ? { background: look.tile.bg, color: look.tile.ink } : undefined}
      >
        <Icon name={look?.icon ?? "mine"} size={18} stroke={2} />
      </span>
      <span className="min-w-0 flex-1 flex flex-col">
        <span className="flex items-baseline gap-2">
          <span className="flex-1 min-w-0 font-medium" style={{ color: look ? look.name : "#f4db50" }}>
            {head}
          </span>
          <span className="text-[12px] leading-[16px] text-white/70 tabular-nums">{time}</span>
        </span>
        <span className="break-words">{text}</span>
        {state && (
          <span className="mt-[2px] flex items-center gap-[5px] text-[12px] leading-[16px] font-medium" style={{ color: STATE[state].ink }}>
            <Icon name={STATE[state].icon} size={15} stroke={2.25} />
            {t(`opfor.log.${state}`)}
          </span>
        )}
      </span>
    </button>
  );
}
