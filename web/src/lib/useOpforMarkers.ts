"use client";

import { useCallback, useEffect, useState } from "react";
import { DEFAULT_COLOR, DEFAULT_ICON, type ColorEntry, type IconEntry } from "@/lib/markerLibrary";
import { MARKER_DEFAULT_TEXT } from "@/lib/markerDefaults";
import { DEFAULT_FACTION, DEFAULT_MILITARY_TYPE, type Faction, type MilitaryType } from "@/lib/militaryLibrary";
import {
  duplicateMarker,
  normalizeStored,
  placeMarker,
  resolvedText,
  tabForMarker,
  templateForTab,
  type MarkerTemplate,
  type PickerTab,
  type PlacedMarker,
} from "@/lib/placedMarkers";
import { findColor, findIcon } from "@/lib/planRender";

// The Opfor PL's own markers. They live in this browser, one list per session,
// and never go to the server or the game. The planning canvas has its own keys
// and is not touched.

const storageKey = (code: string) => `ts-opfor-markers-${code}`;
/** The planner's own setting: how he likes to read labels is the same everywhere. */
const LABEL_KEY = "ts-ops-planner-label-color-v1";

export type LabelColor = "black" | "white";
type Place = { worldX: number; worldY: number };

function load(code: string): PlacedMarker[] {
  try {
    return normalizeStored(JSON.parse(localStorage.getItem(storageKey(code)) ?? "[]"));
  } catch {
    // On the server, or blocked or damaged storage.
    return [];
  }
}

function loadLabelColor(): LabelColor {
  try {
    return localStorage.getItem(LABEL_KEY) === "white" ? "white" : "black";
  } catch {
    return "black";
  }
}

export type OpforMarkers = ReturnType<typeof useOpforMarkers>;

/** Nothing is drawn before the seat is taken, so reading storage at once is safe. */
export function useOpforMarkers(code: string) {
  const [markers, setMarkers] = useState(() => load(code));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<PickerTab>(DEFAULT_ICON.atlas);
  const [tpl, setTpl] = useState<MarkerTemplate>({
    icon: DEFAULT_ICON,
    color: DEFAULT_COLOR,
    text: "",
    rotation: 0,
    faction: DEFAULT_FACTION,
    type: DEFAULT_MILITARY_TYPE,
  });
  /** The icon library is open. */
  const [picking, setPicking] = useState(false);
  const [labelColor, setLabel] = useState(loadLabelColor);

  useEffect(() => {
    try {
      const key = storageKey(code);
      if (markers.length || localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(markers));
    } catch {
      // Not saved, still on the map.
    }
  }, [code, markers]);
  // The same session in a second tab: whoever saves last must not wipe the other's markers.
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === storageKey(code)) setMarkers(load(code));
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, [code]);

  const selected = markers.find((m) => m.id === selectedId) ?? null;
  const deselect = useCallback(() => {
    setSelectedId(null);
    setPicking(false);
  }, []);

  const patch = (p: Partial<PlacedMarker>) =>
    setMarkers((ms) => ms.map((m) => (m.id === selectedId ? ({ ...m, ...p } as PlacedMarker) : m)));
  const custom = selected?.kind === "custom" ? selected : null;
  const military = selected?.kind === "military" ? selected : null;

  return {
    markers,
    selected,
    deselect,
    tab,
    picking,
    setPicking,
    labelColor,
    setLabelColor: (c: LabelColor) => {
      setLabel(c);
      try {
        localStorage.setItem(LABEL_KEY, c);
      } catch {
        // Not saved, still applied.
      }
    },

    // What the panel shows and changes: the selected marker, else the next one.
    look: {
      icon: custom ? findIcon(custom.iconCategory, custom.iconQuad) : tpl.icon,
      color: custom ? findColor(custom.colorName) : tpl.color,
      text: selected ? selected.text : tpl.text,
      rotation: selected ? selected.rotation : tpl.rotation,
      faction: military ? military.faction : tpl.faction,
      type: military ? military.type : tpl.type,
    } satisfies MarkerTemplate,
    setIcon: (icon: IconEntry) => {
      const text = MARKER_DEFAULT_TEXT[icon.quad] ?? "";
      if (custom) patch({ iconCategory: icon.category, iconQuad: icon.quad, text });
      else setTpl({ ...tpl, icon, text });
    },
    setColor: (color: ColorEntry) => {
      if (custom) patch({ colorName: color.name });
      else setTpl({ ...tpl, color });
    },
    setFaction: (faction: Faction) => {
      if (military) patch({ faction });
      else setTpl({ ...tpl, faction });
    },
    setType: (type: MilitaryType) => {
      if (military) patch({ type, text: "" });
      else setTpl({ ...tpl, type, text: "" });
    },
    setText: (text: string) => {
      if (selected) patch({ text });
      else setTpl({ ...tpl, text });
    },
    /** Fills in #, $ and % once he has finished typing. */
    finishText: () => {
      const text = selected && resolvedText(selected, markers);
      if (selected && text !== selected.text) patch({ text: text! });
    },
    setRotation: (deg: number) => {
      const rotation = ((Math.round(deg) % 360) + 360) % 360;
      if (selected) patch({ rotation });
      else setTpl({ ...tpl, rotation });
    },
    /** True when it dropped the selected marker, which is of another kind. */
    pickTab: (next: PickerTab): boolean => {
      if (next === tab) return false;
      const drops = !!selected && next !== tabForMarker(selected, next);
      if (drops) deselect();
      setTab(next);
      setTpl({ ...tpl, ...templateForTab(next, tpl.icon) });
      return drops;
    },

    place: (at: Place) => setMarkers((ms) => [...ms, placeMarker(tab, tpl, at, ms)]),
    select: (id: string) => {
      const m = markers.find((it) => it.id === id);
      if (!m || id === selectedId) return deselect();
      setSelectedId(id);
      setTab(tabForMarker(m, tab));
    },
    move: (id: string, at: Place) =>
      setMarkers((ms) => ms.map((m) => (m.id === id ? { ...m, worldX: at.worldX, worldY: at.worldY } : m))),
    duplicate: () => {
      if (!selected) return;
      const copy = duplicateMarker(selected);
      setMarkers((ms) => [...ms, copy]);
      setSelectedId(copy.id);
    },
    remove: () => {
      setMarkers((ms) => ms.filter((m) => m.id !== selectedId));
      deselect();
    },
  };
}
