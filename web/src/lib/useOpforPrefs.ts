"use client";

import { useCallback, useState } from "react";

/** How the PL wants his buttons. Per browser, never part of the session. */
export interface OpforPrefs {
  /** Names beside the toolbar icons */
  toolNames: boolean;
  /** Key letters on the order buttons */
  hotkeys: boolean;
  /** Fortifications and static weapons on the map */
  posts: boolean;
}

const STORAGE_KEY = "ts-opfor-prefs-v1";
const DEFAULTS: OpforPrefs = { toolNames: false, hotkeys: false, posts: true };

function load(): OpforPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<OpforPrefs>;
    return { toolNames: saved.toolNames === true, hotkeys: saved.hotkeys === true, posts: saved.posts !== false };
  } catch {
    // On the server, or blocked or damaged storage.
    return DEFAULTS;
  }
}

/** Nothing drawn before the seat is taken depends on it, so reading storage at once is safe. */
export function useOpforPrefs(): [OpforPrefs, (p: Partial<OpforPrefs>) => void] {
  const [prefs, setPrefs] = useState(load);
  const change = useCallback((p: Partial<OpforPrefs>) => {
    setPrefs((old) => {
      const next = { ...old, ...p };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Not saved, still applied.
      }
      return next;
    });
  }, []);
  return [prefs, change];
}
