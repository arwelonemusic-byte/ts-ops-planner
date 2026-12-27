"use client";

import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/opfor/icons";

// The few pieces every floating part of the Opfor PL view is made of.

export const PLATE = "bg-[#202427] border border-[#2e3439]";
export const SHADOW = "shadow-[0_8px_20px_0_rgba(0,0,0,0.4)]";
export const PANEL = `${PLATE} rounded-[14px] shadow-[0_16px_32px_0_rgba(0,0,0,0.45)]`;
/** Lighter under the pointer, whatever the button's own colour is. */
export const HOVER = "enabled:hover:shadow-[inset_0_0_0_60px_rgba(255,255,255,0.09)]";
export const HOVER_DARK = "enabled:hover:shadow-[inset_0_0_0_60px_rgba(32,36,39,0.14)]";
export const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4db50]";

/** Label beside or above a button. The button needs `group relative`. Above
 *  one it would cover its neighbour, so there it waits a moment. */
export function Tip({ side, children }: { side: "right" | "top" | "bottom"; children: ReactNode }) {
  const at = {
    right: "left-[46px] top-1",
    top: "left-1/2 -translate-x-1/2 bottom-[calc(100%+8px)]",
    bottom: "right-0 top-[42px]",
  }[side];
  return (
    <span
      aria-hidden
      className={`absolute ${at} z-10 invisible transition-[visibility] ${side === "top" ? "group-hover:delay-600" : ""} group-hover:visible group-focus-visible:visible pointer-events-none whitespace-nowrap rounded-[8px] border border-[#4a545c] bg-[#202427] px-[10px] py-[6px] text-[13px] leading-[18px] font-medium text-white`}
    >
      {children}
    </span>
  );
}

/** Quiet button on a dark plate: close, mark as lost. */
export function Ghost({
  icon,
  label,
  text = false,
  onClick,
}: {
  icon: IconName;
  label: string;
  /** Show the label, not only the icon. */
  text?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={text ? undefined : label}
      className={`shrink-0 h-9 min-w-9 rounded-[12px] flex items-center justify-center gap-[6px] whitespace-nowrap text-[12px] font-medium text-white/80 ${text ? "px-[10px]" : "px-2"} ${HOVER} ${FOCUS}`}
    >
      <Icon name={icon} size={18} />
      {text && label}
    </button>
  );
}
