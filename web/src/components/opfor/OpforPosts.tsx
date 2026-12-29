"use client";

import { useEffect, useMemo, useState } from "react";
import { Marker, useMap, useMapEvents } from "react-leaflet";
import L, { type DivIcon } from "leaflet";
import { useT } from "@/components/LanguageProvider";
import { postLines } from "@/lib/opforPostText";
import { postWeight, type FortKind, type GunKind, type OpforPost } from "@/lib/opforPosts";
import type { OpforGroup } from "@/lib/opforState";

// Fortifications and static weapons under the squads: small, dark and never in
// the way of a click. A round symbol is a gun in the open, a square one a
// fortification, with its gun inside when it has one. The gun signs are the
// NATO ones for equipment.

/** 16 x 16, stroked. */
const GUN: Record<GunKind, string> = {
  mg: "M8 13.5V3M5.2 5.8 8 2.8l2.8 3M5.5 13.5h5",
  hmg: "M8 13.5V3M5.2 5.8 8 2.8l2.8 3M5.5 13.5h5M5.5 9.5h5",
  gl: "M8 13.5v-3M8 6.5V2.8M5.5 5 8 2.5 10.5 5M5.5 13.5h5M6 8.5a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  rcl: "M6 13.5V4.5M10 13.5V4.5M5.5 4.8 8 2.5l2.5 2.3",
  atgm: "M8 13.5V2.5M4 13.5 8 6.5l4 7",
  mortar: "M5.5 11a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M8 8.5V2.5M5.5 5 8 2.5 10.5 5",
  aa: "M8 10V2.5M5.5 5 8 2.5 10.5 5M3.5 13.5a4.5 4 0 0 1 9 0z",
  howitzer: "M5.5 13.5v-9M10.5 13.5v-9M8 13.5V2.5",
};
const FORT: Record<FortKind, string> = {
  nest: "M3 10.5a5 5 0 0 1 10 0M3 13h10",
  bunker: "M2.5 13V7l3-3.5h5l3 3.5v6zM5 8.5h6",
  tower: "M4.5 3h7v4h-7zM5.5 7 4 13.5M10.5 7l1.5 6.5M5 10.3h6",
  checkpoint: "M3.5 13.5V5M3.5 7.5 13 4.5M2 13.5h3",
  barricade: "M3 4l10 8M13 4 3 12M2.5 8h11",
  sandbags: "M2.5 12.5h11M3.5 12.5V9.3h9v3.2M8 12.5V9.3M5.5 9.3V6.2h5v3.1",
  trench: "M2 5h3.5v5h5V5H14",
  mortarpit: "M3 7v6h10V7",
};

/** Map zoom (0 = one pixel a metre) under which there is only a dot, and under which the symbols are smaller. */
const DOT_BELOW = -2;
const SMALL_BELOW = -1;
const SMALL = 0.78;
/** Half a squad's symbol and half of ours: closer than this one would hide the other. */
const CLEAR = 29;
/** The squad's name below its symbol: half its width, and how far down it reaches. */
const LABEL = { x: 34, y: 42 };

interface Spot {
  key: string;
  posts: OpforPost[];
  at: [number, number];
  /** Moved aside by this many pixels, out from under a squad. */
  dx: number;
  dy: number;
}

const icons = new Map<string, DivIcon>();
function icon(html: string): DivIcon {
  let i = icons.get(html);
  if (!i) {
    if (icons.size > 500) icons.clear();
    i = L.divIcon({ html, className: "", iconSize: [0, 0] });
    icons.set(html, i);
  }
  return i;
}

function symbolHtml({ posts, dx, dy }: Spot, zoom: number, on: boolean): string {
  const p = posts[0];
  const dot = zoom < DOT_BELOW;
  const size = dot ? 7 : 18;
  const at = `position:absolute;left:${-size / 2}px;top:${-size / 2}px`;
  const shape = `width:${size}px;height:${size}px;box-sizing:border-box;border-radius:${p.fort ? (dot ? 1 : 4) : 50}${p.fort ? "px" : "%"}`;
  if (dot) return `<div style="${at};${shape};background:#7c1f1a;border:1px solid rgba(255,255,255,${on ? 1 : 0.55})"></div>`;
  const dirs = [...new Set(posts.flatMap((it) => (it.dir === null ? [] : [Math.round(it.dir / 10) * 10])))].slice(0, 4);
  const tips = dirs
    .map((d) => `<path d="M-4.5 -11 0 -17 4.5 -11z" transform="rotate(${d})" fill="#ffd9d4" stroke="#3d0d0b" stroke-width="1"/>`)
    .join("");
  const front = tips
    ? `<svg width="36" height="36" viewBox="-18 -18 36 36" style="position:absolute;left:-18px;top:-18px" aria-hidden="true">${tips}</svg>`
    : "";
  const count =
    posts.length > 1
      ? `<div style="position:absolute;left:5px;top:3px;min-width:11px;height:11px;border-radius:6px;background:#202427;color:#fff;font:700 9px/11px var(--font-roboto),system-ui;text-align:center">${posts.length}</div>`
      : "";
  const sign = p.gun ? GUN[p.gun] : FORT[p.fort!];
  const scale = zoom < SMALL_BELOW && !on ? ` scale(${SMALL})` : "";
  return (
    `<div style="position:absolute;width:0;height:0;transform:translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)${scale};opacity:${on ? 1 : 0.88}">${front}` +
    `<div style="${at};${shape};background:#5c1512;border:1px solid rgba(255,255,255,.75)"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#ffd9d4" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" style="display:block" aria-hidden="true"><path d="${sign}"/></svg></div>` +
    `${count}</div>`
  );
}

