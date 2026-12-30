"use client";

import { useMemo, type ComponentProps } from "react";
import { Circle, CircleMarker, Marker, Polygon, Polyline } from "react-leaflet";
import L, { type DivIcon } from "leaflet";
import MapClient from "@/components/MapClient";
import { useT } from "@/components/LanguageProvider";
import { HOUSE_SVG, contactSymbol, cornerSvg, groupSymbol, roeSvg, troubleColor } from "@/components/opfor/icons";
import { OpforBubbles, type Insets } from "@/components/opfor/OpforBubbles";
import { OpforContactLines } from "@/components/opfor/OpforContactLines";
import { OpforGarrisonArea } from "@/components/opfor/OpforGarrisonArea";
import { OpforMarkerLayer, type OwnMarkerProps } from "@/components/opfor/OpforMarkerLayer";
import { OpforPosts } from "@/components/opfor/OpforPosts";
import type { Locale } from "@/lib/i18n";
import { strikeBearing, strikePreview, type StrikeDraft } from "@/lib/opforArtillery";
import { draftCenter, preview, type Draft, type Point } from "@/lib/opforDraft";
import {
  activeStrike,
  fade,
  orderPoints,
  takesOrders,
  troubleNow,
  type OpforContact,
  type OpforGroup,
  type OpforOrder,
  type OpforPicture,
} from "@/lib/opforState";
import { gameName, groupName, groupShort, kitLines, vehicleName, vehicleShort } from "@/lib/opforText";
import { DEFEND_ARC, type OpforEntry } from "@/lib/opforTypes";

// The Opfor PL's map: the shared 2D map plus one layer drawn from reports.
// His own troops use the red OPFOR symbols, the players he hears about the
// blue ones, the same way round as everywhere else in the planner.

export type Selection = { type: "group"; gid: number } | { type: "contact"; key: string } | null;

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

/**
 * What kind of group it is, while the pointer is on it. Part of the marker and
 * shown by CSS alone: the marker is drawn anew with every report, a Leaflet
 * tooltip would lose track of it.
 */
function groupCard(g: OpforGroup, l: Locale, kitTitle: string, fixedText: string): string {
  const kind = gameName(g.name, l);
  const vehicle = vehicleName(g.vehicleName, l);
  if (!kind && !vehicle && g.roles.length === 0 && !g.fixed) return "";
  const { up, down } = kitLines(g, l);
  return (
    `<div class="opfor-card"><b>${esc(groupName(g, l))}</b>` +
    (kind ? `<div>${esc(kind)}</div>` : "") +
    (vehicle ? `<div>${esc(vehicle)}</div>` : "") +
    (g.fixed ? `<div>${esc(fixedText)}</div>` : "") +
    (up.length + down.length
      ? `<div class="opfor-card-kit"><i>${esc(kitTitle)}</i>${up.map((s) => `<div>${esc(s)}</div>`).join("")}${down.map((s) => `<div><del>${esc(s)}</del></div>`).join("")}</div>`
      : "") +
    "</div>"
  );
}

function groupHtml(g: OpforGroup, selected: boolean, now: number, age: string, l: Locale, kitTitle: string, fixedText: string): string {
  const o = g.lost ? 0.55 : fade(now - g.pos!.at, GROUP_FADE_MS, 0.5);
  const trouble = troubleNow(g, now);
  const color = trouble && troubleColor(trouble);
  const ring = selected
    ? `<div style="position:absolute;left:-21px;top:-21px;width:42px;height:42px;border-radius:50%;border:2px solid ${YELLOW};box-shadow:0 0 0 1px rgba(0,0,0,.6)"></div>`
    : "";
  const dot = color
    ? `<div style="position:absolute;left:5px;top:3px;width:16px;height:16px;box-sizing:border-box;border-radius:50%;background:${color.bg};color:${color.ink};border:1.5px solid #202427;font:700 11px/13px var(--font-roboto),system-ui;text-align:center">!</div>`
    : "";
  return (
    `<div class="opfor-group" style="position:absolute;width:0;height:0;cursor:pointer">${ring}` +
    symbol(groupSymbol(g), 36, o, g.lost ? "filter:grayscale(1);" : "") +
    (g.garrison ? `<div style="opacity:${o.toFixed(2)}">${HOUSE_SVG}</div>` : "") +
    `<div style="opacity:${o.toFixed(2)}">${cornerSvg(g)}</div>` +
    (takesOrders(g) && !g.lost ? `<div style="opacity:${o.toFixed(2)}">${roeSvg(g.roe)}</div>` : "") +
    dot +
    label(groupShort(g, l), age, g.lost ? "rgba(255,255,255,.6)" : "#fff") +
    `<div style="position:absolute;left:-18px;top:-18px;width:36px;height:36px"></div>` +
    groupCard(g, l, kitTitle, fixedText) +
    "</div>"
  );
}

