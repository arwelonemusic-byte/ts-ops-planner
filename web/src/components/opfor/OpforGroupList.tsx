"use client";

import { useState, type ReactNode } from "react";
import { useT } from "@/components/LanguageProvider";
import { GroupSymbol, HOT_INK, Icon, ROE_COLOR } from "@/components/opfor/icons";
import type { Selection } from "@/components/opfor/OpforMap";
import { ToolPanel } from "@/components/opfor/OpforToolbar";
import { FOCUS, HOVER } from "@/components/opfor/ui";
import type { Locale } from "@/lib/i18n";
import { orderName, orderPoints, silentMinutes, takesOrders, troubleNow, type OpforGroup, type OpforOrder, type OpforPicture } from "@/lib/opforState";
import { gameName, groupName, men, vehicleIn } from "@/lib/opforText";

type T = (key: string, vars?: Record<string, string | number>) => string;

/** "Move, under way" as far as the PL knows, "in BRDM-2" first; null for a garrison, which has no orders. */
export function taskText(g: OpforGroup, t: T, l: Locale): string | null {
  if (g.garrison) return null;
  if (g.fixed) return t("opfor.fixed");
  if (g.vehicle) {
    const v = vehicleIn(g.vehicleName, l);
    const ride = v ? t("opfor.vehicleNamed", { v }) : t("opfor.vehicle");
    return g.order ? `${ride} · ${orderText(g.order, t)}` : ride;
  }
  return g.order ? orderText(g.order, t) : t("opfor.noOrder");
}

function orderText(order: OpforOrder, t: T): string {
  // A finished DEFEND is not over: he holds that ground until the next order.
  const { kind, data, leg } = order;
  const state = kind === "defend" && order.state === "done" ? "holding" : order.state;
  const of = orderPoints(data).length;
  const how =
    state === "acked" && leg > 0 && !data.cycle && kind === "move"
      ? t("opfor.state.leg", { n: leg, of })
      : t(`opfor.state.${state}`);
  return `${t(`opfor.order.${orderName(kind, data)}`)}, ${how}`;
}

/** Everybody who has reported in. Garrisons and fixed positions are folded away, they take no orders. */
export function OpforGroupList({
  picture,
  now,
  ago,
  selection,
  onPick,
  onClose,
}: {
  picture: OpforPicture;
  now: number;
  ago: (at: number) => string;
  selection: Selection;
  onPick: (g: OpforGroup) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const groups = picture.groups.filter(takesOrders);
  const fixed = picture.groups.filter((g) => g.fixed);
  const garrisons = picture.groups.filter((g) => g.garrison);

  const row = (g: OpforGroup) => (
    <li key={g.gid}>
      <Row
        g={g}
        host={g.joined === null ? null : (picture.byId.get(g.joined) ?? null)}
        now={now}
        ago={ago}
        selected={selection?.type === "group" && selection.gid === g.gid}
        onClick={() => onPick(g)}
      />
    </li>
  );

  return (
    <ToolPanel title={t("opfor.groups")} onClose={onClose}>
      <div className="min-h-0 overflow-y-auto [scrollbar-color:#4a545c_transparent] [scrollbar-width:thin] px-1 pt-[2px] pb-1">
        {picture.groups.length === 0 && <p className="px-[10px] pt-1 pb-3 text-white/75">{t("opfor.noGroups")}</p>}
        <ul className="flex flex-col gap-px">{groups.map(row)}</ul>
        <Fold title={t("opfor.fixedPositions")} groups={fixed} now={now} row={row} />
        <Fold title={t("opfor.garrisons")} groups={garrisons} now={now} row={row} />
      </div>
    </ToolPanel>
  );
}

function Fold({ title, groups, now, row }: { title: string; groups: OpforGroup[]; now: number; row: (g: OpforGroup) => ReactNode }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (groups.length === 0) return null;
  // Folded away, a town in trouble still has to show.
  const cry = open ? null : groups.map((g) => troubleNow(g, now)).find((k) => k !== null);
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`w-full min-h-10 mt-1 px-[10px] rounded-[10px] bg-[#14181a] flex items-center gap-2 ${HOVER} ${FOCUS}`}
      >
        <Icon name="right" size={16} stroke={2} className={`transition-transform ${open ? "rotate-90" : ""}`} />
        <span className="font-medium">{title}</span>
        <span className="text-white/70">{groups.length}</span>
        {cry && <Trouble text={t(`opfor.trouble.${cry}`)} className="ml-auto" />}
      </button>
      {open && <ul className="mt-px flex flex-col gap-px">{groups.map(row)}</ul>}
    </>
  );
}

function Trouble({ text, className = "" }: { text: string; className?: string }) {
  return (
    <span className={`flex items-center gap-[5px] text-[12px] leading-[16px] font-medium ${className}`} style={{ color: HOT_INK }}>
      <Icon name="hot" size={14} stroke={2} />
      {text}
    </span>
  );
}

function Row({
  g,
  host,
  now,
  ago,
  selected,
  onClick,
}: {
  g: OpforGroup;
  /** The squad its last man has joined. */
  host: OpforGroup | null;
  now: number;
  ago: (at: number) => string;
  selected: boolean;
  onClick: () => void;
}) {
  const { t, locale } = useT();
  const off = g.lost || g.gone;
  const trouble = troubleNow(g, now);
  const silent = silentMinutes(g, now);
  const facts = [g.men !== null ? men(g.men, locale) : null, taskText(g, t, locale)].filter(Boolean).join(" · ");
  const roe = t(`opfor.roe.${g.roe}`);
  const kind = gameName(g.name, locale);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`w-full text-left rounded-[10px] pl-2 pr-[10px] py-[6px] flex items-center gap-[10px] ${selected ? "bg-[#f4db50]/[0.14]" : ""} ${HOVER} ${FOCUS}`}
    >
      <GroupSymbol group={g} size={32} opacity={off ? 0.4 : now - g.heardAt > 10 * 60_000 ? 0.7 : 1} />
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="flex items-center gap-2">
          <span className={`font-medium truncate ${off ? "text-white/70" : ""} ${g.lost ? "line-through" : ""}`}>
            {groupName(g, locale)}
          </span>
          {takesOrders(g) && !off && (
            <span role="img" aria-label={roe} title={roe} style={{ color: ROE_COLOR[g.roe] }}>
              <Icon name={g.roe} size={17} stroke={2} />
            </span>
          )}
          <span className="ml-auto shrink-0 text-[12px] text-white/70 tabular-nums">
            {host ? t("opfor.joined", { who: groupName(host, locale) }) : off ? t(g.gone ? "opfor.gone" : "opfor.lost") : ago(g.heardAt)}
          </span>
        </span>
        {!off && kind && <span className="text-[12px] leading-[16px]">{kind}</span>}
        {!off && <span className="text-[12px] leading-[16px] text-white/75">{facts}</span>}
        {trouble && <Trouble text={t(`opfor.trouble.${trouble}`)} />}
        {silent !== null && (
          <span className="flex items-start gap-[5px] text-[12px] leading-[16px] font-medium text-[#f4c84a]">
            <Icon name="wait" size={14} stroke={2} className="mt-px" />
            {t(g.garrison ? "opfor.unansweredTown" : "opfor.unanswered", { n: silent })}
          </span>
        )}
      </span>
    </button>
  );
}
