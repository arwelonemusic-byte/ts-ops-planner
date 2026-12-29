"use client";

import { useMemo, useState } from "react";
import { useT } from "@/components/LanguageProvider";
import { MarkerIcon } from "@/components/MarkerIcon";
import {
  ATLASES,
  COLORS,
  ICONS,
  type AtlasKey,
  type ColorEntry,
  type IconEntry,
} from "@/lib/markerLibrary";
import {
  FACTIONS,
  MILITARY_TYPES,
  militaryIconUrl,
  type Faction,
  type MilitaryType,
} from "@/lib/militaryLibrary";
import { FAVORITES, type PickerTab } from "@/lib/placedMarkers";

// The marker panel's fields, used by the planner page and the Opfor PL view.

/** `labelKey` is the i18n key; brand names ("TS Markers") use a literal. */
const TABS: { key: PickerTab; labelKey: string; icon?: "star" }[] = [
  { key: "military", labelKey: "tabs.military" },
  { key: "vanilla", labelKey: "tabs.vanilla" },
  { key: "ts", labelKey: "tabs.tsMarkers" },
  { key: "favorites", labelKey: "tabs.favorites", icon: "star" },
];

export function MarkerTabs({ tab, onTab }: { tab: PickerTab; onTab: (tab: PickerTab) => void }) {
  const { t } = useT();
  return (
    <div className="bg-[#14181a] rounded-[8px] h-[40px] flex items-center w-full">
      {TABS.map((tab_) => {
        const active = tab === tab_.key;
        const label = t(tab_.labelKey);
        return (
          <button
            key={tab_.key}
            type="button"
            onClick={() => onTab(tab_.key)}
            title={label}
            aria-label={label}
            className={`flex-1 h-full rounded-[6px] py-[10px] flex items-center justify-center text-[12px] leading-[20px] font-medium transition-colors ${
              active
                ? "bg-[#f4db50] text-[#202427]"
                : "text-white hover:text-white/80"
            }`}
          >
            {tab_.icon === "star" ? (
              <StarIcon
                size={16}
                color={active ? "#202427" : "#ffffff"}
              />
            ) : (
              label
            )}
          </button>
        );
      })}
    </div>
  );
}

