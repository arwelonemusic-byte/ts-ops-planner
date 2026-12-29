// Markers placed by hand: their shape, how they are stored, and what placing,
// duplicating and labelling one does. Shared by the planner page and the
// Opfor PL's own markers, so both behave the same.

import { ICONS, DEFAULT_COLOR, DEFAULT_ICON, type ColorEntry, type IconEntry } from "@/lib/markerLibrary";
import { MARKER_DEFAULT_TEXT } from "@/lib/markerDefaults";
import { resolveMarkerText, typeKeyForMarker, type MarkerSnapshot } from "@/lib/markerText";
import { DEFAULT_FACTION, DEFAULT_MILITARY_TYPE, type Faction, type MilitaryType } from "@/lib/militaryLibrary";
import { findIcon } from "@/lib/planRender";

export type PickerTab = "military" | "vanilla" | "ts" | "favorites";

type BasePlaced = {
  id: string;
  worldX: number;
  worldY: number;
  text: string;
  rotation: number;
};

type CustomPlaced = BasePlaced & {
  kind: "custom";
  iconCategory: string;
  iconQuad: string;
  colorName: string;
};

type MilitaryPlaced = BasePlaced & {
  kind: "military";
  faction: Faction;
  type: MilitaryType;
};

export type PlacedMarker = CustomPlaced | MilitaryPlaced;

// Most-used markers surfaced inline in the "Favorites" tab. Order defines the
// 3x4 grid reading left-to-right, top-to-bottom.
export const FAVORITES: IconEntry[] = [
  findIcon("general", "dot"),
  findIcon("ts", "ts-desc"),
  findIcon("ts", "ts-bof"),
  findIcon("ts", "ts-abf"),
  findIcon("ts", "ts-aoa-right"),
  findIcon("ts", "ts-aoa-left"),
  findIcon("ts", "ts-aoa-straight"),
  findIcon("ts", "ts-trp"),
  findIcon("ts", "ts-fup"),
  findIcon("ts", "ts-mep"),
  findIcon("ts", "ts-wp"),
  findIcon("ts", "ts-cp"),
];

export function isFavorite(i: IconEntry): boolean {
  return FAVORITES.some((f) => f.category === i.category && f.quad === i.quad);
}

// Legacy color names that existed in earlier palettes but are no longer in
// COLORS.  Map them to their closest modern swatch so localStorage from
// before this migration still hydrates without losing markers.
const LEGACY_COLOR_MIGRATIONS: Record<string, string> = {
  // Old Figma palette → current engine-aligned names
  MAGENTA: "PING",
  TEAL: "NAVY_BLUE",
  YELLOW: "ORANGE",
  // Old engine-enum-based names
  REFORGER_ORANGE: "ORANGE",
  OPFOR: "RED",
  BLUFOR: "BLUE",
  INDEPENDENT: "GREEN",
  CIVILIAN: "PURPLE",
  DARK_BLUE: "NAVY_BLUE",
  DARK_PINK: "DARK_BROWN",
};

function migrateColorName(raw: string): string {
  return LEGACY_COLOR_MIGRATIONS[raw] ?? raw;
}

// Increments the last numeric run in a marker label. Preserves leading zeros
// by padding to the original width when the incremented value still fits.
// Used when duplicating markers so TRP 100 -> TRP 101, TRP-09 -> TRP-10, etc.
// No numeric run -> returns the text unchanged.
function incrementTrailingNumber(text: string): string {
  const match = text.match(/^(.*?)(\d+)(\D*)$/);
  if (!match) return text;
  const [, prefix, numStr, suffix] = match;
  const next = (parseInt(numStr, 10) + 1).toString().padStart(numStr.length, "0");
  return prefix + next + suffix;
}

function snapshotFromMarker(m: PlacedMarker): MarkerSnapshot {
  if (m.kind === "custom") {
    return { id: m.id, text: m.text, kind: "custom", iconQuad: m.iconQuad };
  }
  return { id: m.id, text: m.text, kind: "military", type: m.type };
}

