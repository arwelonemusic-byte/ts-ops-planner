"use client";

import { useT } from "@/components/LanguageProvider";
import { isHot, type OpforGroup } from "@/lib/opforState";
import { gameName } from "@/lib/opforText";
import type { GroupType, OpforEntry, Roe } from "@/lib/opforTypes";

// Icons of the Opfor PL view: 24 x 24 stroke paths, one per meaning, so an
// order looks the same on its button and wherever else it is mentioned.

const bullet = (x: number, w = 2.4) => {
  const l = x - w;
  return `M${l} 20v-9.6c0-3 ${w / 2}-5 ${w}-6.4 ${w / 2} 1.4 ${w} 3.4 ${w} 6.4V20zM${l} 16h${w * 2}`;
};

export const ICON = {
  // orders and requests
  move: "M3 12a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0-4.8 0M7.8 12H21M15.5 6.5 21 12l-5.5 5.5",
  defend: "M12 3l7.5 2.8v5.4c0 4.7-3 8-7.5 9.8-4.5-1.8-7.5-5.1-7.5-9.8V5.8z",
  sd: "M5.2 12a6.8 6.8 0 1 0 13.6 0a6.8 6.8 0 1 0-13.6 0M12 2.5v5.6M12 15.9v5.6M2.5 12h5.6M15.9 12h5.6",
  withdraw: "M19 20V9.8a5.8 5.8 0 0 0-11.6 0V20M3 15.6 7.4 20l4.4-4.4",
  regroup: "M13.500 7.500a3 3 0 1 0 6 0a3 3 0 1 0-6 0M11.500 20c0-3.6 2-6 5-6s5 2.400 5 6M2 11.500h7.500M6.500 8.500l3 3-3 3",
  sitrep:
    "M4.6 4.5h14.8A1.6 1.6 0 0 1 21 6.1v9.4a1.6 1.6 0 0 1-1.6 1.6h-8L7.2 21v-3.9H4.6A1.6 1.6 0 0 1 3 15.5V6.1a1.6 1.6 0 0 1 1.6-1.6zM7.5 9h9M7.5 12.8h5.5",
  checkin:
    "M12 10.5V21M8.5 21h7M12 7.5h.01M8.7 11a5 5 0 0 1 0-7M15.3 4a5 5 0 0 1 0 7M5.7 13.8a9 9 0 0 1 0-12.6M18.3 1.2a9 9 0 0 1 0 12.6",
  unlock: "M13 20.5H4.500V6.500h2.500v2h3.500v-2h2.500M10.500 14H21M17 10l4 4-4 4", // out of the wall
  // parts of an order
  cycle: "M20 11.5a8 8 0 0 0-14.2-4.6L3.5 9.5M3.5 4.5v5h5M4 12.5a8 8 0 0 0 14.2 4.6l2.3-2.6M20.5 19.5v-5h-5",
  slow: "M13.5 5.2a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0M8 12l3-3 3 .8.5 3 3 1.7M12.8 9.7l-1.3 5 3 2.8.8 4M11 15.5 8.5 21",
  round: "M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 5V2M12 22v-3M5 12H2M22 12h-3",
  side: "M4 20a8.5 8.5 0 0 1 0-8.5M4 20l8-3.5M4 11.5l8 5M13 11l7-7M14.5 4H20v5.500",
  line: "M3 18.5h18M12 14V4M8 7.500 12 3.5l4 4",
  undo: "M8.500 5 4 9.500 8.500 14M4 9.500h10.500a5 5 0 0 1 0 10H9",
  // rules of engagement
  green: bullet(4.6) + bullet(12) + bullet(19.4),
  yellow: bullet(5) + "M21.5 8H11.5M14.5 5l-3 3 3 3M11.5 16h10M18.5 13l3 3-3 3",
  red: bullet(12, 3.4) + "M3.5 4.5 20.5 20",
  // log and states
  net: "M18 6 6.5 17.5M15.5 18H6V8.5",
  mine: "M6 18 17.5 6.5M8.5 6H18v9.5",
  hot: "M12 3.8 21.3 20H2.7zM12 10v4.6M12 17.3h.01",
  wait: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M12 7v5.3l3.3 2",
  ok: "M5 12.5l4.5 4.5L19 7.5",
  bad: "M6 6l12 12M18 6 6 18",
  // what a leader reports, see messageLook
  contact: "M2.8 16.5a4 4 0 1 0 8 0a4 4 0 1 0-8 0M13.2 16.5a4 4 0 1 0 8 0a4 4 0 1 0-8 0M3.2 14.8 5.6 5.5h4.2v7.6M20.8 14.8 18.4 5.5h-4.2v7.6M9.8 10h4.4", // binoculars, the eye is the line of sight tool
  fire: "M2.5 7.2C4.3 5 6.4 4 9 4h5v6.4H9c-2.6 0-4.7-1-6.5-3.2zM17.5 7.2h4M7 17c1.8-2.2 3.9-3.2 6.5-3.2h5v6.4h-5c-2.6 0-4.7-1-6.5-3.2z", // rounds coming in
  arty: "M9 2.5h6v5.8c0 2.4-1.1 4.3-3 6-1.9-1.7-3-3.6-3-6zM3 21h18M7 17.5 4.2 14M17 17.5l2.8-3.5", // a shell landing
  casualty: "M9.3 3.8h5.4v5.5h5.5v5.4h-5.5v5.5H9.3v-5.5H3.8V9.3h5.5z",
  leader: "M4 10.5 12 4l8 6.5M4 15.8l8-6.5 8 6.5M4 21l8-6.5 8 6.5", // rank chevrons
  refuse: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M6 6l12 12",
  leg: "M2.5 12h4M6.5 12a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0M12.9 12h8.3M17.7 8.5l3.5 3.5-3.5 3.5", // a point passed on the way
  skip: "M9.6 17.5a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0-4.8 0M3.5 15.5C4.5 8.5 8 5.5 12 5.5c4 0 7 2.8 8.3 8M16 11.5l4.3 2.5 1.7-4.6", // a point jumped over
  arrived: "M6 21.5V3M6 4h13l-3.2 4.2L19 12.5H6",
  clear: "M4.5 12a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M8.7 12.3l2.4 2.4 4.3-4.7",
  stuck: "M3 6.5h18v7H3zM9.7 6.5l-3.2 7M17.2 6.5l-3.2 7M6.5 13.5v7M17.5 13.5v7", // road block
  ride: "M2.5 16V7h10.5v9M13 10h4.3l3.7 3.2V16M2.5 16h2.2M9.3 16h5.4M19.3 16H21M4.7 16.5a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0-4.6 0M14.7 16.5a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0-4.6 0", // into a vehicle or out of it
  join: "M8.6 8.5h6.8A1.6 1.6 0 0 1 17 10.1v9.8a1.6 1.6 0 0 1-1.6 1.6H8.6A1.6 1.6 0 0 1 7 19.9v-9.8a1.6 1.6 0 0 1 1.6-1.6zM14.5 8.5v-6M10.3 12.5h3.4M10.3 16h3.4", // hand radio
  joined: "M4.4 7.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0M2 20c0-3.6 2.300-6 5.400-6s5.400 2.400 5.400 6M22 11.500h-7.500M17.500 8.500l-3 3 3 3", // one more man
  // tools
  messages: "M3.5 5.500h17v13h-17zM4 6.2l8 6.6 8-6.6", // an envelope: a speech bubble is the SITREP
  groups: "M6.2 3.2 9.4 6.4 6.2 9.6 3 6.4zM6.2 14.4l3.2 3.2-3.2 3.2L3 17.6zM13 6.4h8M13 17.6h8",
  markers: "M12 21.5s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11zM9.7 10.5a2.3 2.3 0 1 0 4.6 0a2.3 2.3 0 1 0-4.6 0",
  ruler: "M2.8 16.2 16.2 2.8l5 5L7.8 21.2zM6.6 12.4l2.2 2.2M10 9l3 3M13.4 5.6l2.2 2.2",
  sight: "M2.5 12S6 5.5 12 5.500 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM9.200 12a2.8 2.8 0 1 0 5.600 0a2.8 2.8 0 1 0-5.600 0",
  draw: "M4 20l1-4.6L16.3 4.1a1.9 1.9 0 0 1 2.7 0l.9.9a1.9 1.9 0 0 1 0 2.7L8.6 19zM14.3 6.1l3.6 3.6",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  close: "M6 6l12 12M18 6 6 18",
  lost: "M12 3l9 9-9 9-9-9zM9.3 9.3l5.4 5.4M14.7 9.3l-5.4 5.4",
  remove: "M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0M8 12h8",
  tap: "M9 12.5V5.2a1.7 1.7 0 0 1 3.4 0v5.3l5.2 1.1a2 2 0 0 1 1.6 2.2l-.5 4.2a3.4 3.4 0 0 1-3.4 3h-3.2a4 4 0 0 1-3.1-1.5L5 14.8a1.6 1.6 0 0 1 2.4-2.1L9 14.2",
  up: "M6 15l6-6 6 6",
  right: "M9 6l6 6-6 6",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
} as const;
export type IconName = keyof typeof ICON;

