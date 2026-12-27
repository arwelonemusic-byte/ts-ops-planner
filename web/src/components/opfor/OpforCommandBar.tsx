"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "@/components/LanguageProvider";
import { GroupSymbol, HOT_INK, Icon, ROE_COLOR, contactSymbol, type IconName } from "@/components/opfor/icons";
import { taskText } from "@/components/opfor/OpforGroupList";
import { FOCUS, Ghost, HOVER, HOVER_DARK, PLATE, Tip } from "@/components/opfor/ui";
import { silentMinutes, troubleNow, type OpforContact, type OpforGroup } from "@/lib/opforState";
import { contactName, groupName, men } from "@/lib/opforText";
import { ROES, type OrderKind, type Roe, type TaskKind } from "@/lib/opforTypes";

const TASKS: { kind: TaskKind; key: string }[] = [
  { kind: "move", key: "M" },
  { kind: "defend", key: "D" },
  { kind: "sd", key: "S" },
  { kind: "withdraw", key: "W" },
  { kind: "resume", key: "R" },
];
const REQUESTS = [
  { kind: "sitrep", key: "Q" },
  { kind: "checkin", key: "C" },
] as const;

const WELL = "bg-[#14181a] rounded-[14px]";
const BUTTON =
  "group relative flex-[1_0_auto] h-10 pl-[10px] pr-3 rounded-[12px] flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-45";

/** Shown while an order waits for its place on the map. */
export interface Placing {
  kind: OrderKind;
  hint: string;
  measure: string | null;
}