// Backwards-compat for v1 storage entries that lack `kind`.
export function normalizeStored(raw: unknown): PlacedMarker[] {
  if (!Array.isArray(raw)) return [];
  const out: PlacedMarker[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const m = r as Record<string, unknown>;
    const base = {
      id: String(m.id ?? crypto.randomUUID()),
      worldX: Number(m.worldX ?? 0),
      worldY: Number(m.worldY ?? 0),
      text: String(m.text ?? ""),
      rotation: Number(m.rotation ?? 0),
    };
    if (m.kind === "military") {
      out.push({
        ...base,
        kind: "military",
        faction: (m.faction as Faction) ?? DEFAULT_FACTION,
        type: (m.type as MilitaryType) ?? DEFAULT_MILITARY_TYPE,
      });
    } else {
      out.push({
        ...base,
        kind: "custom",
        iconCategory: String(m.iconCategory ?? DEFAULT_ICON.category),
        iconQuad: String(m.iconQuad ?? DEFAULT_ICON.quad),
        colorName: migrateColorName(String(m.colorName ?? DEFAULT_COLOR.name)),
      });
    }
  }
  return out;
}

/** What the next marker will look like. */
export type MarkerTemplate = {
  icon: IconEntry;
  color: ColorEntry;
  text: string;
  rotation: number;
  faction: Faction;
  type: MilitaryType;
};

/** A new marker at that place. `others` = everything the numbers and names in its text count on from. */
export function placeMarker(
  tab: PickerTab,
  tpl: MarkerTemplate,
  at: { worldX: number; worldY: number },
  others: PlacedMarker[],
): PlacedMarker {
  const base = { id: crypto.randomUUID(), worldX: at.worldX, worldY: at.worldY, text: tpl.text };
  const m: PlacedMarker =
    tab === "military"
      ? { ...base, rotation: 0, kind: "military", faction: tpl.faction, type: tpl.type }
      : {
          ...base,
          rotation: tpl.rotation,
          kind: "custom",
          iconCategory: tpl.icon.category,
          iconQuad: tpl.icon.quad,
          colorName: tpl.color.name,
        };
  return { ...m, text: resolvedText(m, others) };
}

/** The marker's text with `#`, `$` and `%` filled in. */
export function resolvedText(m: PlacedMarker, others: PlacedMarker[]): string {
  return resolveMarkerText(
    m.text,
    typeKeyForMarker(snapshotFromMarker(m)),
    m.kind === "custom" ? m.iconQuad : undefined,
    others.map(snapshotFromMarker),
    m.id,
  );
}

/** A copy 50 m to the north-east, so that both can be seen. */
export function duplicateMarker(m: PlacedMarker): PlacedMarker {
  const offset = 50;
  return {
    ...m,
    id: crypto.randomUUID(),
    worldX: m.worldX + offset,
    worldY: m.worldY + offset,
    text: incrementTrailingNumber(m.text),
  };
}

/** The tab a selected marker is edited in. Favorites stays open for a favorite. */
export function tabForMarker(m: PlacedMarker, tab: PickerTab): PickerTab {
  if (m.kind === "military") return "military";
  const ic = findIcon(m.iconCategory, m.iconQuad);
  return tab === "favorites" && isFavorite(ic) ? "favorites" : ic.atlas;
}

/** Icon and text of the next marker after a change of tab. */
export function templateForTab(tab: PickerTab, icon: IconEntry): { icon: IconEntry; text: string } {
  // Military has no per-icon defaults.
  if (tab === "military") return { icon, text: "" };
  let next = icon;
  if (tab === "favorites") {
    if (!isFavorite(icon)) next = FAVORITES[0];
  } else if (icon.atlas !== tab) {
    next = ICONS.find((i) => i.atlas === tab) ?? icon;
  }
  return { icon: next, text: MARKER_DEFAULT_TEXT[next.quad] ?? "" };
}