export function Icon({
  name,
  size = 22,
  stroke = 1.75,
  className = "",
}: {
  name: IconName;
  size?: number;
  stroke?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 block ${className}`}
    >
      <path d={ICON[name]} />
    </svg>
  );
}

export const ROE_COLOR: Record<Roe, string> = {
  green: "#7ad99a",
  yellow: "#f4c84a",
  red: "#f26f63",
};

/** Contact, casualties, under fire. */
export const HOT_INK = "#ff9a52";
const HOT = { bg: "#ff7a1a", ink: "#202427" };
/** Under fire is the one report in red, everywhere it shows. */
const FIRE = { bg: "#e5372b", ink: "#fff" };

/** The "!" on the marker of a group in trouble. */
export const troubleColor = (kind: string) => (kind === "fire" ? FIRE : HOT);

/** Icon colour of the reports that are not trouble; white when missing. */
const CALM_INK: Record<string, string> = {
  arrived: "#7ad99a",
  clear: "#7ad99a",
  joined: "#7ad99a",
  strike_ready: "#7ad99a",
  strike_shot: "#f4db50",
  strike_splash: "#ff9a52",
  refuse: "#f58a80",
  stuck: "#f58a80",
  skip: "#f4c84a",
};

export interface MessageLook {
  icon: IconName;
  hot: boolean;
  fire: boolean;
  /** Tile behind the icon, in the log. */
  tile: { bg: string; ink: string };
  /** Sender's name in the log, white when missing. */
  name?: string;
  bubble: { bg: string; ink: string; icon: string };
}

/**
 * How a report looks in the log and in its bubble. `order` is what it answers;
 * `again`: he has reported this contact before, which is quieter in the log.
 */
export function messageLook(e: OpforEntry, order: OpforEntry | undefined, again = false): MessageLook {
  const icon = messageIcon(e, order);
  if (isHot(e.kind)) {
    const fire = e.kind === "fire";
    const color = troubleColor(e.kind);
    return {
      icon,
      hot: true,
      fire,
      tile: again ? { bg: "#4a2f1d", ink: HOT_INK } : color,
      name: fire ? "#ffb8b0" : again ? undefined : HOT_INK,
      bubble: fire ? { bg: "#d42a1f", ink: "#fff", icon: "#fff" } : { ...HOT, icon: HOT.ink },
    };
  }
  const ink = CALM_INK[e.kind] ?? "#fff";
  return { icon, hot: false, fire: false, tile: { bg: "#2e3439", ink }, bubble: { bg: "#202427", ink: "#fff", icon: ink } };
}

function messageIcon(e: OpforEntry, order: OpforEntry | undefined): IconName {
  if (e.kind === "ack") return "ok";
  if (e.kind.startsWith("strike_")) return "arty";
  // The same picture as on the button of the order.
  if (e.kind === "arrived" && order?.kind === "defend") return "defend";
  if (e.kind === "leg" && order?.data.cycle) return "cycle";
  return e.kind in ICON ? (e.kind as IconName) : "net";
}

/** NATO symbol file per group type. */
const SYMBOL: Record<GroupType, string> = {
  inf: "infantry",
  rec: "recon",
  at: "antiarmor",
  mg: "machinegun",
  sni: "sniper",
  med: "medic",
  mor: "mortar",
  veh: "motorized",
  arm: "armor",
};
export const groupSymbol = (g: Pick<OpforGroup, "garrison" | "type">) =>
  `/icons/military/land-opfor-${g.garrison ? "empty" : SYMBOL[g.type]}.png`;

/** Players the groups reported: blue symbols. */
const CONTACT_SYMBOL: Record<string, string> = { inf: "infantry", car: "motorized", apc: "armor", tank: "armor" };
export const contactSymbol = (type: string) =>
  `/icons/military/land-${CONTACT_SYMBOL[type] ? `blufor-${CONTACT_SYMBOL[type]}` : "unknown-empty"}.png`;

const HOUSE = "M7 1.5 12.5 6.3H11V12H3V6.3H1.5z";
/** The mark that tells a garrison from a group, for HTML-string markers. */
export const HOUSE_SVG = `<svg width="14" height="14" viewBox="0 0 14 14" style="position:absolute;left:-7px;top:-8px" fill="#fff" stroke="#5c0f0f" stroke-width="1" aria-hidden="true"><path d="${HOUSE}"/></svg>`;

const WALL = "M2 12V4.5h2.6v2h2v-2h2.800v2h2v-2H14V12z";
const wheel = (x: number) => `M${x - 1.6} 11a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0-3.2 0`;
const TRUCK = `M1 4h8v6H1zM9.8 5.5h2.7L15 8v2H9.8z${wheel(4.4)}${wheel(11.6)}`;

/** In the corner of the symbol, which stays readable: a wall = mans a fortification, a truck = in a vehicle. */
const cornerMark = (g: Pick<OpforGroup, "fixed" | "vehicle">) => (g.fixed ? WALL : g.vehicle ? TRUCK : null);
export function cornerSvg(g: Pick<OpforGroup, "fixed" | "vehicle">): string {
  const mark = cornerMark(g);
  return mark
    ? `<svg width="18" height="18" viewBox="-1 -1 18 18" style="position:absolute;left:-23px;top:-21px" aria-hidden="true"><rect x="-.5" y="-.5" width="17" height="17" rx="4" fill="#202427" stroke="#fff" stroke-opacity=".5"/><path d="${mark}" fill="#fff"/></svg>`
    : "";
}

/** In the other corner: the ROE they have confirmed, unless they fire at will. Same icons as in the group list. */
export function roeSvg(roe: Roe): string {
  return roe === "green"
    ? ""
    : `<svg width="18" height="18" viewBox="-1 -1 18 18" style="position:absolute;left:5px;top:-21px" aria-hidden="true"><rect x="-.5" y="-.5" width="17" height="17" rx="4" fill="#202427" stroke="#fff" stroke-opacity=".5"/><path d="${ICON[roe]}" transform="translate(1.4 1.4) scale(.55)" fill="none" stroke="${ROE_COLOR[roe]}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export function GroupSymbol({ group, size, opacity = 1 }: { group: OpforGroup; size: number; opacity?: number }) {
  const { t, locale } = useT();
  const mark = cornerMark(group);
  const name = gameName(group.name, locale) ?? t(`opfor.type.${group.garrison ? "gar" : group.type}`);
  return (
    <span
      role="img"
      aria-label={name}
      title={name}
      className="relative block shrink-0"
      style={{ width: size, height: size, opacity }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={groupSymbol(group)} alt="" width={size} height={size} draggable={false} className="block" />
      {mark && (
        <svg width="14" height="14" viewBox="-1 -1 18 18" aria-hidden className="absolute" style={{ left: -3, top: -2 }}>
          <rect x="-.5" y="-.5" width="17" height="17" rx="4" fill="#202427" stroke="#fff" strokeOpacity=".5" />
          <path d={mark} fill="#fff" />
        </svg>
      )}
      {group.garrison && (
        <svg
          width="12"
          height="12"
          viewBox="0 0 14 14"
          fill="#fff"
          stroke="#5c0f0f"
          aria-hidden
          className="absolute"
          style={{ left: size / 2 - 6, top: size / 2 - 7 }}
        >
          <path d={HOUSE} />
        </svg>
      )}
    </span>
  );
}