/** What can be done with the thing that is selected on the map. */
export function OpforCommandBar({
  group,
  contact,
  contactBy,
  now,
  since,
  placing,
  canMove,
  closed,
  hotkeys,
  onCommand,
  onRoe,
  onCancel,
  onLost,
  onDismiss,
  onDeselect,
  onLastReport,
}: {
  group: OpforGroup | null;
  contact: OpforContact | null;
  contactBy: OpforGroup | null;
  now: number;
  /** "3 min ago" */
  since: (at: number) => string;
  placing: Placing | null;
  canMove: boolean;
  closed: boolean;
  /** Key letters on the buttons instead of in a tooltip. */
  hotkeys: boolean;
  onCommand: (kind: OrderKind) => void;
  onRoe: (roe: Roe) => void;
  onCancel: () => void;
  onLost: (on: boolean) => void;
  onDismiss: () => void;
  onDeselect: () => void;
  onLastReport: () => void;
}) {
  const { t, locale } = useT();

  if (contact) {
    const what = contactName(contact.type, contact.count, locale);
    const title = what[0].toUpperCase() + what.slice(1);
    return (
      <Shell>
        <div className="min-h-11 pl-2 flex items-center gap-[10px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={contactSymbol(contact.type)} alt="" width={32} height={32} />
          <span className="text-[15px] font-bold">{title}</span>
          <span className="mr-3 text-white/85">
            {t("opfor.contactBy", { who: contactBy ? groupName(contactBy, locale) : "?", ago: since(contact.at) })}
          </span>
          <Raised icon="remove" label={t("opfor.dismiss")} onClick={onDismiss} />
          <Ghost icon="close" label={t("opfor.deselect", { who: title })} onClick={onDeselect} />
        </div>
      </Shell>
    );
  }

  if (!group) {
    return (
      <Shell>
        <div className="min-h-10 pl-[10px] flex items-center gap-[10px]">
          <Icon name="tap" size={20} className="text-[#f4db50]" />
          <span className="mr-2 font-medium">{t("opfor.pick.none")}</span>
          <Raised icon="net" label={t("opfor.lastReport")} hotkey={hotkeys ? "Space" : undefined} onClick={onLastReport} />
        </div>
      </Shell>
    );
  }

  const name = groupName(group, locale);
  const trouble = troubleNow(group, now);
  const silent = silentMinutes(group, now);
  const task = taskText(group, t);
  // What he is doing: a refused or impossible order is not it.
  const current: OrderKind | null =
    !group.order ? "resume" : group.order.state === "refused" || group.order.state === "failed" ? null : group.order.kind;
  const tasks = !group.garrison && !group.vehicle && !group.gone;

  const requests = (
    <div role="group" aria-label={t("opfor.asks")} className={`flex-[1_0_auto] h-11 p-[2px] flex gap-[2px] ${WELL}`}>
      {REQUESTS.map((o) => (
        <button
          key={o.kind}
          type="button"
          aria-keyshortcuts={o.key}
          disabled={closed}
          onClick={() => onCommand(o.kind)}
          className={`${BUTTON} font-medium ${HOVER} ${FOCUS}`}
        >
          <Icon name={o.kind} />
          {t(`opfor.order.${o.kind}`)}
          <Key letter={o.key} shown={hotkeys} />
        </button>
      ))}
    </div>
  );

  return (
    <Shell>
      {placing ? (
        <div role="status" className="min-h-9 pl-[14px] rounded-[15px] bg-[#f4db50] text-[#202427] flex items-center gap-2 whitespace-nowrap">
          <span className="text-[14px] font-bold truncate">{placing.hint}</span>
          {placing.measure && <span className="tabular-nums">{placing.measure}</span>}
          <button
            type="button"
            onClick={onCancel}
            className={`ml-auto h-9 px-[14px] rounded-[15px] flex items-center gap-[6px] font-medium ${HOVER_DARK} ${FOCUS}`}
          >
            {t("opfor.pick.cancel")}
            {hotkeys && <span className="text-[12px]">Esc</span>}
          </button>
        </div>
      ) : (
        <div className="min-h-9 pl-[6px] flex items-center gap-2 whitespace-nowrap">
          <GroupSymbol group={group} size={30} opacity={group.lost || group.gone ? 0.4 : 1} />
          <span className={`ml-[2px] text-[15px] font-bold ${group.lost ? "line-through" : ""}`}>{name}</span>
          {trouble && (
            <span className="ml-1 flex items-center gap-[6px] font-medium" style={{ color: HOT_INK }}>
              <Icon name="hot" size={18} stroke={2} />
              {t(`opfor.trouble.${trouble}`)}
            </span>
          )}
          <span className="ml-[6px] min-w-0 flex-1 truncate text-white/85">
            {group.gone ? (
              t("opfor.goneHint")
            ) : (
              <>
                {silent !== null && (
                  <span className="font-medium text-[#f4c84a]">
                    {t("opfor.unanswered", { n: silent })}
                    <Dot />
                  </span>
                )}
                {group.men !== null && men(group.men, locale)}
                {task && (
                  <>
                    <Dot />
                    {task}
                  </>
                )}
                <Dot />
                {t("opfor.heardAgo", { ago: since(group.heardAt) })}
              </>
            )}
          </span>
          <span className="ml-4 flex items-center">
            {!group.gone && (
              <Ghost icon="lost" text label={t(group.lost ? "opfor.unmarkLost" : "opfor.markLost")} onClick={() => onLost(!group.lost)} />
            )}
            <Ghost icon="close" label={t("opfor.deselect", { who: name })} onClick={onDeselect} />
          </span>
        </div>
      )}

      {/* Orders, ROE, report requests. Two rows where one is too narrow. */}
      {!group.gone && (
        <div className="flex flex-wrap gap-[6px]">
          {tasks && (
            <div role="group" aria-label={t("opfor.orders")} className={`flex-[1_0_auto] h-11 p-[2px] flex gap-[2px] ${WELL}`}>
              {TASKS.map((o) => {
                const armed = placing?.kind === o.kind;
                return (
                  <button
                    key={o.kind}
                    type="button"
                    aria-keyshortcuts={o.key}
                    aria-pressed={armed}
                    aria-current={current === o.kind || undefined}
                    disabled={!canMove}
                    onClick={() => onCommand(o.kind)}
                    className={`${BUTTON} ${
                      armed
                        ? `bg-[#f4db50] text-[#202427] font-bold ${HOVER_DARK}`
                        : `font-medium ${current === o.kind ? "bg-[#3a4249]" : ""} ${HOVER}`
                    } ${FOCUS}`}
                  >
                    <Icon name={o.kind} />
                    {t(`opfor.order.${o.kind}`)}
                    <Key letter={o.key} shown={hotkeys} />
                  </button>
                );
              })}
            </div>
          )}
          {!group.garrison && <RoePicker key={group.gid} group={group} disabled={closed} onRoe={onRoe} />}
          {requests}
        </div>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div
      className={`pointer-events-auto relative max-w-full ${PLATE} rounded-[22px] shadow-[0_16px_32px_0_rgba(0,0,0,0.45)] p-[6px] flex flex-col gap-1 text-[13px] leading-[18px] text-white`}
    >
      {children}
    </div>
  );
}

const Dot = () => (
  <span aria-hidden className="text-white/40">
    {" · "}
  </span>
);

/** The key of a button: on it when he asked for that, else under the pointer. */
function Key({ letter, shown }: { letter: string; shown: boolean }) {
  const { t } = useT();
  if (shown) return <kbd className="font-sans text-[12px] leading-[16px] opacity-70">{letter}</kbd>;
  return (
    <Tip side="top">
      {t("opfor.key")} <b>{letter}</b>
    </Tip>
  );
}

function Raised({
  icon,
  label,
  hotkey,
  onClick,
}: {
  icon: IconName;
  label: string;
  hotkey?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 h-10 px-[14px] rounded-[12px] bg-[#2e3439] flex items-center gap-2 font-medium whitespace-nowrap ${HOVER} ${FOCUS}`}
    >
      <Icon name={icon} size={18} />
      {label}
      {hotkey && <kbd className="font-sans text-[12px] opacity-70">{hotkey}</kbd>}
    </button>
  );
}

/**
 * The ROE the group confirmed, and the one it was told if it has not answered
 * yet. The menu opens upwards: the panel sits at the bottom of the screen.
 */
function RoePicker({ group, disabled, onRoe }: { group: OpforGroup; disabled: boolean; onRoe: (roe: Roe) => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const pending = group.roePending;
  const label = t(`opfor.roe.${group.roe}`);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // Esc closes the menu only, not the selection behind it.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);

  return (
    <div
      ref={boxRef}
      role="group"
      aria-label={t("opfor.order.roe")}
      className={`relative flex-[1_0_auto] h-11 p-[0.5px] border-[1.5px] flex items-center ${WELL} ${pending ? "border-dashed border-[#f4db50]" : "border-transparent"}`}
    >
      <span className="shrink-0 pl-[10px] pr-2 text-[12px] leading-[16px] text-white/70">{t("opfor.order.roe")}</span>
      <button
        type="button"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`flex-1 min-w-0 h-10 pl-2 pr-[10px] rounded-[12px] bg-[#2e3439] flex items-center gap-2 text-left disabled:opacity-45 ${HOVER} ${FOCUS}`}
      >
        <span style={{ color: ROE_COLOR[group.roe] }}>
          <Icon name={group.roe} />
        </span>
        <span className="flex-1 min-w-[84px] flex flex-col whitespace-nowrap">
          <span className="font-medium leading-[16px]">{label}</span>
          {pending && (
            <span className="truncate text-[12px] leading-[15px] text-[#f4db50]">
              {t("opfor.roe.asked", { roe: t(`opfor.roe.${pending}`) })}
            </span>
          )}
        </span>
        <Icon name="up" size={16} stroke={2.5} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div
          role="group"
          aria-label={t("opfor.roe.choose")}
          className="absolute z-20 bottom-[50px] -left-[2px] min-w-[calc(100%+4px)] p-1 flex flex-col gap-[2px] rounded-[16px] bg-[#202427] border border-[#4a545c] shadow-[0_16px_32px_0_rgba(0,0,0,0.45)]"
        >
          {ROES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setOpen(false);
                onRoe(r);
              }}
              className={`h-[42px] pl-2 pr-3 rounded-[12px] border-[1.5px] flex items-center gap-[10px] whitespace-nowrap ${group.roe === r ? "bg-[#3a4249]" : ""} ${pending === r ? "border-dashed border-[#f4db50]" : "border-transparent"} ${HOVER} ${FOCUS}`}
            >
              <span style={{ color: ROE_COLOR[r] }}>
                <Icon name={r} />
              </span>
              <span className="flex-1 text-left font-medium">{t(`opfor.roe.${r}`)}</span>
              <span className="text-[12px] text-white/75">
                {pending === r ? t("opfor.state.sent") : group.roe === r ? t("opfor.roe.now") : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