function contactHtml(c: OpforContact, selected: boolean, now: number, age: string, l: Locale): string {
  const o = fade(now - c.at, CONTACT_FADE_MS, 0.3);
  const ring = selected
    ? `<div style="position:absolute;left:-21px;top:-21px;width:42px;height:42px;border-radius:50%;border:2px solid ${YELLOW};box-shadow:0 0 0 1px rgba(0,0,0,.6)"></div>`
    : "";
  const what = c.type === "inf" ? (c.count ? `~${c.count}` : "") : (vehicleShort(c.vehicleName, l) ?? "");
  return (
    `<div style="position:absolute;width:0;height:0;cursor:pointer">${ring}` +
    symbol(contactSymbol(c.type), 32, o) +
    label(what, age, "#bfe0ff").replace("top:19px", "top:14px") +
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
  strikeDraft: StrikeDraft | null;
  /** false while the next click belongs to the map (placing an order, ruler). */
  interactive: boolean;
  /** His own markers. */
  own: OwnMarkerProps;
  /** The next click places one: squads still take theirs, bubbles don't. */
  marking: boolean;
  /** Room the panels take from the map, for the message bubbles. */
  inset: Insets;
  /** Fortifications and static weapons on the map. */
  showPosts: boolean;
}

function OpforLayer({ log, inset, picture, now, ago, selection, onSelect, draft, strikeDraft, interactive, own, marking, showPosts }: OpforLayerProps) {
  const { t, locale } = useT();
  const { groups, contacts } = picture;
  // A fresh report needs no age on the map.
  const age = (at: number) => (now - at < 60_000 ? "" : ago(at));
  const shown = useMemo(
    () => contacts.filter((c) => !c.dismissed && now - c.at < CONTACT_DROP_MS),
    [contacts, now],
  );
  const drafting = draft && picture.byId.get(draft.gid);
  const inflight = activeStrike(picture.battery, now);
  const previewStrike = strikeDraft ? strikePreview(strikeDraft, picture.battery) : null;

  return (
    <>
      <OpforGarrisonArea groups={groups} />
      <OpforContactLines contacts={shown} byId={picture.byId} />
      <OpforMarkerLayer {...own} interactive={interactive} />
      {showPosts && picture.posts.length > 0 && <OpforPosts posts={picture.posts} groups={groups} />}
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
        if (!o || g.lost || g.gone) return null;
        const going = o.state === "sent" || o.state === "acked";
        const selected = selection?.type === "group" && selection.gid === g.gid;
        if (!going && !(o.kind === "defend" && o.state === "done")) return null;
        const strength = (o.state === "sent" ? 0.55 : 0.9) * (selected ? 1 : 0.75);
        return (
          <OrderShape
            key={`o-${g.gid}`}
            shape={sentShape(o, going)}
            from={going && !(o.data.cycle && (o.leg > 0 || (g.pos && g.pos.at > o.at))) ? g.pos : null}
            opacity={strength}
            selected={selected}
          />
        );
      })}

      {drafting && <OrderShape key="draft" shape={draftShape(draft)} from={drafting.pos} opacity={1} selected />}
      {inflight && (
        <StrikeShape
          key={`strike-${inflight.seq}`}
          pts={orderPoints(inflight.data)}
          r={inflight.data.pts ? null : (inflight.data.r ?? 50)}
          faint
        />
      )}
      {previewStrike && previewStrike.pts.length > 0 && (
        <StrikeShape
          key="strike-draft"
          pts={previewStrike.pts}
          r={previewStrike.pattern === "circle" ? previewStrike.r : null}
          faint={false}
        />
      )}

      {shown.map((c) => (
        <Marker
          key={`${c.key}-${interactive}`}
          position={ll(c)}
          interactive={interactive}
          zIndexOffset={-500}
          icon={icon(
            contactHtml(c, selection?.type === "contact" && selection.key === c.key, now, age(c.at), locale),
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
            icon={icon(groupHtml(g, selected, now, age(g.pos.at), locale, t(g.fallen ? "opfor.kit" : "opfor.kitFirst"), t("opfor.fixed")))}
            riseOnHover
            eventHandlers={{ click: () => onSelect({ type: "group", gid: g.gid }) }}
          />
        );
      })}

      <OpforBubbles
        log={log}
        picture={picture}
        inset={inset}
        passive={!interactive || marking}
        onOpen={(gid) => onSelect({ type: "group", gid })}
      />
    </>
  );
}

