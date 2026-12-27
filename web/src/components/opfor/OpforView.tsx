"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useT } from "@/components/LanguageProvider";
import type { MapApi, RulerRender } from "@/components/MapClient";
import { HOT_INK, Icon, type IconName } from "@/components/opfor/icons";
import { OpforCommandBar, type Placing } from "@/components/opfor/OpforCommandBar";
import { OpforGroupList } from "@/components/opfor/OpforGroupList";
import { OpforLog } from "@/components/opfor/OpforLog";
import type { Draft, Selection } from "@/components/opfor/OpforMap";
import { OpforToolbar, type OpforPanel } from "@/components/opfor/OpforToolbar";
import { FOCUS, HOVER, HOVER_DARK, PLATE, SHADOW, Tip } from "@/components/opfor/ui";
import { HUB_URL } from "@/lib/hubLink";
import { MAPS, findMap } from "@/lib/maps";
import { buildPicture } from "@/lib/opforState";
import { groupName } from "@/lib/opforText";
import { DEFEND_RADIUS, type OpforEntry, type OrderKind, type TaskKind } from "@/lib/opforTypes";
import { resolveReplayMapKey, type ReplayData } from "@/lib/replay";
import { useOpfor, type OpforStatus, type OrderInput } from "@/lib/useOpfor";
import { useOpforPrefs } from "@/lib/useOpforPrefs";

// Opfor PL: a human commands the enemy AI through late, incomplete reports.
// Everything on screen comes from the session log (lib/opforState.ts).

const OpforMap = dynamic(() => import("@/components/opfor/OpforMap"), { ssr: false });

/** Metres per minute of a group on foot, measured on the server (250 m in 80-100 s). */
const WALK_M_PER_MIN = 160;

type Point = { worldX: number; worldY: number };

/** Where a log line happened, for "click to show". */
function placeOf(e: OpforEntry): { x: number; z: number } | null {
  const { x, z, px, pz } = e.data;
  if (x !== undefined && z !== undefined) return { x, z };
  if (px !== undefined && pz !== undefined) return { x: px, z: pz };
  return null;
}

