"use client";

import { useMemo, type ComponentProps } from "react";
import { Circle, CircleMarker, Marker, Polyline } from "react-leaflet";
import L, { type DivIcon } from "leaflet";
import MapClient from "@/components/MapClient";
import { useT } from "@/components/LanguageProvider";
import { HOUSE_SVG, contactSymbol, groupSymbol } from "@/components/opfor/icons";
import { OpforBubbles, type Insets } from "@/components/opfor/OpforBubbles";
import type { Locale } from "@/lib/i18n";
import { fade, troubleNow, type OpforContact, type OpforGroup, type OpforPicture } from "@/lib/opforState";
import { groupShort } from "@/lib/opforText";
import type { OpforEntry, TaskKind } from "@/lib/opforTypes";

// The Opfor PL's map: the shared 2D map plus one layer drawn from reports.
// His own troops use the red OPFOR symbols, the players he hears about the
// blue ones, the same way round as everywhere else in the planner.

export type Selection = { type: "group"; gid: number } | { type: "contact"; key: string } | null;

/** An order being placed on the map. */
export interface Draft {
  kind: TaskKind;
  gid: number;
  /** defend: centre is set, the radius follows the cursor */
  center: { x: number; z: number } | null;
  cursor: { x: number; z: number } | null;
  r: number;
}

const GROUP_FADE_MS = 15 * 60_000;
const CONTACT_FADE_MS = 20 * 60_000;
/** Older contacts leave the map; the log still has them. */
export const CONTACT_DROP_MS = 30 * 60_000;

const YELLOW = "#f4db50";
const BLUE = "#3aa0ff";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Same HTML → same DivIcon object, so Leaflet only touches markers that changed.
const icons = new Map<string, DivIcon>();
function icon(html: string): DivIcon {
  let i = icons.get(html);
  if (!i) {
    if (icons.size > 1000) icons.clear();
    i = L.divIcon({ html, className: "", iconSize: [0, 0] });
    icons.set(html, i);
  }
  return i;
}

function label(text: string, age: string, color: string): string {
  if (!text && !age) return "";
  const tail = age
    ? `<span style="color:rgba(255,255,255,.6);margin-left:${text ? 5 : 0}px;font-variant-numeric:tabular-nums">${esc(age)}</span>`
    : "";
  return `<div style="position:absolute;left:0;top:19px;transform:translateX(-50%);white-space:nowrap;background:rgba(32,36,39,.88);color:${color};padding:1px 6px;border-radius:4px;font:500 11px/15px var(--font-roboto),system-ui">${esc(text)}${tail}</div>`;
}

function symbol(src: string, size: number, opacity: number, extra = ""): string {
  return `<img src="${src}" alt="" draggable="false" style="position:absolute;left:${-size / 2}px;top:${-size / 2}px;width:${size}px;height:${size}px;max-width:none;opacity:${opacity.toFixed(2)};${extra}">`;
}

function groupHtml(g: OpforGroup, selected: boolean, now: number, age: string, l: Locale): string {
  const o = g.lost ? 0.55 : fade(now - g.pos!.at, GROUP_FADE_MS, 0.5);
  const trouble = troubleNow(g, now) !== null;
  const ring = selected
    ? `<div style="position:absolute;left:-21px;top:-21px;width:42px;height:42px;border-radius:50%;border:2px solid ${YELLOW};box-shadow:0 0 0 1px rgba(0,0,0,.6)"></div>`
    : "";
  const dot = trouble
    ? '<div style="position:absolute;left:4px;top:-21px;width:16px;height:16px;box-sizing:border-box;border-radius:50%;background:#ff7a1a;color:#202427;border:1.5px solid #202427;font:700 11px/13px var(--font-roboto),system-ui;text-align:center">!</div>'
    : "";
  return (
    `<div style="position:absolute;width:0;height:0;cursor:pointer">${ring}` +
    symbol(groupSymbol(g), 36, o, g.lost ? "filter:grayscale(1);" : "") +
    (g.garrison ? `<div style="opacity:${o.toFixed(2)}">${HOUSE_SVG}</div>` : "") +
    dot +
    label(groupShort(g, l), age, g.lost ? "rgba(255,255,255,.6)" : "#fff") +
    `<div style="position:absolute;left:-18px;top:-18px;width:36px;height:36px"></div></div>`
  );
}

function contactHtml(c: OpforContact, selected: boolean, now: number, age: string): string {
  const o = fade(now - c.at, CONTACT_FADE_MS, 0.3);
  const ring = selected
    ? `<div style="position:absolute;left:-21px;top:-21px;width:42px;height:42px;border-radius:50%;border:2px solid ${YELLOW};box-shadow:0 0 0 1px rgba(0,0,0,.6)"></div>`
    : "";
  const count = c.type === "inf" && c.count ? `~${c.count}` : "";
  return (
    `<div style="position:absolute;width:0;height:0;cursor:pointer">${ring}` +
    symbol(contactSymbol(c.type), 32, o) +
    label(count, age, "#bfe0ff").replace("top:19px", "top:14px") +
    `<div style="position:absolute;left:-16px;top:-12px;width:32px;height:24px"></div></div>`
  );
}

