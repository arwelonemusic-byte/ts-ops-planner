"use client";

import type { ReactNode } from "react";
import { useT } from "@/components/LanguageProvider";
import { Icon, type IconName } from "@/components/opfor/icons";
import { FOCUS, Ghost, HOVER, HOVER_DARK, PANEL, PLATE, SHADOW, Tip } from "@/components/opfor/ui";
import type { OpforPrefs } from "@/lib/useOpforPrefs";

/** What the next clicks on the map measure: a distance, or what can be seen from a place. */
export type Measuring = "line" | "radial" | null;

export type OpforPanel = "groups" | "messages" | "markers" | "settings" | null;

/** Tools down the left edge. New features get a button here. */
export function OpforToolbar({
  panel,
  onPanel,
  measuring,
  onMeasure,
  prefs,
  onPrefs,
  linkOk,
  code,
  groups,
  messages,
  unread,
  markers,
}: {
  panel: OpforPanel;
  onPanel: (p: OpforPanel) => void;
  measuring: Measuring;
  onMeasure: (m: "line" | "radial") => void;
  prefs: OpforPrefs;
  onPrefs: (p: Partial<OpforPrefs>) => void;
  linkOk: boolean | null;
  code: string;
  /** The Groups panel, rendered beside the toolbar while it is open. */
  groups: ReactNode;
  messages: ReactNode;
  /** Messages from the admins he hasn't seen. */
  unread: number;
  markers: ReactNode;
}) {
  const { t } = useT();
  const names = prefs.toolNames;
  return (
    // Ends above the command panel, which may reach under it.
    <div className="absolute z-[1500] left-4 top-4 bottom-[180px] flex items-start gap-2 pointer-events-none text-[13px] leading-[18px]">
      <div
        role="toolbar"
        aria-label={t("opfor.tools")}
        aria-orientation="vertical"
        className={`pointer-events-auto shrink-0 ${PLATE} ${SHADOW} rounded-[14px] p-[3px] flex flex-col gap-[2px]`}
      >
        <Tool
          icon="groups"
          label={t("opfor.groups")}
          named={names}
          on={panel === "groups"}
          onClick={() => onPanel(panel === "groups" ? null : "groups")}
        />
        <Tool
          icon="messages"
          label={t("opfor.messages")}
          named={names}
          on={panel === "messages"}
          news={unread > 0 ? t("opfor.msg.unread", { n: unread }) : undefined}
          onClick={() => onPanel(panel === "messages" ? null : "messages")}
        />
        <Tool
          icon="markers"
          label={t("opfor.markers")}
          named={names}
          on={panel === "markers"}
          onClick={() => onPanel(panel === "markers" ? null : "markers")}
        />
        <Tool icon="ruler" label={t("opfor.ruler")} hotkey="E" named={names} on={measuring === "line"} onClick={() => onMeasure("line")} />
        <Tool icon="sight" label={t("opfor.sight")} hotkey="R" named={names} on={measuring === "radial"} onClick={() => onMeasure("radial")} />
        <Tool icon="draw" label={t("opfor.draw")} named={names} />
        <span className="h-px mx-[6px] my-[3px] bg-[#3a4249]" />
        <Tool
          icon="more"
          label={t("opfor.settings")}
          named={names}
          on={panel === "settings"}
          alert={linkOk === false ? t("opfor.link.lost") : undefined}
          onClick={() => onPanel(panel === "settings" ? null : "settings")}
        />
      </div>
      {panel === "groups" && groups}
      {panel === "messages" && messages}
      {panel === "markers" && markers}
      {panel === "settings" && (
        <Settings prefs={prefs} onPrefs={onPrefs} linkOk={linkOk} code={code} onClose={() => onPanel(null)} />
      )}
    </div>
  );
}

