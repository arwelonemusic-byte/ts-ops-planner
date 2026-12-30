"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import { useMap } from "react-leaflet";
import { useT } from "@/components/LanguageProvider";
import { ContactLine } from "@/components/opfor/OpforContactLines";
import { Icon, messageLook, type MessageLook } from "@/components/opfor/icons";
import { contactKey, isQuiet, type OpforPicture } from "@/lib/opforState";
import { wordReport } from "@/lib/opforText";
import type { OpforEntry } from "@/lib/opforTypes";

// New reports pop up over the group that sent them, stay five seconds and
// fade (the CSS animation is the clock, the pointer on a bubble stops it).
// One bubble per group: a newer report replaces the older one.

/** Room the floating panels take from the map, in px. */
export interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Bubble {
  seq: number;
  gid: number;
  text: string;
  look: MessageLook;
  at: { x: number; z: number };
  /** The contact it is about, where it is on the map. A line leads there while the bubble is up. */
  contact: { x: number; z: number } | null;
}
interface Spot {
  dx: number;
  lift: number;
  /** Below the marker, where there is no room above it. */
  under: boolean;
  w: number;
  h: number;
}
interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

const hits = (a: Box, b: Box, m = 0) => a.l < b.r + m && a.r > b.l - m && a.t < b.b + m && a.b > b.t - m;
const boxOf = (p: L.Point, s: Spot): Box => {
  const t = s.under ? p.y + 52 + s.lift : p.y - 34 - s.lift - s.h;
  return { l: p.x + s.dx, t, r: p.x + s.dx + s.w, b: t + s.h };
};