/** What the selected marker, or else the next one, looks like. */
export function MarkerFields({
  tab,
  icon,
  color,
  text,
  rotation,
  faction,
  milType,
  onIcon,
  onColor,
  onText,
  onTextBlur,
  onRotation,
  onFaction,
  onType,
  onOpenPicker,
}: {
  tab: PickerTab;
  icon: IconEntry;
  color: ColorEntry;
  text: string;
  rotation: number;
  faction: Faction;
  milType: MilitaryType;
  onIcon: (i: IconEntry) => void;
  onColor: (c: ColorEntry) => void;
  onText: (text: string) => void;
  onTextBlur: () => void;
  onRotation: (deg: number) => void;
  onFaction: (f: Faction) => void;
  onType: (type: MilitaryType) => void;
  onOpenPicker: () => void;
}) {
  const { t } = useT();
  return (
    <>
      {/* Military */}
      {tab === "military" && (
        <>
          <FieldLabel label={t("field.faction")}>
            <FakeSelectButton
              label={
                FACTIONS.find((f) => f.key === faction)?.label ?? faction
              }
              previewUrl={militaryIconUrl(faction, milType)}
            >
              <select
                aria-label={t("field.faction")}
                value={faction}
                onChange={(e) => onFaction(e.target.value as Faction)}
                className="absolute inset-0 opacity-0 cursor-pointer"
              >
                {FACTIONS.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </FakeSelectButton>
          </FieldLabel>
          <FieldLabel label={t("field.type")}>
            <FakeSelectButton
              label={
                MILITARY_TYPES.find((mt) => mt.key === milType)?.label ??
                milType
              }
              previewUrl={militaryIconUrl(faction, milType)}
            >
              <select
                aria-label={t("field.type")}
                value={milType}
                onChange={(e) => onType(e.target.value as MilitaryType)}
                className="absolute inset-0 opacity-0 cursor-pointer"
              >
                {MILITARY_TYPES.map((mt) => (
                  <option key={mt.key} value={mt.key}>
                    {mt.label}
                  </option>
                ))}
              </select>
            </FakeSelectButton>
          </FieldLabel>
          <FieldLabel label={t("field.text")}>
            <DarkInput
              value={text}
              onChange={onText}
              onBlur={onTextBlur}
              placeholder={t("placeholder.empty")}
            />
            <p className="mt-1 text-[11px] leading-[16px] text-white/40">
              {t("markerText.hint")}
            </p>
          </FieldLabel>
        </>
      )}

      {/* Custom / TS / Favorites */}
      {tab !== "military" && (
        <>
          <FieldLabel label={t("field.marker")}>
            {tab === "favorites" ? (
              <FavoritesGrid current={icon} onPick={onIcon} />
            ) : (
              <button
                type="button"
                onClick={() => onOpenPicker()}
                className="bg-[#14181a] border border-[#2e3439] hover:border-[#3d4550] rounded-[4px] h-[44px] flex items-center gap-2 p-3 w-full transition-colors"
              >
                <AtlasPreview icon={icon} size={32} />
                <span className="flex-1 text-left text-[14px] leading-[20px] text-[#fafafa] truncate">
                  {icon.label}
                </span>
                <ChevronDown />
              </button>
            )}
          </FieldLabel>
          <FieldLabel label={t("field.color")}>
            <ColorGrid current={color} onChange={onColor} />
          </FieldLabel>
          <FieldLabel label={t("field.text")}>
            <DarkInput
              value={text}
              onChange={onText}
              onBlur={onTextBlur}
              placeholder={t("placeholder.empty")}
            />
            <p className="mt-1 text-[11px] leading-[16px] text-white/40">
              {t("markerText.hint")}
            </p>
          </FieldLabel>
          <FieldLabel label={t("field.rotation")}>
            <div className="flex items-center gap-4 w-full">
              <input
                type="range"
                min={0}
                max={359}
                step={1}
                value={rotation}
                onChange={(e) => onRotation(Number(e.target.value))}
                style={sliderProgressStyle(rotation, 0, 359)}
                className="ts-slider flex-1"
              />
              <input
                type="number"
                min={0}
                max={359}
                value={rotation}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) onRotation(n);
                }}
                className="w-16 bg-[#14181a] border border-[#2e3439] rounded-[4px] h-[44px] px-3 text-[14px] text-[#fafafa] focus:outline-none focus:border-[#f4db50]"
              />
            </div>
          </FieldLabel>
        </>
      )}
    </>
  );
}

/** Inline 5-point star for the Favorites tab. */
function StarIcon({ size = 16, color }: { size?: number; color: string }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={color}
    >
      <path d="M12 2.5l2.9 6.88 7.1.72-5.3 5.16L18 22l-6-3.5L6 22l1.3-6.74L2 10.1l7.1-.72L12 2.5z" />
    </svg>
  );
}