function Tool({
  icon,
  label,
  hotkey,
  named,
  on = false,
  alert,
  news,
  onClick,
}: {
  icon: IconName;
  label: string;
  hotkey?: string;
  named: boolean;
  on?: boolean;
  /** Something behind this button needs a look: orange dot. */
  alert?: string;
  /** Something new behind it: yellow dot. */
  news?: string;
  /** Absent: not built yet. */
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={onClick ? on : undefined}
      disabled={!onClick}
      onClick={onClick}
      className={`group relative h-10 min-w-10 px-[9px] rounded-[10px] flex items-center disabled:text-white/45 ${
        on ? `bg-[#f4db50] text-[#202427] ${HOVER_DARK}` : `text-white ${HOVER}`
      } ${FOCUS}`}
    >
      <Icon name={icon} stroke={icon === "more" ? 3 : 1.75} />
      {named ? (
        <>
          <span className="flex-1 pl-[10px] pr-1 text-left font-medium whitespace-nowrap">{label}</span>
          {hotkey && <span className="pl-2 pr-1 text-[12px] leading-[16px] font-medium">{hotkey}</span>}
        </>
      ) : (
        !on && (
          <Tip side="right">
            {label}
            {hotkey && <span className="ml-2 text-[12px] text-white/70">{hotkey}</span>}
          </Tip>
        )
      )}
      {(alert || news) && (
        <span
          role="img"
          aria-label={alert ?? news}
          className={`absolute left-[26px] top-[5px] w-[13px] h-[13px] rounded-full border-2 border-[#202427] ${alert ? "bg-[#ff7a1a]" : "bg-[#f4db50]"}`}
        />
      )}
    </button>
  );
}

/** Header and frame shared by everything the toolbar opens. */
export function ToolPanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useT();
  return (
    <section aria-label={title} className={`pointer-events-auto w-[292px] max-h-full ${PANEL} flex flex-col`}>
      <div className="shrink-0 flex items-center pl-[14px] pr-1 pt-1">
        <h2 className="flex-1 text-[15px] leading-[18px] font-bold">{title}</h2>
        <Ghost icon="close" label={t("opfor.close")} onClick={onClose} />
      </div>
      {children}
    </section>
  );
}

function Settings({
  prefs,
  onPrefs,
  linkOk,
  code,
  onClose,
}: {
  prefs: OpforPrefs;
  onPrefs: (p: Partial<OpforPrefs>) => void;
  linkOk: boolean | null;
  code: string;
  onClose: () => void;
}) {
  const { t, locale, setLocale } = useT();
  const link =
    linkOk === null
      ? { color: "rgba(255,255,255,0.75)", icon: "wait" as const, text: "opfor.link.waiting" }
      : linkOk
        ? { color: "#7ad99a", icon: "ok" as const, text: "opfor.link.ok" }
        : { color: "#ff9a52", icon: "hot" as const, text: "opfor.link.lost" };
  return (
    <ToolPanel title={t("opfor.settings")} onClose={onClose}>
      <div className="px-[14px] pt-1 pb-[10px] flex flex-col">
        <div className="min-h-11 flex items-center gap-3">
          <span className="flex-1">{t("opfor.set.language")}</span>
          <span role="group" aria-label={t("opfor.set.language")} className="flex gap-[2px] p-[2px] rounded-[10px] bg-[#14181a]">
            {(["en", "ru"] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={locale === l}
                onClick={() => setLocale(l)}
                className={`h-9 px-3 rounded-[8px] font-medium ${locale === l ? "bg-[#3a4249]" : ""} ${HOVER} ${FOCUS}`}
              >
                {l === "en" ? "English" : "Русский"}
              </button>
            ))}
          </span>
        </div>
        <Switch label={t("opfor.set.names")} on={prefs.toolNames} onChange={(v) => onPrefs({ toolNames: v })} />
        <Switch label={t("opfor.set.keys")} on={prefs.hotkeys} onChange={(v) => onPrefs({ hotkeys: v })} />
        <Switch label={t("opfor.set.posts")} on={prefs.posts} onChange={(v) => onPrefs({ posts: v })} />
        <div className="min-h-10 mt-1 pt-1 border-t border-[#2e3439] flex items-center justify-between gap-2">
          <span role="status" className="flex items-center gap-[6px] font-medium" style={{ color: link.color }}>
            <Icon name={link.icon} size={16} stroke={2} />
            {t(link.text)}
          </span>
          <span className="text-white/75">
            {t("opfor.set.session")} <span className="font-mono text-[12px]">{code}</span>
          </span>
        </div>
      </div>
    </ToolPanel>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={`min-h-11 flex items-center gap-3 text-left rounded-[8px] ${FOCUS}`}
    >
      <span className="flex-1">{label}</span>
      <span aria-hidden className={`relative w-[38px] h-[22px] rounded-full transition-colors ${on ? "bg-[#f4db50]" : "bg-[#4a545c]"}`}>
        <span
          className={`absolute top-[2px] w-[18px] h-[18px] rounded-full transition-[left] ${on ? "left-[18px] bg-[#202427]" : "left-[2px] bg-white"}`}
        />
      </span>
    </button>
  );
}