const ll = (p: { x: number; z: number }): [number, number] => [p.z, p.x];

export interface OpforLayerProps {
  log: OpforEntry[];
  picture: OpforPicture;
  now: number;
  ago: (at: number) => string;
  selection: Selection;
  onSelect: (s: Selection) => void;
  draft: Draft | null;
  /** false while the next click belongs to the map (placing an order, ruler). */
  interactive: boolean;
  /** Room the panels take from the map, for the message bubbles. */
  inset: Insets;
}

function OpforLayer({ log, inset, picture, now, ago, selection, onSelect, draft, interactive }: OpforLayerProps) {
  const { locale } = useT();
  const { groups, contacts } = picture;
  // A fresh report needs no age on the map.
  const age = (at: number) => (now - at < 60_000 ? "" : ago(at));
  const shown = useMemo(
    () => contacts.filter((c) => !c.dismissed && now - c.at < CONTACT_DROP_MS),
    [contacts, now],
  );
  const drafting = draft && picture.byId.get(draft.gid);
  const draftTo = draft ? (draft.center ?? draft.cursor) : null;

  return (
    <>
      {shown.map((c) => (
        <Circle
          key={`err-${c.key}`}
          center={ll(c)}
          radius={Math.max(20, c.err)}
          pathOptions={{
            color: BLUE,
            weight: 1.5,
            opacity: 0.8 * fade(now - c.at, CONTACT_FADE_MS, 0.3),
            dashArray: "4 5",
            fillColor: BLUE,
            fillOpacity: 0.12 * fade(now - c.at, CONTACT_FADE_MS, 0.3),
            interactive: false,
          }}
        />
      ))}

      {/* Where each group was told to go, from where it last said it was. */}
      {groups.map((g) => {
        const o = g.order;
        if (!o || g.lost || g.gone || o.data.x === undefined || o.data.z === undefined) return null;
        const to = { x: o.data.x, z: o.data.z };
        const going = o.state === "sent" || o.state === "acked";
        const selected = selection?.type === "group" && selection.gid === g.gid;
        if (!going && !(o.kind === "defend" && o.state === "done")) return null;
        const strength = (o.state === "sent" ? 0.55 : 0.9) * (selected ? 1 : 0.75);
        return (
          <OrderShape
            key={`o-${g.gid}`}
            from={going ? g.pos : null}
            to={to}
            radius={o.kind === "defend" ? (o.data.r ?? 50) : null}
            opacity={strength}
            selected={selected}
          />
        );
      })}

      {drafting && draftTo && (
        <OrderShape
          key={`draft-${draft.center ? "r" : "p"}`}
          from={drafting.pos}
          to={draftTo}
          radius={draft.kind === "defend" ? draft.r : null}
          opacity={1}
          selected
        />
      )}

      {shown.map((c) => (
        <Marker
          key={`${c.key}-${interactive}`}
          position={ll(c)}
          interactive={interactive}
          zIndexOffset={-500}
          icon={icon(
            contactHtml(c, selection?.type === "contact" && selection.key === c.key, now, age(c.at)),
          )}
          eventHandlers={{ click: () => onSelect({ type: "contact", key: c.key }) }}
        />
      ))}
      {groups.map((g) => {
        if (!g.pos || g.gone) return null;
        const selected = selection?.type === "group" && selection.gid === g.gid;
        return (
          <Marker
            key={`g-${g.gid}-${interactive}`}
            position={ll(g.pos)}
            interactive={interactive}
            zIndexOffset={selected ? 1000 : 0}
            icon={icon(groupHtml(g, selected, now, age(g.pos.at), locale))}
            eventHandlers={{ click: () => onSelect({ type: "group", gid: g.gid }) }}
          />
        );
      })}

      <OpforBubbles
        log={log}
        picture={picture}
        inset={inset}
        passive={!interactive}
        onOpen={(gid) => onSelect({ type: "group", gid })}
      />
    </>
  );
}

function OrderShape({
  from,
  to,
  radius,
  opacity,
  selected,
}: {
  from: { x: number; z: number } | null;
  to: { x: number; z: number };
  radius: number | null;
  opacity: number;
  selected: boolean;
}) {
  const style = {
    color: selected ? YELLOW : "#ffffff",
    opacity,
    weight: selected ? 2.5 : 2,
    interactive: false,
  };
  return (
    <>
      {from && <Polyline positions={[ll(from), ll(to)]} pathOptions={{ ...style, dashArray: "8 7" }} />}
      {radius !== null && (
        <Circle
          center={ll(to)}
          radius={radius}
          pathOptions={{ ...style, fillColor: style.color, fillOpacity: 0.1 }}
        />
      )}
      <CircleMarker
        center={ll(to)}
        radius={5}
        pathOptions={{ ...style, color: "#202427", weight: 1.5, fillColor: style.color, fillOpacity: opacity }}
      />
    </>
  );
}

export default function OpforMap({
  layer,
  ...map
}: Omit<ComponentProps<typeof MapClient>, "children"> & { layer: OpforLayerProps }) {
  return (
    <MapClient {...map}>
      <OpforLayer {...layer} />
    </MapClient>
  );
}