/** 3x4 inline grid of favorite markers shown in the Favorites tab. */
function FavoritesGrid({
  current,
  onPick,
}: {
  current: IconEntry;
  onPick: (i: IconEntry) => void;
}) {
  return (
    <div className="grid grid-cols-4 gap-2 w-full">
      {FAVORITES.map((i) => {
        const selected =
          i.atlas === current.atlas &&
          i.category === current.category &&
          i.quad === current.quad;
        return (
          <button
            key={`${i.atlas}/${i.category}/${i.quad}`}
            type="button"
            onClick={() => onPick(i)}
            title={i.label}
            aria-pressed={selected}
            className={`min-h-[76px] rounded-[4px] flex flex-col items-center justify-center gap-1 px-1 py-2 border transition-colors ${
              selected
                ? "bg-[rgba(244,219,80,0.16)] border-[#f4db50]"
                : "bg-[#14181a] border-[#2e3439] hover:border-[#3d4550]"
            }`}
          >
            <AtlasPreview icon={i} size={36} />
            <span className="text-[10px] leading-[12px] font-medium text-white/70 text-center break-words">
              {i.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Inline chevron-down at Figma's proportions (9.33×5.33). */
export function ChevronDown({ size = 12 }: { size?: number }) {
  const h = (size * 5.33) / 9.33;
  return (
    <svg
      aria-hidden
      width={size}
      height={h}
      viewBox="0 0 9.33 5.33"
      fill="none"
      className="shrink-0 opacity-60"
    >
      <path
        d="M0.665 0.665L4.665 4.665L8.665 0.665"
        stroke="#fafafa"
        strokeWidth="1.33"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Renders an atlas sprite as-is (no mask, no tinting). The vanilla/TS atlases
 *  are already white-on-transparent, so this yields a true white icon on any
 *  dark bg without anti-aliasing artifacts from CSS masking thin strokes. */
function AtlasPreview({ icon, size }: { icon: IconEntry; size: number }) {
  const atlas = ATLASES[icon.atlas];
  const scale = size / icon.w;
  return (
    <div
      aria-hidden
      className="shrink-0"
      style={{
        width: size,
        height: size,
        backgroundImage: `url(${atlas.url})`,
        backgroundRepeat: "no-repeat",
        backgroundPosition: `-${icon.x * scale}px -${icon.y * scale}px`,
        backgroundSize: `${atlas.width * scale}px ${atlas.height * scale}px`,
      }}
    />
  );
}

// Inline style for an <input type="range"> that drives the .ts-slider track's
// completed-fill gradient. Maps the input's current value into a 0-100% CSS
// variable the track CSS reads. Honors min/max so sliders that don't start
// at 0 (e.g. plan opacity, min=20) compute fill correctly.
export function sliderProgressStyle(
  value: number,
  min: number,
  max: number,
): React.CSSProperties {
  const range = max - min;
  const pct = range > 0 ? ((value - min) / range) * 100 : 0;
  return { ["--ts-slider-pct" as string]: `${Math.max(0, Math.min(100, pct))}%` };
}

export function FieldLabel({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 w-full">
      <label className="text-[12px] leading-normal text-white">{label}</label>
      {children}
    </div>
  );
}

export function DarkInput({
  value,
  onChange,
  onBlur,
  placeholder,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <div
      className={`border rounded-[4px] h-[44px] flex items-center gap-2 p-3 w-full ${
        disabled
          ? "bg-[#14181a]/70 border-[#2e3439]/70 cursor-not-allowed"
          : "bg-[#14181a] border-[#2e3439]"
      }`}
    >
      <input
        type="text"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        maxLength={32}
        className={`flex-1 min-w-0 bg-transparent text-[14px] leading-[20px] placeholder:text-[#fafafa]/30 focus:outline-none ${
          disabled ? "text-white/40 cursor-not-allowed" : "text-[#fafafa]"
        }`}
      />
      {value && !disabled && (
        <button
          type="button"
          // onMouseDown instead of onClick: the input's onBlur runs before
          // click, firing substitution on the pre-cleared value. onMouseDown
          // fires first and preventing default keeps focus on the input, so
          // the field clears cleanly without re-substituting.
          onMouseDown={(e) => {
            e.preventDefault();
            onChange("");
          }}
          aria-label="Clear"
          className="shrink-0 w-5 h-5 flex items-center justify-center rounded-full text-white/40 hover:text-white/80 hover:bg-white/10 transition-colors"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path
              d="M1 1L9 9M9 1L1 9"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </button>
      )}
    </div>
  );
}

/** Visual Figma-styled select: shows a preview image + label + chevron.
 *  Wraps a native <select> (passed as children) that captures pointer events. */
function FakeSelectButton({
  label,
  previewUrl,
  children,
}: {
  label: string;
  previewUrl?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="relative bg-[#14181a] border border-[#2e3439] rounded-[4px] h-[44px] flex items-center gap-2 p-3 w-full">
      {previewUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={previewUrl} alt="" width={32} height={32} className="shrink-0" />
      )}
      <span className="flex-1 truncate text-[14px] leading-[20px] text-[#fafafa]">
        {label}
      </span>
      <ChevronDown />
      {children}
    </div>
  );
}

/** Figma 7-column color grid. Flat swatches with 24% white border, 37px high. */
export function ColorGrid({
  current,
  onChange,
}: {
  current: ColorEntry;
  onChange: (c: ColorEntry) => void;
}) {
  const row1 = COLORS.slice(0, 7);
  const row2 = COLORS.slice(7, 14);
  const renderRow = (row: ColorEntry[]) => (
    <div className="flex gap-2 items-center w-full">
      {row.map((c) => {
        const selected = c.name === current.name;
        return (
          <button
            key={c.name}
            type="button"
            onClick={() => onChange(c)}
            className="flex-1 h-[37px] rounded-[4px] border border-[rgba(255,255,255,0.24)] relative overflow-hidden transition-transform hover:scale-[1.03]"
            style={{ background: c.hex }}
            title={c.label}
            aria-pressed={selected}
          >
            {selected && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src="/icons/figma/color-check.svg"
                width={24}
                height={24}
                alt=""
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
              />
            )}
          </button>
        );
      })}
    </div>
  );
  return (
    <div className="flex flex-col gap-2 w-full">
      {renderRow(row1)}
      {renderRow(row2)}
    </div>
  );
}

export function IconPickerModal({
  atlas,
  current,
  onPick,
  onClose,
  color,
}: {
  atlas: AtlasKey;
  current: IconEntry;
  onPick: (i: IconEntry) => void;
  onClose: () => void;
  color: string;
}) {
  const { t } = useT();
  const [search, setSearch] = useState("");

  const visible = useMemo(() => {
    const base = ICONS.filter((i) => i.atlas === atlas);
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.quad.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q),
    );
  }, [atlas, search]);

  const totalForAtlas = ICONS.filter((i) => i.atlas === atlas).length;
  const heading =
    atlas === "vanilla"
      ? t("modal.vanillaIcons")
      : t("modal.tsMarkersIcons");

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-sm"
      onClick={onClose}
      style={{ zoom: 0.8 }}
    >
      <div
        className="bg-slate-800 ring-1 ring-slate-700 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[80vh] flex flex-col text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-700">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-bold text-white">{heading}</h2>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-slate-200 transition-colors"
              aria-label={t("action.close")}
            >
              ✕
            </button>
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("placeholder.search")}
            autoFocus
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-yellow-400"
          />
          <p className="text-xs text-slate-500 mt-2">
            {t("modal.iconsCount", {
              visible: visible.length,
              total: totalForAtlas,
            })}
          </p>
        </div>

        <div className="p-4 overflow-y-auto">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-2">
            {visible.map((i) => {
              const selected =
                i.atlas === current.atlas && i.quad === current.quad;
              return (
                <button
                  key={`${i.atlas}/${i.category}/${i.quad}`}
                  type="button"
                  onClick={() => onPick(i)}
                  className={`flex flex-col items-center gap-1 p-2 rounded-lg border transition-colors ${
                    selected
                      ? "border-yellow-400 bg-yellow-400/10"
                      : "border-slate-700 hover:border-slate-500 hover:bg-slate-700/40"
                  }`}
                  title={`${i.category}/${i.quad}`}
                >
                  <div className="bg-slate-900 ring-1 ring-slate-700 rounded p-1.5">
                    <MarkerIcon icon={i} color={color} size={48} />
                  </div>
                  <span className="font-mono text-[10px] text-slate-300 text-center leading-tight break-all">
                    {i.label}
                  </span>
                </button>
              );
            })}
          </div>
          {visible.length === 0 && (
            <p className="text-center text-slate-500 py-8">
              {t("modal.noIcons", { q: search })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
