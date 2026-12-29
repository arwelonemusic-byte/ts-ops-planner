"use client";

import { createPortal } from "react-dom";
import { useT } from "@/components/LanguageProvider";
import { FieldLabel, IconPickerModal, MarkerFields, MarkerTabs } from "@/components/MarkerForm";
import { Icon } from "@/components/opfor/icons";
import { ToolPanel } from "@/components/opfor/OpforToolbar";
import { FOCUS, HOVER } from "@/components/opfor/ui";
import type { PickerTab } from "@/lib/placedMarkers";
import type { OpforMarkers } from "@/lib/useOpforMarkers";

/** The planner's marker panel in the Opfor PL's frame: the next marker, or the one he clicked. */
export function OpforMarkerPanel({
  own,
  onTab,
  onClose,
}: {
  own: OpforMarkers;
  onTab: (tab: PickerTab) => void;
  onClose: () => void;
}) {
  const { t, tp } = useT();
  const { tab, selected, look, markers } = own;
  return (
    <ToolPanel title={t(selected ? "header.editMarker" : "header.newMarker")} onClose={onClose}>
      <div
        className="min-h-0 overflow-y-auto [scrollbar-color:#4a545c_transparent] [scrollbar-width:thin] px-[14px] pb-[14px] flex flex-col gap-3"
        // Enter or Esc ends typing and a choice in a list is made: the hotkeys work again.
        onKeyDown={(e) => {
          const el = e.target as HTMLElement;
          if ((e.key === "Enter" || e.key === "Escape") && el.matches("input")) el.blur();
        }}
        onChange={(e) => {
          const el = e.target as HTMLElement;
          if (el.matches("select")) el.blur();
        }}
      >
        <div className="min-h-9 flex items-center gap-2">
          {selected ? (
            <>
              <span className="flex-1 text-[12px] leading-[16px] text-white/75">{t("opfor.markers.edit")}</span>
              <button
                type="button"
                onClick={own.remove}
                title={t("action.deleteKey")}
                className={`shrink-0 h-9 px-[10px] rounded-[10px] text-[13px] font-medium text-[#f58a80] ${HOVER} ${FOCUS}`}
              >
                {t("action.delete")}
              </button>
            </>
          ) : (
            <>
              <span className="text-[#f4db50]">
                <Icon name="tap" size={20} />
              </span>
              <span className="flex-1 text-[12px] leading-[16px] font-medium">{t("opfor.markers.place")}</span>
            </>
          )}
        </div>
        {/* Narrower than the planner's: each tab as wide as its name. */}
        <div className="[&_button]:flex-auto [&_button]:px-[6px]">
          <MarkerTabs tab={tab} onTab={onTab} />
        </div>
        <MarkerFields
          tab={tab}
          icon={look.icon}
          color={look.color}
          text={look.text}
          rotation={look.rotation}
          faction={look.faction}
          milType={look.type}
          onIcon={own.setIcon}
          onColor={own.setColor}
          onText={own.setText}
          onTextBlur={own.finishText}
          onRotation={own.setRotation}
          onFaction={own.setFaction}
          onType={own.setType}
          onOpenPicker={() => own.setPicking(true)}
        />
        <FieldLabel label={t("menu.labelColor")}>
          <span role="group" aria-label={t("menu.labelColor")} className="flex gap-[2px] p-[2px] rounded-[10px] bg-[#14181a]">
            {(["black", "white"] as const).map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={own.labelColor === c}
                onClick={() => own.setLabelColor(c)}
                className={`flex-1 h-9 rounded-[8px] font-medium ${own.labelColor === c ? "bg-[#3a4249]" : ""} ${HOVER} ${FOCUS}`}
              >
                {t(`labelColor.${c}`)}
              </button>
            ))}
          </span>
        </FieldLabel>
        <p className="text-[12px] leading-[16px] text-white/60">
          {markers.length > 0 && `${markers.length} ${tp("count.marker", markers.length)}. `}
          {t("opfor.markers.private")}
        </p>
      </div>
      {/* Over everything, not only over the panel. */}
      {own.picking &&
        tab !== "military" &&
        tab !== "favorites" &&
        createPortal(
          <IconPickerModal
            atlas={tab}
            current={look.icon}
            onPick={(i) => {
              own.setIcon(i);
              own.setPicking(false);
            }}
            onClose={() => own.setPicking(false)}
            color="#ffffff"
          />,
          document.body,
        )}
    </ToolPanel>
  );
}