/** An order as the map draws it, sent or still being put together. */
interface Shape {
  /** Route, target, or the two ends of a defence line. */
  pts: Point[];
  /** Number of the first point: the ones before it are behind him. */
  first: number;
  line: boolean;
  cycle: boolean;
  slow: boolean;
  center: Point | null;
  r: number | null;
  dir: number | null;
}

function sentShape(o: OpforOrder, going: boolean): Shape {
  const d = o.data;
  const line = o.kind === "defend" && !!d.pts;
  const all = orderPoints(d);
  const passed = going && !d.cycle ? Math.min(o.leg, all.length - 1) : 0;
  return {
    pts: all.slice(passed),
    first: passed + 1,
    line,
    cycle: !!d.cycle,
    slow: !!d.slow,
    center: d.x === undefined || d.z === undefined ? null : { x: d.x, z: d.z },
    r: o.kind === "defend" && !line ? (d.r ?? 50) : null,
    dir: o.kind === "defend" ? (d.dir ?? null) : null,
  };
}

function draftShape(draft: Draft): Shape {
  const d = preview(draft);
  const { cycle, slow, r, dir } = d;
  return { pts: d.pts, first: 1, line: d.kind === "defend" && d.shape === "line", cycle, slow, center: draftCenter(d), r, dir };
}

/** The place `m` metres from p in that direction. */
const off = (p: Point, deg: number, m: number): Point => ({
  x: p.x + Math.sin((deg * Math.PI) / 180) * m,
  z: p.z + Math.cos((deg * Math.PI) / 180) * m,
});

const number = (n: number, color: string) =>
  icon(
    `<div style="position:absolute;left:-9px;top:-9px;width:18px;height:18px;box-sizing:border-box;border-radius:50%;background:${color};border:1.5px solid #202427;color:#202427;font:700 11px/15px var(--font-roboto),system-ui;text-align:center">${n}</div>`,
  );

function OrderShape({
  shape,
  from,
  opacity,
  selected,
}: {
  shape: Shape;
  from: Point | null;
  opacity: number;
  selected: boolean;
}) {
  const { pts, line, center, r, dir } = shape;
  const color = selected ? YELLOW : "#ffffff";
  const style = { color, opacity, weight: selected ? 2.5 : 2, interactive: false };
  // Walking is dotted, running is dashed.
  const way = { ...style, fill: false, dashArray: shape.slow ? "1 8" : "8 7", weight: style.weight + (shape.slow ? 1.5 : 0) };
  if (pts.length === 0) return null;
  const many = !line && (pts.length > 1 || shape.first > 1);
  // Lines are drawn from the middle, areas from the rim.
  const reach = center && dir !== null ? (line ? Math.max(25, dist(pts) * 0.4) : (r ?? 0) * 1.35) : 0;

  return (
    <>
      {from && <Polyline positions={[ll(from), ll(line && center ? center : pts[0])]} pathOptions={way} />}
      {!line && pts.length > 1 && (
        <Polyline positions={(shape.cycle ? [...pts, pts[0]] : pts).map(ll)} pathOptions={way} />
      )}
      {line && pts.length > 1 && (
        <Polyline positions={pts.map(ll)} pathOptions={{ ...style, weight: 6, lineCap: "round" }} />
      )}
      {r !== null && center && (
        <Circle
          center={ll(center)}
          radius={r}
          pathOptions={{ ...style, fillColor: color, fillOpacity: dir === null ? 0.1 : 0.05 }}
        />
      )}
      {r !== null && center && dir !== null && (
        <Polygon
          positions={[center, ...Array.from({ length: 13 }, (_, i) => off(center, dir + (i / 12 - 0.5) * DEFEND_ARC, r))].map(ll)}
          pathOptions={{ ...style, stroke: false, fillColor: color, fillOpacity: 0.25 }}
        />
      )}
      {center && dir !== null && (
        <Watch from={line ? center : off(center, dir, r ?? 0)} tip={off(center, dir, reach)} dir={dir} style={style} />
      )}
      {pts.map((p, i) =>
        many && selected ? (
          <Marker key={i} position={ll(p)} interactive={false} opacity={opacity} icon={number(shape.first + i, color)} />
        ) : (
          <CircleMarker
            key={i}
            center={ll(p)}
            radius={line ? 4 : 5}
            pathOptions={{ ...style, color: "#202427", weight: 1.5, fillColor: color, fillOpacity: opacity }}
          />
        ),
      )}
    </>
  );
}

