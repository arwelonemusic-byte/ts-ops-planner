"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useT } from "@/components/LanguageProvider";
import type { MapApi, RulerRender } from "@/components/MapClient";
import { HOT_INK, Icon, type IconName } from "@/components/opfor/icons";
import { OpforArtilleryPanel } from "@/components/opfor/OpforArtilleryPanel";
import { OpforCommandBar, draftOptions, type Placing } from "@/components/opfor/OpforCommandBar";
import { OpforGroupList } from "@/components/opfor/OpforGroupList";
import { OpforLog } from "@/components/opfor/OpforLog";
import type { Selection } from "@/components/opfor/OpforMap";
import { OpforMessages, useOpforMessages } from "@/components/opfor/OpforMessages";
import { OpforMarkerPanel } from "@/components/opfor/OpforMarkerPanel";
import { OpforToolbar, type Measuring, type OpforPanel } from "@/components/opfor/OpforToolbar";
import { FOCUS, HOVER, HOVER_DARK, PANEL, PLATE, SHADOW, Tip } from "@/components/opfor/ui";
import type { HeightmapSampler } from "@/lib/heightmap";
import { HUB_URL } from "@/lib/hubLink";
import { MAPS, findMap } from "@/lib/maps";
import {
  newStrikeDraft,
  strikeBearing,
  strikeClick,
  strikeLength,
  strikeLimits,
  strikeMissing,
  strikePreview,
  strikeReady,
  strikeToOrder,
  strikeUndo,
  type StrikeDraft,
} from "@/lib/opforArtillery";
import { click, lineLength, missing, newDraft, nextStep, preview, routeLength, toOrder, undo, type Draft } from "@/lib/opforDraft";
import { batteryBusy, batteryCooldown, buildPicture, canRegroup, type OpforGroup } from "@/lib/opforState";
import { groupName, lookName } from "@/lib/opforText";
import { ROUTE_MAX, type OpforEntry, type OrderKind, type TaskKind } from "@/lib/opforTypes";
import { computeRadialLos, type RadialLosResult } from "@/lib/radialLos";
import { resolveReplayMapKey, type ReplayData } from "@/lib/replay";
import { useOpfor, type OpforStatus, type OrderInput } from "@/lib/useOpfor";
import { useOpforMarkers } from "@/lib/useOpforMarkers";
import { useOpforPrefs } from "@/lib/useOpforPrefs";

// Opfor PL: a human commands the enemy AI through late, incomplete reports.
// Everything on screen comes from the session log (lib/opforState.ts).

const OpforMap = dynamic(() => import("@/components/opfor/OpforMap"), { ssr: false });

/** Metres per minute of a group on foot, measured on the server (250 m in 80-100 s). */
const WALK_M_PER_MIN = 160;
/** The same at the relaxed pace. */
const SLOW_M_PER_MIN = 85;

type Point = { worldX: number; worldY: number };

/** Where a log line happened, for "click to show". */
function placeOf(e: OpforEntry): { x: number; z: number } | null {
  const { x, z, px, pz } = e.data;
  if (x !== undefined && z !== undefined) return { x, z };
  if (px !== undefined && pz !== undefined) return { x: px, z: pz };
  return null;
}

/** After the first group has reported in, the rest follow within about this long. */
const ARRIVING_MS = 45_000;
/** So long he is told how many groups he got when players came near another area. */
const NEW_TROOPS_MS = 30_000;
/** So long the game may still be looking for the forces that are there from the start. */
const LOOKING_MS = 60_000;
/** The game stops polling 20 s after /opforpl off. A link later than this means it was opened again. */
const REOPENED_MS = 30_000;