export default function OpforView({ code, token }: { code: string; token: string | null }) {
  const { t, locale } = useT();
  const net = useOpfor(code, token);
  const { log, marks, now, order: sendOrder, mark } = net;
  const ready = net.status === "ready";

  const picture = useMemo(() => buildPicture(log, marks), [log, marks]);
  const [picked, setPicked] = useState<Selection>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ruler, setRuler] = useState<RulerRender | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [error, setError] = useState<"opfor.err.rate" | "opfor.err.send" | null>(null);
  const [sat, setSat] = useState(false);
  const [panel, setPanel] = useState<OpforPanel>(null);
  const [prefs, setPrefs] = useOpforPrefs();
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

  const lastSeq = log[log.length - 1]?.seq ?? 0;
  const select = useCallback(
    (s: Selection) => {
      setPicked(s);
      setSinceSeq(lastSeq);
      setDraft(null);
      setError(null);
    },
    [lastSeq],
  );

  /** Where the newest report came from. */
  const lastReport = useCallback(() => {
    const last = log.findLast((it) => it.dir === "net" && placeOf(it));
    if (!last) return;
    show(placeOf(last));
    select({ type: "group", gid: last.gid });
  }, [log, show, select]);

  const openLine = useCallback(
    (e: OpforEntry) => {
      if (picture.byId.has(e.gid)) select({ type: "group", gid: e.gid });
      show(placeOf(e));
    },
    [picture, select, show],
  );
  const deselect = useCallback(() => select(null), [select]);

  // ---- orders --------------------------------------------------------------

  const send = useCallback(
    async (o: OrderInput) => {
      setError(null);
      const result = await sendOrder(o);
      if (result !== "ok") setError(result === "rate" ? "opfor.err.rate" : "opfor.err.send");
    },
    [sendOrder],
  );
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(id);
  }, [error]);

  const canMove = !!group && !group.garrison && !group.vehicle && !group.gone && !picture.closed;

  const command = useCallback(
    (kind: OrderKind) => {
      if (!group || group.gone || picture.closed) return;
      if (kind === "sitrep" || kind === "checkin") {
        void send({ gid: group.gid, kind });
        return;
      }
      if (!canMove || kind === "roe") return;
      if (kind === "resume") {
        void send({ gid: group.gid, kind });
        return;
      }
      setMeasuring(false);
      setDraft((d) =>
        d?.kind === kind
          ? null
          : { kind: kind as TaskKind, gid: group.gid, center: null, cursor: null, r: DEFEND_RADIUS.default },
      );
    },
    [group, canMove, picture.closed, send],
  );

  const toggleRuler = useCallback(() => {
    setDraft(null);
    setRuler(null);
    setMeasuring((m) => !m);
  }, []);

  function onMapClick(p: Point) {
    if (measuring) {
      const at: [number, number] = [p.worldX, p.worldY];
      setRuler((r) => (r?.pending ? { ...r, end: at, pending: false } : { start: at, end: null, pending: true }));
      return;
    }
    if (!draft) {
      select(null);
      return;
    }
    const at = { x: p.worldX, z: p.worldY };
    if (draft.kind === "defend" && !draft.center) {
      setDraft({ ...draft, center: at, cursor: at });
      return;
    }
    const target = draft.center ?? at;
    setDraft(null);
    void send({
      gid: draft.gid,
      kind: draft.kind,
      ...target,
      ...(draft.kind === "defend" ? { r: draft.r } : {}),
    });
  }

  function onMapMove(p: Point) {
    if (measuring) {
      setRuler((r) => (r?.pending ? { ...r, end: [p.worldX, p.worldY] } : r));
      return;
    }
    if (!draft) return;
    const cursor = { x: p.worldX, z: p.worldY };
    const c = draft.center;
    const r = c
      ? Math.round(
          Math.min(
            DEFEND_RADIUS.max,
            Math.max(DEFEND_RADIUS.min, Math.hypot(cursor.x - c.x, cursor.z - c.z)),
          ) / 5,
        ) * 5
      : draft.r;
    setDraft({ ...draft, cursor, r });
  }

  // Right click = move there, as in every RTS. While placing, it cancels.
  function onMapContext(p: Point) {
    if (draft || measuring) {
      setDraft(null);
      setMeasuring(false);
      setRuler(null);
      return;
    }
    if (canMove) void send({ gid: group.gid, kind: "move", x: p.worldX, z: p.worldY });
  }

  // ---- keyboard ------------------------------------------------------------

  const keysRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keysRef.current = (e) => {
      if (!ready || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select")) return;
      // e.code, so the keys work on a Russian layout too.
      const keys: Record<string, () => void> = {
        KeyM: () => command("move"),
        KeyD: () => command("defend"),
        KeyS: () => command("sd"),
        KeyW: () => command("withdraw"),
        KeyR: () => command("resume"),
        KeyQ: () => command("sitrep"),
        KeyC: () => command("checkin"),
        KeyE: toggleRuler,
        Space: lastReport,
        Escape: () => {
          if (draft) setDraft(null);
          else if (measuring) {
            setMeasuring(false);
            setRuler(null);
          } else select(null);
        },
      };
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

  const draftGroup = draft ? picture.byId.get(draft.gid) : null;
  const to = draft ? (draft.center ?? draft.cursor) : null;
  const metres = draftGroup?.pos && to ? Math.hypot(to.x - draftGroup.pos.x, to.z - draftGroup.pos.z) : null;
  const placing: Placing | null =
    draft && draftGroup
      ? {
          kind: draft.kind,
          hint: draft.center
            ? t("opfor.pick.radius")
            : t(`opfor.pick.${draft.kind}`, { who: groupName(draftGroup, locale) }),
          measure: draft.center
            ? t("opfor.pick.metres", { r: draft.r })
            : metres !== null
              ? t("opfor.pick.distance", {
                  d: Math.round(metres / 10) * 10,
                  n: Math.max(1, Math.round(metres / WALK_M_PER_MIN)),
                })
              : null,
        }
      : null;
  const terrain = mapKey ? findMap(mapKey) : null;

  return (
    <div
      className="fixed inset-0 bg-[#0f172a] text-white overflow-hidden"
      // A mouse click must not leave the focus on a button, or Space (jump to
      // the last report) would press that button again.
      onClickCapture={(e) => {
        if (e.detail > 0) (document.activeElement as HTMLElement | null)?.closest?.("button")?.blur();
      }}
    >
      {terrain ? (
        <OpforMap
          mapConfig={terrain}
          markers={[]}
          lines={[]}
          draft={null}
          ruler={ruler}
          cursorMode={draft || measuring ? "aggressive" : "off"}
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
            log,
            inset: { left: panel ? 376 : 72, right: 368, top: 12, bottom: 130 },
            picture,
            now,
            ago,
            selection,
            onSelect: select,
            draft,
            interactive: !draft && !measuring,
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
        panel={panel}
        onPanel={setPanel}
        measuring={measuring}
        onRuler={toggleRuler}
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
            onPick={(g) => {
              select({ type: "group", gid: g.gid });
              show(g.pos);
            }}
            onClose={() => setPanel(null)}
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
        log={log}
        picture={picture}
        selected={group}
        sinceSeq={sinceSeq}
        onOpen={openLine}
        onShowAll={deselect}
      />

      {/* The strip between the left edge and the log. */}
      <div className="absolute z-[1500] left-4 right-[368px] bottom-4 flex flex-col items-center gap-2 pointer-events-none">
        {net.linkOk === false && (
          <Notice icon="hot" ink={HOT_INK} title={t("opfor.link.lostTitle")} text={t("opfor.link.lostBody")} />
        )}
        {error ? (
          <Notice icon="bad" ink="#f58a80" title={t(error)} />
        ) : picture.closed ? (
          <Notice icon="hot" ink="#f4db50" title={t("opfor.closed")} />
        ) : (
          picture.released && <Notice icon="hot" ink="#f4db50" title={t("opfor.released")} />
        )}
        <OpforCommandBar
          group={group}
          contact={contact}
          contactBy={contact ? (picture.byId.get(contact.gid) ?? null) : null}
          now={now}
          since={since}
          placing={placing}
          canMove={canMove}
          closed={picture.closed}
          hotkeys={prefs.hotkeys}
          onCommand={command}
          onRoe={(roe) => group && void send({ gid: group.gid, kind: "roe", roe })}
          onCancel={() => setDraft(null)}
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

function Notice({ icon, ink, title, text }: { icon: IconName; ink: string; title: string; text?: string }) {
  return (
    <div
      role="status"
      className={`pointer-events-auto max-w-full min-h-11 pl-3 pr-4 py-[6px] rounded-[14px] flex items-center gap-[10px] text-[13px] leading-[18px] ${PLATE} ${SHADOW}`}
      style={{ borderColor: ink }}
    >
      <span style={{ color: ink }}>
        <Icon name={icon} size={20} stroke={2} />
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