const dist = (pts: Point[]) => (pts.length < 2 ? 0 : Math.hypot(pts[1].x - pts[0].x, pts[1].z - pts[0].z));

const ARTY_COLOR = "#ff7a1a";
const ARTY_LINE_HALF_WIDTH = 12.5; // matches TS_OpforTuning.artyLineWidth (25 m)

/** Circle or line artillery target zone, either being drawn or in flight (faint). */
function StrikeShape({ pts, r, faint }: { pts: Point[]; r: number | null; faint: boolean }) {
  if (pts.length === 0) return null;
  const opacity = faint ? 0.55 : 0.95;
  const fillOpacity = faint ? 0.12 : 0.2;
  const style: L.PathOptions = {
    color: ARTY_COLOR,
    weight: faint ? 2 : 2.5,
    opacity,
    dashArray: faint ? "6 6" : undefined,
    fillColor: ARTY_COLOR,
    fillOpacity,
    interactive: false,
  };

  // Line barrage: two endpoints + 25 m lateral scatter corridor + bearing arrowhead
  if (pts.length >= 2 && r === null) {
    const [a, b] = pts;
    const dir = strikeBearing(a, b);
    const corridor = [
      off(a, dir - 90, ARTY_LINE_HALF_WIDTH),
      off(b, dir - 90, ARTY_LINE_HALF_WIDTH),
      off(b, dir + 90, ARTY_LINE_HALF_WIDTH),
      off(a, dir + 90, ARTY_LINE_HALF_WIDTH),
    ].map(ll);
    return (
      <>
        <Polygon positions={corridor} pathOptions={style} />
        <Polyline
          positions={[ll(a), ll(b)]}
          pathOptions={{ color: ARTY_COLOR, weight: faint ? 2 : 3, opacity, dashArray: "5 5", interactive: false }}
        />
        {!faint && <Watch from={a} tip={b} dir={dir} style={{ color: ARTY_COLOR, opacity: 0.9, weight: 2, interactive: false }} />}
        {pts.map((p, i) => (
          <CircleMarker
            key={i}
            center={ll(p)}
            radius={faint ? 3.5 : 4.5}
            pathOptions={{ color: "#202427", weight: 1.5, fillColor: ARTY_COLOR, fillOpacity: opacity, interactive: false }}
          />
        ))}
      </>
    );
  }

  // Circle barrage (or first point clicked before radius/end)
  const center = pts[0];
  return (
    <>
      {r !== null && <Circle center={ll(center)} radius={r} pathOptions={style} />}
      <CircleMarker
        center={ll(center)}
        radius={faint ? 4 : 5}
        pathOptions={{ color: "#202427", weight: 1.5, fillColor: ARTY_COLOR, fillOpacity: opacity, interactive: false }}
      />
    </>
  );
}

/** Arrow in the direction they watch, in metres like everything else here. */
function Watch({ from, tip, dir, style }: { from: Point; tip: Point; dir: number; style: L.PathOptions }) {
  const head = Math.max(5, Math.hypot(tip.x - from.x, tip.z - from.z) * 0.3);
  return (
    <Polyline
      positions={[
        [ll(from), ll(tip)],
        [ll(off(tip, dir + 145, head)), ll(tip), ll(off(tip, dir - 145, head))],
      ]}
      pathOptions={{ ...style, fill: false }}
    />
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