/** Which symbols there are at this zoom: what would overlap becomes one, and none hides under a squad. */
function layOut(map: L.Map, zoom: number, posts: OpforPost[], groups: OpforGroup[]): Spot[] {
  const px = (x: number, z: number) => map.project([z, x], zoom);
  const near = zoom < SMALL_BELOW ? 14 : 17;
  const heaps: { at: L.Point; posts: OpforPost[] }[] = [];
  for (const p of [...posts].sort((a, b) => postWeight(b) - postWeight(a))) {
    const at = px(p.x, p.z);
    const heap = heaps.find((h) => h.at.distanceTo(at) < near);
    if (heap) heap.posts.push(p);
    else heaps.push({ at, posts: [p] });
  }
  const squads = groups.flatMap((g) => (g.pos && !g.gone ? [px(g.pos.x, g.pos.z)] : []));
  return heaps.map((h) => {
    const first = h.posts[0];
    const spot: Spot = { key: `${first.x}:${first.z}:${first.model}`, posts: h.posts, at: [first.z, first.x], dx: 0, dy: 0 };
    if (zoom < DOT_BELOW) return spot;
    const squad = squads.find((s) => {
      const d = h.at.subtract(s);
      return Math.hypot(d.x, d.y) < CLEAR - 3 || (d.y > 0 && d.y < LABEL.y && Math.abs(d.x) < LABEL.x);
    });
    if (!squad) return spot;
    // In front of its crew, where the gun points. Without a front on the side where it is.
    const off = h.at.subtract(squad);
    const deg = first.dir ?? (off.x < 0 ? 270 : 90);
    const rad = (deg * Math.PI) / 180;
    const reach = Math.cos(rad) < -0.5 ? LABEL.y + 5 : CLEAR;
    spot.dx = Math.sin(rad) * reach - off.x;
    spot.dy = -Math.cos(rad) * reach - off.y;
    return spot;
  });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const CARD_MAX = 5;

/**
 * Goes by the distance to the pointer, like the garrison area: the symbols take
 * no mouse events, so every click still reaches the map or a squad.
 */
export function OpforPosts({ posts, groups }: { posts: OpforPost[]; groups: OpforGroup[] }) {
  const { locale } = useT();
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  const [hover, setHover] = useState<string | null>(null);
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const dot = zoom < DOT_BELOW;
  const spots = useMemo(() => layOut(map, zoom, posts, groups), [map, zoom, posts, groups]);

  useEffect(() => {
    const box = map.getContainer();
    const move = (e: PointerEvent) => {
      const r = box.getBoundingClientRect();
      const [x, y] = [e.clientX - r.left, e.clientY - r.top];
      const off = (at: [number, number], dx = 0, dy = 0) => {
        const p = map.latLngToContainerPoint(at);
        return Math.hypot(p.x + dx - x, p.y + dy - y);
      };
      // A squad has a card of its own.
      const squad = groups.some((g) => g.pos && !g.gone && off([g.pos.z, g.pos.x]) <= 18);
      const hit = squad ? undefined : spots.find((s) => off(s.at, s.dx, s.dy) <= (dot ? 8 : 12));
      setHover(hit?.key ?? null);
    };
    const leave = () => setHover(null);
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerleave", leave);
    return () => {
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerleave", leave);
    };
  }, [map, spots, groups, dot]);

  const shown = spots.find((s) => s.key === hover);
  return (
    <>
      {spots.map((s) => (
        <Marker
          key={s.key}
          position={s.at}
          interactive={false}
          keyboard={false}
          zIndexOffset={-5000}
          icon={icon(symbolHtml(s, zoom, s === shown))}
        />
      ))}
      {shown && (
        <Marker key="card" position={shown.at} interactive={false} keyboard={false} zIndexOffset={2000} icon={icon(cardHtml(shown, locale))} />
      )}
    </>
  );
}

function cardHtml({ posts, dx, dy }: Spot, locale: Parameters<typeof postLines>[1]): string {
  const rows = posts.slice(0, CARD_MAX).map((p, i) => {
    const [head, ...rest] = postLines(p, locale);
    return `<div${i ? ' class="opfor-card-kit"' : ""}><b>${esc(head)}</b>${rest.map((t) => `<div>${esc(t)}</div>`).join("")}</div>`;
  });
  if (posts.length > CARD_MAX) rows.push(`<div class="opfor-card-kit">+ ${posts.length - CARD_MAX}</div>`);
  return `<div style="position:absolute;left:${dx.toFixed(1)}px;top:${dy.toFixed(1)}px;width:0;height:0"><div class="opfor-card" style="display:block">${rows.join("")}</div></div>`;
}