export default function OpforView({ code, token }: { code: string; token: string | null }) {
  const { t, locale } = useT();
  const net = useOpfor(code, token);
  const { marks, now, order: sendOrder, mark } = net;
  const ready = net.status === "ready";
  // What was said on the radio. Messages with the admins are something else.
  const log = useMemo(() => net.log.filter((e) => e.kind !== "msg"), [net.log]);

  const picture = useMemo(() => buildPicture(log, marks), [log, marks]);
  /** What was said on the net. Positions, battery config, unlocked crews and who was there from the start only change the map. */
  const talk = useMemo(
    () => log.filter((e) => !["posts", "battery", "areas", "unlock"].includes(e.kind) && !(e.kind === "join" && e.data.start === 1)),
    [log],
  );
  const [picked, setPicked] = useState<Selection>(null);
  const [drafted, setDraft] = useState<Draft | null>(null);
  const [strikeDraft, setStrikeDraft] = useState<StrikeDraft>(() => newStrikeDraft());
  const [strikeSending, setStrikeSending] = useState(false);
  const [ruler, setRuler] = useState<RulerRender | null>(null);
  const [measuring, setMeasuring] = useState<Measuring>(null);
  /** What the drawing on the map is. It stays there while he gives orders. */
  const [measured, setMeasured] = useState<"line" | "radial">("line");
  const [heights, setHeights] = useState<HeightmapSampler | null>(null);
  /** The shaded ground, and the circle it belongs to. */
  const [radial, setRadial] = useState<{ of: RulerRender; mask: RadialLosResult | null } | null>(null);
  const [error, setError] = useState<"opfor.err.rate" | "opfor.err.send" | null>(null);
  const [sat, setSat] = useState(false);
  const [panel, setPanel] = useState<OpforPanel>(null);
  const [prefs, setPrefs] = useOpforPrefs();
  const own = useOpforMarkers(code);
  /** While its panel is open the marker tool owns the clicks on empty ground. */
  const marking = panel === "markers";
  /** A marker he clicks brings up the panel for as long as it is selected. */
  const shownPanel = own.selected ? "markers" : panel;
  const inbox = useOpforMessages(code, net.log, ready, shownPanel === "messages");
  /** Last line of the log when the selection changed. */
  const [sinceSeq, setSinceSeq] = useState(0);
  const [focus, setFocus] = useState<{ worldX: number; worldY: number; zoom: number; key: number } | null>(null);

  // A contact can leave the map, a group can be taken away.
  const selection =
    picked?.type === "contact" && !picture.contacts.some((c) => c.key === picked.key && !c.dismissed)
      ? null
      : picked;
  const group = selection?.type === "group" ? (picture.byId.get(selection.gid) ?? null) : null;
  const contact =
    selection?.type === "contact" ? (picture.contacts.find((c) => c.key === selection.key) ?? null) : null;

  const ago = useCallback(
    (at: number) => {
      const min = Math.floor(Math.max(0, now - at) / 60_000);
      if (min < 1) return t("opfor.ago.now");
      if (min < 60) return t("opfor.ago.min", { n: min });
      return t("opfor.ago.hour", { h: Math.floor(min / 60), n: min % 60 });
    },
    [now, t],
  );
  /** "3 min ago", for use inside a sentence. */
  const since = (at: number) => (now - at < 60_000 ? ago(at) : t("opfor.ago.since", { ago: ago(at) }));

  // ---- map -----------------------------------------------------------------

  const [mapKey, setMapKey] = useState<string | null>(null);
  const [mapUnknown, setMapUnknown] = useState(false);
  useEffect(() => {
    if (!ready || mapKey) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/opfor/${encodeURIComponent(code)}/meta`);
        if (!res.ok || cancelled) return;
        const m = (await res.json()) as {
          world: string;
          terrainResource: string;
          worldFileName: string;
        };
        const key = resolveReplayMapKey({ world: m.world, meta: m } as unknown as ReplayData);
        if (cancelled) return;
        if (key) setMapKey(key);
        else setMapUnknown(true);
      } catch {
        // The next try follows.
      }
    };
    void load();
    const id = setInterval(load, 15_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [ready, code, mapKey]);

  // Open on his own forces, once: afterwards the view is his.
  const [mapApi, setMapApi] = useState<MapApi | null>(null);
  const fittedRef = useRef(false);
  useEffect(() => {
    if (!mapApi || fittedRef.current) return;
    const at = picture.groups.flatMap((g) => (g.pos ? [g.pos] : []));
    if (at.length === 0) return;
    fittedRef.current = true;
    const xs = at.map((p) => p.x);
    const zs = at.map((p) => p.z);
    const pad = 500;
    const [x0, x1] = [Math.min(...xs) - pad, Math.max(...xs) + pad];
    const [z0, z1] = [Math.min(...zs) - pad, Math.max(...zs) + pad];
    // More room on the right and below, where the log and the command panel lie.
    mapApi.fitArea?.(x0, z0 - (z1 - z0) * 0.2, x1 + (x1 - x0) * 0.25, z1);
  }, [mapApi, picture.groups]);

  /** Centres the map there. Keeps his zoom unless he is looking at the whole island. */
  const show = useCallback(
    (p: { x: number; z: number } | null | undefined) => {
      if (!p) return;
      const view = mapApi?.getView();
      const size = Math.min(window.innerWidth, window.innerHeight);
      const zoom = view ? Math.log2(size / (2 * view.radius)) : -2;
      setFocus((f) => ({
        worldX: p.x,
        worldY: p.z,
        zoom: Math.max(-2, Math.min(4, zoom)),
        key: (f?.key ?? 0) + 1,
      }));
    },
    [mapApi],
  );

  const battery = picture.battery;
  const artyCooldown = batteryCooldown(battery, now);
  const artyBusy = batteryBusy(battery, now);
  const artyOpen = shownPanel === "artillery" && !!battery && !artyCooldown;
  const strikePicking = artyOpen && strikeDraft.picking;

  // Close the artillery panel if cooldown kicks in while it is open.
  useEffect(() => {
    if (panel === "artillery" && (!battery || artyCooldown)) {
      setPanel(null);
      setStrikeDraft((d) => (d.picking ? { ...d, picking: false, cursor: null } : d));
    }
  }, [panel, battery, artyCooldown]);

  /** Orders, squads and measurements take the map back from the marker tool. */
  const { deselect: deselectMarker } = own;
  const endMarking = useCallback(() => {
    deselectMarker();
    setPanel((p) => (p === "markers" ? null : p));
  }, [deselectMarker]);

  const stopStrikePicking = useCallback(() => {
    setStrikeDraft((d) => (d.picking ? { ...d, picking: false, cursor: null } : d));
  }, []);

  const lastSeq = log[log.length - 1]?.seq ?? 0;
  const select = useCallback(
    (s: Selection) => {
      setPicked(s);
      setSinceSeq(lastSeq);
      setDraft(null);
      setError(null);
      if (s) {
        endMarking();
        stopStrikePicking();
      }
    },
    [lastSeq, endMarking, stopStrikePicking],
  );

  /** Where the newest report came from. */
  const lastReport = useCallback(() => {
    const last = talk.findLast((it) => it.dir === "net" && placeOf(it));
    if (!last) return;
    show(placeOf(last));
    select({ type: "group", gid: last.gid });
  }, [talk, show, select]);

  /** Many lines ("roger", casualties, radio checks) name no place: then where the squad last said it was. */
  const openLine = useCallback(
    (e: OpforEntry) => {
      const g = picture.byId.get(e.gid);
      if (g) select({ type: "group", gid: g.gid });
      show(placeOf(e) ?? g?.pos);
    },
    [picture, select, show],
  );
  const showGroup = useCallback(
    (g: OpforGroup) => {
      select({ type: "group", gid: g.gid });
      show(g.pos);
    },
    [select, show],
  );
  const deselect = useCallback(() => select(null), [select]);

  // ---- orders --------------------------------------------------------------

  const send = useCallback(
    async (o: OrderInput) => {
      setError(null);
      const result = await sendOrder(o);
      if (result !== "ok") setError(result === "rate" ? "opfor.err.rate" : "opfor.err.send");
      return result === "ok";
    },
    [sendOrder],
  );
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(id);
  }, [error]);

  const canMove = !!group && !group.garrison && !group.fixed && !group.gone && !picture.closed;
  // The order he is putting together. It goes with the group: another one is selected, or a Game Master took it.
  const draft =
    canMove && drafted?.gid === group.gid && (!group.vehicle || drafted.kind === "move") ? drafted : null;

  const command = useCallback(
    (kind: OrderKind) => {
      if (!group || group.gone || picture.closed) return;
      if (kind === "sitrep" || kind === "checkin" || (kind === "unlock" && group.fixed)) {
        void send({ gid: group.gid, kind });
        return;
      }
      // Nothing to click on the map: he runs to whoever is closest.
      if (kind === "regroup") {
        if (!canRegroup(group)) return;
        setDraft(null);
        void send({ gid: group.gid, kind });
        return;
      }
      if (!canMove || kind === "roe" || (group.vehicle && kind !== "move")) return;
      setMeasuring(null);
      setRuler((r) => (r?.pending ? null : r));
      endMarking();
      stopStrikePicking();
      // The same button again puts it away, but never a route he has already clicked together.
      setDraft((d) => {
        if (d?.gid !== group.gid || d.kind !== kind) return newDraft(kind as TaskKind, group.gid);
        return d.pts.length > 0 ? d : null;
      });
    },
    [group, canMove, picture.closed, send, endMarking, stopStrikePicking],
  );

  /** Nothing goes out before this. When it fails he gets it back to try again. */
  const giveOrder = () => {
    const order = draft && toOrder(draft);
    if (!order) return;
    setDraft(null);
    void send(order).then((ok) => {
      if (ok) return;
      endMarking();
      setDraft((d) => d ?? draft);
    });
  };

  const measure = useCallback((kind: "line" | "radial") => {
    setDraft(null);
    setRuler(null);
    setMeasured(kind);
    setMeasuring((m) => (m === kind ? null : kind));
    endMarking();
    stopStrikePicking();
  }, [endMarking, stopStrikePicking]);

  function openPanel(next: OpforPanel) {
    // The panel was only there for the marker he clicked: what it covered comes back.
    if (next === null && own.selected && !marking) {
      own.deselect();
      return;
    }
    own.deselect();
    if (next !== "artillery") stopStrikePicking();
    setPanel(next);
    if (next !== "markers" && next !== "artillery") return;
    setDraft(null);
    setMeasuring(null);
    setRuler((r) => (r?.pending ? null : r));
  }

  const toggleStrikePick = () => {
    setDraft(null);
    setMeasuring(null);
    setRuler((r) => (r?.pending ? null : r));
    endMarking();
    setStrikeDraft((d) =>
      d.picking
        ? { ...d, picking: false, cursor: null }
        : { ...d, pts: [], r: null, cursor: null, picking: true },
    );
  };

  const requestStrike = () => {
    if (!battery || artyCooldown || artyBusy || strikeSending || picture.closed) return;
    const order = strikeToOrder(strikeDraft, battery);
    if (!order) return;
    const prev = strikeDraft;
    setStrikeSending(true);
    setStrikeDraft((d) => ({ ...d, pts: [], r: null, picking: false, cursor: null }));
    setPanel(null);
    void send(order).then((ok) => {
      setStrikeSending(false);
      if (!ok) {
        setStrikeDraft(prev);
        setPanel("artillery");
      }
    });
  };

  // A click or drag on a marker redraws it before the browser's own click
  // comes, which then lands on the map. That one is not his.
  const markerAtRef = useRef(0);
  const onMarker = {
    click: (id: string) => {
      markerAtRef.current = Date.now();
      own.select(id);
    },
    // As in the planner: with the tool open the marker he moved is selected, else a drag only moves it.
    drag: (id: string, p: Point) => {
      markerAtRef.current = Date.now();
      own.move(id, p);
      if (marking && own.selected?.id !== id) own.select(id);
    },
  };

  // Too heavy for every move of the mouse, so only once both clicks are made.
  useEffect(() => {
    if (measured !== "radial" || !heights || !ruler?.end || ruler.pending) return;
    const { start, end } = ruler;
    const radius = Math.hypot(end[0] - start[0], end[1] - start[1]);
    // The circle appears first. A big one is drawn coarser, it would freeze the page.
    const id = requestAnimationFrame(() =>
      setRadial({ of: ruler, mask: computeRadialLos(heights, start, radius, { mPerPx: Math.max(4, radius / 400) }) }),
    );
    return () => cancelAnimationFrame(id);
  }, [measured, heights, ruler]);

  function onMapClick(p: Point) {
    if (Date.now() - markerAtRef.current < 50) return;
    if (strikePicking) {
      setStrikeDraft((d) => strikeClick(d, { x: p.worldX, z: p.worldY }, battery));
      return;
    }
    if (measuring) {
      const at: [number, number] = [p.worldX, p.worldY];
      setRuler((r) => (r?.pending ? { ...r, end: at, pending: false } : { start: at, end: null, pending: true }));
      return;
    }
    if (!draft) {
      if (own.selected) own.deselect();
      else if (marking) own.place(p);
      else select(null);
      return;
    }
    setDraft(click(draft, { x: p.worldX, z: p.worldY }));
  }

  function onMapMove(p: Point) {
    if (strikePicking) {
      setStrikeDraft((d) => ({ ...d, cursor: { x: p.worldX, z: p.worldY } }));
      return;
    }
    if (measuring) {
      setRuler((r) => (r?.pending ? { ...r, end: [p.worldX, p.worldY] } : r));
      return;
    }
    if (draft) setDraft({ ...draft, cursor: { x: p.worldX, z: p.worldY } });
  }

  /** One step back: the selected marker, then the tool. */
  const leaveMarker = own.selected ? own.deselect : endMarking;

  // Right click = move there at once, as in every RTS. While he puts an order together it takes
  // back the last click, and with nothing left it does nothing: a click too many must not send a move.
  function onMapContext(p: Point) {
    if (strikePicking) {
      setStrikeDraft((d) => strikeUndo(d));
      return;
    }
    if (draft) {
      setDraft(undo(draft));
      return;
    }
    if (measuring) {
      setMeasuring(null);
      setRuler(null);
      return;
    }
    // It leaves the marker tool first, as it does the ruler.
    if (own.selected || marking) {
      leaveMarker();
      return;
    }
    if (canMove) void send({ gid: group.gid, kind: "move", x: p.worldX, z: p.worldY });
  }

  // ---- keyboard ------------------------------------------------------------

  // A hotkey while he drags or turns a marker would take the map away under it.
  const draggingRef = useRef(false);
  useEffect(() => {
    const up = () => (draggingRef.current = false);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  const keysRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keysRef.current = (e) => {
      if (!ready || e.ctrlKey || e.metaKey || e.altKey) return;
      // The icon library lies over everything.
      if (own.picking) {
        if (e.code === "Escape") own.setPicking(false);
        return;
      }
      if (draggingRef.current) return;
      if ((e.target as HTMLElement | null)?.closest?.("input:not([type=range]), textarea, select")) return;
      // e.code, so the keys work on a Russian layout too.
      const keys: Record<string, () => void> = {
        KeyM: () => command("move"),
        KeyD: () => command("defend"),
        KeyS: () => command("sd"),
        KeyW: () => command("withdraw"),
        KeyF: () => command("regroup"),
        KeyQ: () => command("sitrep"),
        KeyC: () => command("checkin"),
        KeyE: () => measure("line"),
        KeyR: () => measure("radial"),
        Space: draft ? giveOrder : artyOpen && strikeReady(strikeDraft) ? requestStrike : lastReport,
        Escape: () => {
          if (strikePicking) stopStrikePicking();
          else if (draft) setDraft(null);
          else if (own.selected || marking) leaveMarker();
          else if (artyOpen) setPanel(null);
          else if (measuring || ruler) {
            setMeasuring(null);
            setRuler(null);
          } else select(null);
        },
      };
      if (own.selected && !draft && !strikePicking) keys.Delete = keys.Backspace = own.remove;
      if (strikePicking) keys.Backspace = () => setStrikeDraft((d) => strikeUndo(d));
      if (draft) {
        keys.Backspace = () => setDraft(undo(draft));
        draftOptions(draft, !!group?.vehicle).forEach((o, i) => {
          keys[`Digit${i + 1}`] = () => setDraft(o.next);
        });
      }
      const run = keys[e.code];
      if (!run) return;
      if (e.code === "Space" && (e.target as HTMLElement | null)?.closest?.("button")) return;
      e.preventDefault();
      if (!e.repeat) run();
    };
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => keysRef.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  // ---- render --------------------------------------------------------------

  if (!ready) return <StatusScreen status={net.status} code={code} token={token} />;

  const placing: Placing | null =
    draft && group
      ? {
          draft,
          hint: hintFor(draft, groupName(group, locale), t),
          measure: measureFor(draft, group, t, locale),
          ready: !missing(draft),
          canUndo: draft.pts.length > 0,
        }
      : null;
  const terrain = mapKey ? findMap(mapKey) : null;

  // The mission fills its zones only after /opforpl and leaders report in one by
  // one, so the map is empty at first. Say so, or he thinks it is broken.
  const reopened = picture.closedAt !== null && net.linkOk === true && now - picture.closedAt > REOPENED_MS;
  const closed = picture.closed && !reopened;
  const waiting = !closed && (picture.groups.length === 0 || reopened);
  const firstAt = picture.groups.reduce((min, g) => Math.min(min, g.joinedAt), Infinity);
  const arriving = !picture.near && !waiting && !picture.closed && now - firstAt < ARRIVING_MS;
  // Areas that are there from the start take the game half a minute to report, also in such a mission.
  const lonely = picture.near && now - (picture.nearAt ?? 0) > LOOKING_MS;
  // They don't call in on the radio, so he has to hear of them some other way.
  const fresh = picture.near ? log.filter((e) => e.kind === "join" && e.data.start === 1 && now - e.at < NEW_TROOPS_MS).length : 0;

  return (
    <div
      className="fixed inset-0 bg-[#0f172a] text-white overflow-hidden"
      // A mouse click must not leave the focus on a button, or Space (jump to
      // the last report) would press that button again.
      onClickCapture={(e) => {
        if (e.detail > 0) (document.activeElement as HTMLElement | null)?.closest?.("button")?.blur();
      }}
      onPointerDownCapture={(e) => {
        draggingRef.current =
          e.button === 0 && !!(e.target as HTMLElement).closest?.(".leaflet-marker-draggable, .opfor-marker-tools");
      }}
      // Off the map the order shows only what he clicked, without the part under the cursor.
      onPointerOver={(e) => {
        if (!(e.target as HTMLElement).closest?.(".leaflet-container")) {
          if (draft?.cursor) setDraft({ ...draft, cursor: null });
          if (strikeDraft.cursor) setStrikeDraft((d) => ({ ...d, cursor: null }));
        }
      }}
    >
      {terrain ? (
        <OpforMap
          mapConfig={terrain}
          markers={[]}
          lines={[]}
          draft={null}
          ruler={ruler}
          rulerMode={measured}
          radial={radial && radial.of === ruler ? radial.mask : null}
          onHeightmapChange={setHeights}
          cursorMode={draft || measuring || strikePicking ? "aggressive" : marking && !own.selected ? "container" : "off"}
          showCursorHint
          onApi={setMapApi}
          mapFocus={focus}
          onMapClick={onMapClick}
          onMapMouseMove={onMapMove}
          onMapContextMenu={onMapContext}
          onMarkerClick={() => {}}
          onMarkerDrag={() => {}}
          onLineClick={() => {}}
          satLayer={sat}
          layer={{
            log: talk,
            inset: { left: shownPanel ? 376 : 72, right: 368, top: 12, bottom: 130 },
            picture,
            now,
            ago,
            selection,
            onSelect: select,
            draft,
            strikeDraft: artyOpen ? strikeDraft : null,
            interactive: !draft && !measuring && !strikePicking,
            own: {
              markers: own.markers,
              selected: own.selected,
              labelColor: own.labelColor,
              onClick: onMarker.click,
              onDrag: onMarker.drag,
              onDuplicate: own.duplicate,
              onDelete: own.remove,
              onRotate: own.setRotation,
            },
            marking,
            showPosts: prefs.posts,
          }}
        />
      ) : (
        mapUnknown && (
          <label className="absolute inset-0 flex items-center justify-center gap-3 text-[14px] text-white/80">
            {t("opfor.map")}
            <select
              value=""
              onChange={(e) => setMapKey(e.target.value)}
              className="h-[36px] px-3 rounded-[8px] bg-[#202427] border border-[#2e3439] text-white"
            >
              <option value="" disabled />
              {MAPS.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )
      )}

      <OpforToolbar
        panel={shownPanel}
        onPanel={openPanel}
        measuring={measuring}
        onMeasure={measure}
        prefs={prefs}
        onPrefs={setPrefs}
        linkOk={net.linkOk}
        code={code}
        groups={
          <OpforGroupList
            picture={picture}
            now={now}
            ago={ago}
            selection={selection}
            onPick={showGroup}
            onClose={() => setPanel(null)}
          />
        }
        artillery={
          battery ? (
            <OpforArtilleryPanel
              battery={battery}
              draft={strikeDraft}
              busy={artyBusy}
              closed={closed}
              sending={strikeSending}
              onDraft={setStrikeDraft}
              onPick={toggleStrikePick}
              onSend={requestStrike}
              onClose={() => openPanel(null)}
            />
          ) : null
        }
        artilleryCooldown={artyCooldown}
        unread={inbox.unread}
        messages={
          <OpforMessages
            inbox={inbox}
            game={net.game}
            linkOk={net.linkOk}
            closed={closed}
            send={sendOrder}
            onClose={() => setPanel(null)}
          />
        }
        markers={
          <OpforMarkerPanel
            own={own}
            onTab={(next) => {
              // The marker he was editing is of another kind, so the panel is now about a new one.
              if (own.pickTab(next)) setPanel("markers");
            }}
            onClose={() => openPanel(null)}
          />
        }
      />

      {mapApi && (
        <div
          role="group"
          aria-label={t("opfor.map.controls")}
          className={`absolute z-[1510] right-4 top-4 p-[2px] flex gap-[2px] rounded-[12px] ${PLATE} ${SHADOW}`}
        >
          <MapButton icon="plus" label={t("view.zoomIn")} onClick={() => mapApi.zoomBy?.(1)} />
          <MapButton icon="minus" label={t("view.zoomOut")} onClick={() => mapApi.zoomBy?.(-1)} />
          <MapButton icon="fit" label={t("view.fit")} onClick={mapApi.fitWholeMap} />
          {terrain?.sat && (
            <MapButton on={sat} label={t(sat ? "view.topo" : "view.sat")} onClick={() => setSat((v) => !v)}>
              SAT
            </MapButton>
          )}
        </div>
      )}

      <OpforLog
        log={talk}
        picture={picture}
        selected={group}
        sinceSeq={sinceSeq}
        onOpen={openLine}
        onShowAll={deselect}
      />

      {waiting && !mapUnknown && (
        <div className="absolute z-[1490] inset-0 flex items-center justify-center pointer-events-none">
          <div role="status" className={`w-[380px] px-6 py-5 flex flex-col items-center gap-3 text-center ${PANEL}`}>
            {picture.near && net.linkOk ? <Icon name="groups" size={32} className="text-[#f4db50]" /> : <Spinner size={32} />}
            <h1 className="text-[17px] leading-[22px] font-medium">
              {t(!net.linkOk ? "opfor.loading.waitTitle" : lonely ? "opfor.near.title" : "opfor.loading.title")}
            </h1>
            <p className="text-[13px] leading-[19px] text-white/75">
              {t(!net.linkOk ? "opfor.loading.waitBody" : lonely ? "opfor.near.body" : "opfor.loading.body")}
            </p>
          </div>
        </div>
      )}

      {/* The strip between the left edge and the log. */}
      <div className="absolute z-[1500] left-4 right-[368px] bottom-4 flex flex-col items-center gap-2 pointer-events-none">
        {net.linkOk === false && !waiting && (
          <Notice icon="hot" ink={HOT_INK} title={t("opfor.link.lostTitle")} text={t("opfor.link.lostBody")} />
        )}
        {inbox.fresh && (
          <button
            type="button"
            onClick={() => openPanel("messages")}
            className={`pointer-events-auto max-w-[480px] text-left rounded-[14px] ${FOCUS}`}
          >
            <Notice
              icon="messages"
              ink="#f4db50"
              title={t("opfor.msg.notice", { who: t("opfor.msg.gso") })}
              text={<span className="line-clamp-2 break-words">{inbox.fresh.data.text}</span>}
            />
          </button>
        )}
        {strikePicking && (
          <StrikePickNotice draft={strikeDraft} battery={battery} t={t} />
        )}
        {measuring === "radial" && (
          <Notice
            icon="sight"
            ink="#f4db50"
            title={t(
              !heights
                ? "opfor.sight.none"
                : !ruler
                  ? "opfor.sight.start"
                  : ruler.pending
                    ? "opfor.sight.radius"
                    : "opfor.sight.done",
            )}
            text={heights && ruler && !ruler.pending ? t("opfor.sight.doneNote") : undefined}
          />
        )}
        {error ? (
          <Notice icon="bad" ink="#f58a80" title={t(error)} />
        ) : closed ? (
          <Notice icon="hot" ink="#f4db50" title={t("opfor.closed")} />
        ) : picture.released ? (
          <Notice icon="hot" ink="#f4db50" title={t("opfor.released")} />
        ) : fresh > 0 ? (
          <Notice icon="groups" ink="#f4db50" title={t("opfor.near.fresh", { n: fresh })} />
        ) : (
          arriving && <Notice icon={null} ink="#f4db50" title={t("opfor.arriving", { n: picture.groups.length })} />
        )}
        <OpforCommandBar
          group={group}
          host={picture.byId.get(group?.joined ?? 0) ?? null}
          contact={contact}
          contactBy={contact ? (picture.byId.get(contact.gid) ?? null) : null}
          contactOthers={contact ? contact.others.flatMap((gid) => picture.byId.get(gid) ?? []) : []}
          now={now}
          since={since}
          placing={placing}
          canMove={canMove}
          closed={picture.closed}
          hotkeys={prefs.hotkeys}
          onCommand={command}
          onRoe={(roe) => group && void send({ gid: group.gid, kind: "roe", roe })}
          onDraft={setDraft}
          onUndo={() => draft && setDraft(undo(draft))}
          onSend={giveOrder}
          onCancel={() => setDraft(null)}
          onShowGroup={showGroup}
          onLost={(on) => group && mark(`g:${group.gid}`, on)}
          onDismiss={() => {
            if (contact) mark(contact.key, true);
            select(null);
          }}
          onDeselect={deselect}
          onLastReport={lastReport}
        />
      </div>
    </div>
  );
}

type T = (key: string, vars?: Record<string, string | number>) => string;

function StrikePickNotice({
  draft,
  battery,
  t,
}: {
  draft: StrikeDraft;
  battery: ReturnType<typeof buildPicture>["battery"];
  t: T;
}) {
  const lim = strikeLimits(battery);
  const step = strikeMissing(draft) ?? (draft.pattern === "circle" ? "center" : "start");
  const prev = strikePreview(draft, battery);
  const size = strikeLength(prev);
  const bearing = prev.pattern === "line" && prev.pts.length >= 2 ? strikeBearing(prev.pts[0], prev.pts[1]) : null;
  const min = draft.pattern === "circle" ? lim.circleMin : lim.lineMin;
  const max = draft.pattern === "circle" ? lim.circleMax : lim.lineMax;
  const sub =
    size !== null
      ? prev.pattern === "line"
        ? t("opfor.arty.pick.measureLine", { d: size, dir: String(bearing ?? 0).padStart(3, "0") })
        : t("opfor.arty.pick.measureCircle", { r: size })
      : undefined;
  return <Notice icon="arty" ink="#f4db50" title={t(`opfor.arty.pick.${step}`, { min, max })} text={sub} />;
}

function hintFor(d: Draft, who: string, t: T): string {
  const step = missing(d);
  switch (step) {
    case "point":
      return d.pts.length ? t("opfor.pick.route2") : t(`opfor.pick.${d.kind}`, { who });
    case "center":
      return t("opfor.pick.defend", { who });
    case "start":
      return t("opfor.pick.start", { who });
    case null:
      if (d.kind !== "move") return t(`opfor.pick.done.${nextStep(d)}`);
      return t(d.pts.length >= ROUTE_MAX ? "opfor.pick.routeFull" : "opfor.pick.route");
    default:
      return t(`opfor.pick.${step}`);
  }
}

/** Distance and time, radius, spacing or direction, whichever he is choosing. */
function measureFor(draft: Draft, group: OpforGroup, t: T, locale: "en" | "ru"): string | null {
  const d = preview(draft);
  if (d.kind === "defend" && draft.pts.length > 0) {
    const m = Math.round(d.shape === "line" ? (lineLength(d) ?? 0) : (d.r ?? 0));
    if (d.dir !== null) return t("opfor.pick.watch", { d: m, look: lookName(d.dir, locale) });
    if (d.shape === "line" && group.men && group.men > 1) {
      return t("opfor.pick.spacing", { d: m, n: Math.max(1, Math.round(m / (group.men - 1))) });
    }
    return t("opfor.pick.metres", { r: m });
  }
  const metres = routeLength(d, group.pos);
  if (metres === null) return null;
  // How long a drive takes depends on the roads.
  if (group.vehicle) return t(d.cycle ? "opfor.pick.roundDrive" : "opfor.pick.drive", { d: Math.round(metres / 10) * 10 });
  return t(d.cycle ? "opfor.pick.round" : "opfor.pick.distance", {
    d: Math.round(metres / 10) * 10,
    n: Math.max(1, Math.round(metres / (d.slow ? SLOW_M_PER_MIN : WALK_M_PER_MIN))),
  });
}

function MapButton({
  icon,
  label,
  on = false,
  onClick,
  children,
}: {
  icon?: IconName;
  label: string;
  on?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={icon ? undefined : on}
      onClick={onClick}
      className={`group relative h-9 min-w-[38px] px-1 rounded-[9px] flex items-center justify-center text-[12px] font-bold ${
        on ? `bg-[#f4db50] text-[#202427] ${HOVER_DARK}` : HOVER
      } ${FOCUS}`}
    >
      {icon ? <Icon name={icon} size={20} /> : children}
      <Tip side="bottom">{label}</Tip>
    </button>
  );
}

function Spinner({ size }: { size: number }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className="block shrink-0 rounded-full border-2 border-[#4a545c] border-t-[#f4db50] animate-spin"
    />
  );
}

/** Without an icon it shows that something is still going on. */
function Notice({ icon, ink, title, text }: { icon: IconName | null; ink: string; title: string; text?: ReactNode }) {
  return (
    <div
      role="status"
      className={`pointer-events-auto max-w-full min-h-11 pl-3 pr-4 py-[6px] rounded-[14px] flex items-center gap-[10px] text-[13px] leading-[18px] ${PLATE} ${SHADOW}`}
      style={{ borderColor: ink }}
    >
      <span style={{ color: ink }}>
        {icon ? <Icon name={icon} size={20} stroke={2} /> : <Spinner size={18} />}
      </span>
      <span className="flex flex-col">
        <span className="font-medium">{title}</span>
        {text && <span className="text-[12px] leading-[16px] text-white/75">{text}</span>}
      </span>
    </div>
  );
}

function StatusScreen({
  status,
  code,
  token,
}: {
  status: OpforStatus;
  code: string;
  token: string | null;
}) {
  const { t } = useT();
  const key = status === "ready" ? "connecting" : status;
  return (
    <main className="fixed inset-0 bg-[#14181a] text-white flex flex-col items-center justify-center gap-3 px-8 text-center">
      <h1 className="font-slab text-[22px] leading-[28px] font-medium">{t(`opfor.status.${key}.title`)}</h1>
      <p className="max-w-[420px] text-[14px] leading-[20px] text-white/65">{t(`opfor.status.${key}.body`)}</p>
      {status === "login" && (
        <button
          type="button"
          onClick={() => {
            const back = `${window.location.origin}/opfor/${code}${token ? `?k=${encodeURIComponent(token)}` : ""}`;
            window.location.href = `${HUB_URL}/api/auth/login?next=${encodeURIComponent(back)}`;
          }}
          className="mt-1 h-[36px] px-4 rounded-[8px] bg-[#f4db50] text-[#202427] text-[13px] font-medium hover:bg-[#f9e278] transition-colors"
        >
          {t("pl.status.login.button")}
        </button>
      )}
    </main>
  );
}