/** "Bravo 1'2" stays on one line. */
const unsplit = (s: string) => s.replace(/ (?=\d+'\d)/g, "\u00a0");

/** Finds each bubble a place clear of the others and, if possible, of other markers. */
class Placer {
  private spots = new Map<string, Spot>();

  /** A bubble keeps its place until the zoom changes, however many join it. */
  place(list: Bubble[], map: L.Map, groups: { gid: number; at: L.Point }[], inset: Insets): Map<number, Spot> {
    const zoom = map.getZoom();
    const size = map.getSize();
    const out = new Map<number, Spot>();
    const taken: Box[] = [];
    const next = new Map<string, Spot>();
    for (const b of list) {
      const p = map.latLngToContainerPoint([b.at.z, b.at.x]);
      const key = `${b.seq}@${zoom}`;
      const spot = this.spots.get(key) ?? this.find(b, p, size, taken, groups, inset);
      next.set(key, spot);
      out.set(b.seq, spot);
      taken.push(boxOf(p, spot));
    }
    this.spots = next;
    return out;
  }

  private find(
    b: Bubble,
    p: L.Point,
    size: L.Point,
    taken: Box[],
    groups: { gid: number; at: L.Point }[],
    inset: Insets,
  ): Spot {
    const px = b.text.length * 7.3;
    const lines = Math.ceil(px / 200);
    const w = Math.max(132, Math.min(290, Math.round((px / lines) * (lines > 1 ? 1.14 : 1.04)) + 86));
    const h = Math.max(44, lines * 19 + 24);
    const under = p.y - 34 - h < inset.top;
    let best: Spot | null = null;
    let bestCost = Infinity;
    for (let lift = 0; lift <= 360; lift += 12) {
      for (let dx = -w + 34; dx <= -34; dx += 6) {
        const spot = { dx, lift, under, w, h };
        const r = boxOf(p, spot);
        const outside =
          r.l < inset.left || r.r > size.x - inset.right || r.t < inset.top || r.b > size.y - inset.bottom;
        let cost = lift * 0.6 + Math.abs(dx + w / 2) * 0.1 + (outside ? 500 : 0);
        cost += taken.filter((q) => hits(r, q, 8)).length * 1000;
        for (const g of groups) {
          if (g.gid === b.gid) continue;
          const { x, y } = g.at;
          if (hits(r, { l: x - 24, r: x + 24, t: y - 20, b: y + 34 })) cost += 24;
        }
        if (cost < bestCost - 0.01) {
          best = spot;
          bestCost = cost;
        }
      }
    }
    return best!;
  }
}

export function OpforBubbles({
  log,
  picture,
  inset,
  passive,
  onOpen,
}: {
  log: OpforEntry[];
  picture: OpforPicture;
  inset: Insets;
  /** The next click belongs to the map (placing an order, ruler). */
  passive: boolean;
  onOpen: (gid: number) => void;
}) {
  const map = useMap();
  const { locale } = useT();
  // What was said before the page opened is in the log, not on the map.
  const [from] = useState(() => log[log.length - 1]?.seq ?? 0);
  const [closed, setClosed] = useState<ReadonlyMap<number, number>>(new Map());
  const [placer] = useState(() => new Placer());
  const [, setZoom] = useState(() => map.getZoom());

  // A pane of its own above the markers, so it moves with the map.
  const [host] = useState(() => {
    const pane = map.getPane("opfor-bubbles") ?? map.createPane("opfor-bubbles");
    pane.style.zIndex = "660";
    pane.style.pointerEvents = "none";
    const el = document.createElement("div");
    // React listens on `el`; the pane behind it keeps clicks from the map.
    // Leaflet's own flag is not enough: closing takes the button out of the
    // page before the click reaches the map, which then can't see the flag.
    L.DomEvent.disableClickPropagation(pane);
    L.DomEvent.on(pane, "click", L.DomEvent.stopPropagation);
    return { pane, el };
  });
  useEffect(() => {
    host.pane.appendChild(host.el);
    return () => host.el.remove();
  }, [host]);
  useEffect(() => {
    const on = () => setZoom(map.getZoom());
    map.on("zoomend", on);
    return () => {
      map.off("zoomend", on);
    };
  }, [map]);

  const bubbles = useMemo(() => {
    const latest = new Map<number, OpforEntry>();
    for (const e of log) if (e.dir === "net" && e.seq > from && !isQuiet(e)) latest.set(e.gid, e);
    const out: Bubble[] = [];
    for (const e of [...latest.values()].sort((a, b) => a.seq - b.seq)) {
      const g = picture.byId.get(e.gid);
      if (!g?.pos || g.gone || closed.get(e.gid) === e.seq) continue;
      const order = e.re === null ? undefined : log.find((o) => o.seq === e.re);
      const contact = (e.kind === "contact" && picture.contacts.find((c) => c.key === contactKey(e) && !c.dismissed)) || null;
      out.push({ seq: e.seq, gid: e.gid, text: unsplit(wordReport(e, g, order, locale, picture.byId.get(e.data.who ?? 0))), look: messageLook(e, order), at: g.pos, contact });
    }
    return out;
  }, [log, picture, closed, from, locale]);

  const spots = placer.place(
    bubbles,
    map,
    picture.groups.flatMap((g) => (g.pos && !g.gone ? [{ gid: g.gid, at: map.latLngToContainerPoint([g.pos.z, g.pos.x]) }] : [])),
    inset,
  );

  return (
    <>
      {bubbles.map((b) => b.contact && <ContactLine key={b.seq} from={b.at} to={b.contact} />)}
      {createPortal(
        bubbles.map((b) => (
          <BubbleView
            key={b.seq}
            b={b}
            spot={spots.get(b.seq)!}
            passive={passive}
            onOpen={() => onOpen(b.gid)}
            onDone={() => setClosed((m) => new Map(m).set(b.gid, b.seq))}
          />
        )),
        host.el,
      )}
    </>
  );
}

function BubbleView({
  b,
  spot,
  passive,
  onOpen,
  onDone,
}: {
  b: Bubble;
  spot: Spot;
  passive: boolean;
  onOpen: () => void;
  onDone: () => void;
}) {
  const map = useMap();
  const { t } = useT();
  const pair = useRef<HTMLDivElement>(null);
  const { x, z } = b.at;

  // Follows the map the way Leaflet moves its own markers.
  useLayoutEffect(() => {
    const parts = [...(pair.current?.children ?? [])] as HTMLElement[];
    const at: [number, number] = [z, x];
    const move = (p: L.Point) => parts.forEach((el) => L.DomUtil.setPosition(el, p));
    const put = () => move(map.latLngToLayerPoint(at));
    const glide = (e: L.ZoomAnimEvent) => {
      const m = map as unknown as { _latLngToNewLayerPoint(ll: L.LatLng, zoom: number, c: L.LatLng): L.Point };
      move(m._latLngToNewLayerPoint(L.latLng(at), e.zoom, e.center).round());
    };
    put();
    map.on("zoom viewreset", put);
    map.on("zoomanim", glide);
    return () => {
      map.off("zoom viewreset", put);
      map.off("zoomanim", glide);
    };
  }, [map, x, z]);

  const tail = 11 + spot.lift;
  const { hot, fire, icon, bubble } = b.look;
  const side = spot.under ? "top" : "bottom";
  const gap = (spot.under ? 52 : 34) + spot.lift;
  const anchor = "leaflet-zoom-animated absolute left-0 top-0 w-0 h-0";
  return (
    // Tails lie under every bubble: a long one would cross out another's text.
    <div ref={pair} className="opfor-pair">
      <div className={`${anchor} z-0`}>
        <svg
          width="20"
          height={tail}
          viewBox={`0 0 20 ${tail}`}
          aria-hidden
          className="opfor-bubble absolute pointer-events-none"
          style={{ left: -10, [side]: gap + 1 - tail }}
        >
          <polygon points={spot.under ? `0,${tail} 20,${tail} 10,0` : `0,0 20,0 10,${tail}`} fill={bubble.bg} />
        </svg>
      </div>
      <div className={`${anchor} z-1`}>
        <div
          className="opfor-bubble font-sans absolute drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)]"
          style={{ left: spot.dx, width: spot.w, [side]: gap, pointerEvents: passive ? "none" : "auto" }}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) onDone();
          }}
        >
          <div
            className={`relative rounded-[14px] flex items-start ${hot ? "font-bold" : ""}`}
            style={{ background: bubble.bg, color: bubble.ink }}
          >
            <button
              type="button"
              onClick={onOpen}
              className="flex-1 min-w-0 min-h-11 py-3 pl-[14px] flex items-start gap-2 text-left text-[14px] leading-[19px]"
            >
              <span style={{ color: bubble.icon }}>
                <Icon name={icon} size={20} stroke={2} />
              </span>
              <span className="min-w-0 text-balance">{b.text}</span>
            </button>
            <button
              type="button"
              onClick={onDone}
              aria-label={t("opfor.bubble.close")}
              className={`shrink-0 w-[42px] h-11 rounded-[14px] flex items-center justify-center ${hot && !fire ? "hover:bg-[#202427]/[0.14]" : "hover:bg-white/10"}`}
            >
              {/* The ring runs out with the five seconds. */}
              <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" aria-hidden>
                <circle cx="14" cy="14" r="11" strokeWidth="2.5" strokeOpacity="0.2" />
                <circle
                  cx="14"
                  cy="14"
                  r="11"
                  strokeWidth="2.5"
                  strokeDasharray="69.1"
                  transform="rotate(-90 14 14)"
                  className="opfor-drain"
                />
                <path d="M10.5 10.5l7 7M17.5 10.5l-7 7" strokeWidth="1.75" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
