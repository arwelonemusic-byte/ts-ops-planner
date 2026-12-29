"use client";

import { useT } from "@/components/LanguageProvider";
import { Icon } from "@/components/opfor/icons";
import { ToolPanel } from "@/components/opfor/OpforToolbar";
import { FOCUS, Ghost, HOVER, HOVER_DARK } from "@/components/opfor/ui";
import {
  strikeBearing,
  strikeLength,
  strikeLimits,
  strikeReady,
  strikeSetPattern,
  type StrikeDraft,
} from "@/lib/opforArtillery";
import type { OpforBattery } from "@/lib/opforState";
import { batteryName, grid } from "@/lib/opforText";

function formatDuration(sec: number, locale: "en" | "ru"): string {
  if (sec < 60) return locale === "ru" ? `${sec} с` : `${sec} s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (s === 0) return locale === "ru" ? `${m} мин` : `${m} min`;
  return locale === "ru" ? `${m} мин ${s} с` : `${m}m ${s}s`;
}

function formatCooldownRange(min: number, max: number, locale: "en" | "ru"): string {
  if (max <= 0) return locale === "ru" ? "нет" : "none";
  if (min === max) return formatDuration(min, locale);
  if (min >= 60 && max >= 60 && min % 60 === 0 && max % 60 === 0) {
    const unit = locale === "ru" ? "мин" : "min";
    return `${min / 60}–${max / 60} ${unit}`;
  }
  return `${formatDuration(min, locale)} – ${formatDuration(max, locale)}`;
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function OpforArtilleryPanel({
  battery,
  draft,
  busy,
  closed,
  sending,
  onDraft,
  onPick,
  onSend,
  onClose,
}: {
  battery: OpforBattery;
  draft: StrikeDraft;
  busy: boolean;
  closed: boolean;
  sending: boolean;
  onDraft: (d: StrikeDraft) => void;
  onPick: () => void;
  onSend: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useT();
  const lim = strikeLimits(battery);
  const dry = battery.rounds === 0;
  const maxR = Math.max(1, lim.maxRounds);
  const rounds = Math.min(Math.max(1, draft.rounds), maxR);
  const ready = strikeReady(draft);
  const canRequest = !closed && !dry && !busy && !sending && ready;
  const size = strikeLength(draft);
  const bearing = draft.pattern === "line" && draft.pts.length >= 2 ? strikeBearing(draft.pts[0], draft.pts[1]) : null;
  const targetGrid = draft.pts[0] ? grid(draft.pts[0].x, draft.pts[0].z) : null;

  return (
    <ToolPanel title={t("opfor.arty.title")} onClose={onClose}>
      <div className="px-[14px] pt-1 pb-[14px] flex flex-col gap-3">
        {/* Battery status */}
        <div className="rounded-[10px] bg-[#14181a] px-3 py-[10px] flex flex-col gap-[6px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-white/75">{t("opfor.arty.battery")}</span>
            <span className="font-bold text-[#f4db50]">
              {batteryName(locale)} · {t("opfor.arty.he")}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-white/75">{t("opfor.arty.roundsLeft")}</span>
            <span className={`font-bold tabular-nums ${dry ? "text-[#f58a80]" : "text-white"}`}>
              {battery.rounds < 0 ? "∞" : battery.rounds}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-white/75">{t("opfor.arty.cooldown")}</span>
            <span className="tabular-nums text-white/90">
              {formatCooldownRange(battery.cooldownMin, battery.cooldownMax, locale)}
            </span>
          </div>
        </div>

        {/* Pattern: Circle / Line */}
        <div className="flex flex-col gap-[6px]">
          <span className="text-[12px] leading-[16px] text-white/70">{t("opfor.arty.pattern")}</span>
          <div
            role="group"
            aria-label={t("opfor.arty.pattern")}
            className="p-[2px] rounded-[10px] bg-[#14181a] grid grid-cols-2 gap-[2px]"
          >
            {(["circle", "line"] as const).map((p) => {
              const active = draft.pattern === p;
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={active}
                  disabled={dry || closed}
                  onClick={() => onDraft(strikeSetPattern(draft, p))}
                  className={`h-9 px-2 rounded-[8px] flex items-center justify-center gap-2 font-medium disabled:opacity-45 ${
                    active ? "bg-[#3a4249] text-[#f4db50]" : `text-white/85 ${HOVER}`
                  } ${FOCUS}`}
                >
                  <Icon name={p === "circle" ? "round" : "line"} size={18} />
                  {t(`opfor.arty.pattern.${p}`)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Number of rounds (1..maxRounds) */}
        <div className="flex flex-col gap-[6px]">
          <div className="flex items-center justify-between text-[12px] leading-[16px]">
            <span className="text-white/70">{t("opfor.arty.rounds")}</span>
            <span className="font-bold tabular-nums text-white">{dry ? 0 : rounds}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={t("opfor.arty.less")}
              disabled={dry || closed || rounds <= 1}
              onClick={() => onDraft({ ...draft, rounds: Math.max(1, rounds - 1) })}
              className={`w-9 h-9 rounded-[8px] bg-[#2e3439] flex items-center justify-center disabled:opacity-40 ${HOVER} ${FOCUS}`}
            >
              <Icon name="minus" size={16} />
            </button>
            <input
              type="range"
              aria-label={t("opfor.arty.rounds")}
              min={1}
              max={maxR}
              step={1}
              disabled={dry || closed || maxR <= 1}
              value={rounds}
              onChange={(e) => onDraft({ ...draft, rounds: Number(e.target.value) })}
              className="flex-1 accent-[#f4db50] cursor-pointer disabled:opacity-40"
            />
            <button
              type="button"
              aria-label={t("opfor.arty.more")}
              disabled={dry || closed || rounds >= maxR}
              onClick={() => onDraft({ ...draft, rounds: Math.min(maxR, rounds + 1) })}
              className={`w-9 h-9 rounded-[8px] bg-[#2e3439] flex items-center justify-center disabled:opacity-40 ${HOVER} ${FOCUS}`}
            >
              <Icon name="plus" size={16} />
            </button>
          </div>
        </div>

        {/* Target selection on map */}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={dry || closed}
            aria-pressed={draft.picking}
            onClick={onPick}
            className={`h-10 px-3 rounded-[10px] flex items-center justify-center gap-2 font-medium disabled:opacity-45 ${
              draft.picking
                ? `bg-[#f4db50] text-[#202427] font-bold ${HOVER_DARK}`
                : `bg-[#2e3439] text-white ${HOVER}`
            } ${FOCUS}`}
          >
            <Icon name="sd" size={18} />
            {draft.picking
              ? t("opfor.arty.pickingBtn")
              : ready
                ? t("opfor.arty.redraw")
                : t("opfor.arty.selectPoint")}
          </button>

          {ready && targetGrid && size !== null && (
            <div className="rounded-[10px] bg-[#14181a] pl-3 pr-1 py-1.5 flex items-center gap-2 text-[12px] leading-[16px]">
              <div className="flex-1 min-w-0 flex flex-col">
                <span className="font-mono text-white font-medium">{targetGrid}</span>
                <span className="text-white/75 tabular-nums">
                  {draft.pattern === "line"
                    ? t("opfor.arty.summaryLine", { d: size, dir: String(bearing ?? 0).padStart(3, "0") })
                    : t("opfor.arty.summaryCircle", { r: size })}
                </span>
              </div>
              <Ghost
                icon="close"
                label={t("opfor.arty.clear")}
                onClick={() => onDraft({ ...draft, pts: [], r: null, picking: false, cursor: null })}
              />
            </div>
          )}
        </div>

        {/* Status or Request CTA */}
        {dry ? (
          <p className="text-[12px] leading-[16px] text-[#f58a80] text-center py-1">{t("opfor.arty.empty")}</p>
        ) : busy ? (
          <div
            role="status"
            className="h-11 px-3 rounded-[12px] bg-[#2e3439] text-[#f4db50] flex items-center justify-center gap-2 font-medium"
          >
            <span
              aria-hidden
              className="w-4 h-4 rounded-full border-2 border-[#4a545c] border-t-[#f4db50] animate-spin"
            />
            {t("opfor.arty.standingBy")}
          </div>
        ) : (
          <button
            type="button"
            disabled={!canRequest}
            onClick={onSend}
            className={`h-11 px-4 rounded-[12px] bg-[#f4db50] text-[#202427] font-bold flex items-center justify-center gap-2 disabled:bg-[#2e3439] disabled:text-white/45 ${HOVER_DARK} ${FOCUS}`}
          >
            <Icon name="arty" size={20} stroke={2} />
            {t("opfor.arty.request")}
          </button>
        )}
      </div>
    </ToolPanel>
  );
}
