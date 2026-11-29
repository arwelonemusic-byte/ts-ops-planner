"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/components/LanguageProvider";
import {
  inspectDebriefRoom,
  joinDebriefRoom,
  type DebriefRoomInfo,
  type DebriefSession,
} from "@/lib/debrief";

const NICK_STORAGE_KEY = "ts-ops-planner-debrief-nick-v1";

type Stage =
  | { kind: "loading" }
  | { kind: "not_found" }
  | { kind: "error"; message: string }
  | { kind: "ready"; info: DebriefRoomInfo };

export function DebriefJoinModal({
  code,
  onJoined,
  onClose,
}: {
  code: string;
  onJoined: (session: DebriefSession) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [nickname, setNickname] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return localStorage.getItem(NICK_STORAGE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const nickInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    inspectDebriefRoom(code)
      .then((res) => {
        if (cancelled) return;
        if (res.status === 404) {
          setStage({ kind: "not_found" });
          return;
        }
        if (!res.data) {
          setStage({ kind: "error", message: res.error ?? "Error" });
          return;
        }
        setStage({ kind: "ready", info: res.data });
      })
      .catch((e) => {
        if (cancelled) return;
        setStage({
          kind: "error",
          message: e instanceof Error ? e.message : String(e),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (stage.kind === "ready" && !stage.info.viewer) {
      nickInputRef.current?.focus();
    }
  }, [stage]);

  const isLoggedIn = stage.kind === "ready" && Boolean(stage.info.viewer);
  const trimmedNick = nickname.trim();
  const canJoin =
    stage.kind === "ready" &&
    !joining &&
    (isLoggedIn || (trimmedNick.length >= 1 && trimmedNick.length <= 32));

  async function handleJoin() {
    if (!canJoin || stage.kind !== "ready") return;
    setJoining(true);
    setJoinError(null);
    if (!stage.info.viewer) {
      try {
        localStorage.setItem(NICK_STORAGE_KEY, trimmedNick);
      } catch {
        // ignore storage failures
      }
    }
    try {
      const res = await joinDebriefRoom(
        code,
        stage.info.viewer ? undefined : trimmedNick,
      );
      if (res.session) {
        onJoined(res.session);
        return;
      }
      if (res.error === "kicked") {
        setJoinError(t("debrief.join.kicked"));
      } else if (res.status === 404) {
        setStage({ kind: "not_found" });
      } else {
        setJoinError(res.error ?? t("debrief.join.failed"));
      }
    } catch (e) {
      setJoinError(e instanceof Error ? e.message : t("debrief.join.failed"));
    } finally {
      setJoining(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[1800] flex items-center justify-center bg-black/50"
      onClick={onClose}
    >
      <div
        className="w-[420px] max-w-[92vw] bg-[#202427] rounded-[12px] shadow-[0px_16px_32px_0px_rgba(0,0,0,0.5)] p-6 flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[#4ade80]" />
            <h2 className="font-slab text-[20px] leading-[24px] text-white font-medium">
              {t("debrief.join.title")}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-white/60 hover:text-white text-[14px] leading-[20px]"
            aria-label={t("action.close")}
          >
            ✕
          </button>
        </div>

        {stage.kind === "loading" && (
          <div className="py-6 text-center text-[14px] text-white/60">
            {t("debrief.join.loading")}
          </div>
        )}

        {stage.kind === "not_found" && (
          <div className="flex flex-col gap-4">
            <div className="rounded-[6px] bg-[#14181a] border border-[#2e3439] p-4 text-[14px] leading-[20px] text-white/80">
              {t("debrief.join.notFound")}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 h-[38px] rounded-[6px] bg-[#2e3439] text-white text-[13px] font-medium hover:bg-[#3a4249]"
              >
                {t("action.close")}
              </button>
            </div>
          </div>
        )}

        {stage.kind === "error" && (
          <div className="flex flex-col gap-4">
            <div className="rounded-[6px] bg-[#f26f63]/10 border border-[#f26f63]/40 p-3 text-[13px] text-[#f26f63]">
              {stage.message}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 h-[38px] rounded-[6px] bg-[#2e3439] text-white text-[13px] font-medium hover:bg-[#3a4249]"
              >
                {t("action.close")}
              </button>
            </div>
          </div>
        )}

        {stage.kind === "ready" && (
          <div className="flex flex-col gap-4">
            <div className="rounded-[6px] bg-[#14181a] border border-[#2e3439] p-3 flex items-center justify-between text-[13px]">
              <span className="text-white/60">
                {t("debrief.join.host", { host: stage.info.hostName })}
              </span>
              <span className="text-white/80 font-mono text-[12px]">
                {t("debrief.join.count", {
                  count: stage.info.participantCount,
                })}
              </span>
            </div>

            {stage.info.viewer ? (
              <div className="flex items-center gap-3 rounded-[6px] bg-[#14181a] border border-[#2e3439] p-3">
                {stage.info.viewer.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={stage.info.viewer.avatarUrl}
                    alt={stage.info.viewer.displayName}
                    className="w-9 h-9 rounded-full object-cover shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-[#2e3439] flex items-center justify-center text-[14px] font-medium text-white shrink-0">
                    {stage.info.viewer.displayName.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-[14px] font-medium text-white truncate">
                    {stage.info.viewer.displayName}
                  </div>
                  <div className="text-[11px] text-white/50">
                    Discord · TS Hub
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="debrief-nick-input"
                  className="text-[12px] leading-[16px] text-white/60"
                >
                  {t("debrief.join.nickname")}
                </label>
                <input
                  ref={nickInputRef}
                  id="debrief-nick-input"
                  type="text"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleJoin();
                    }
                  }}
                  placeholder={t("debrief.join.nicknamePlaceholder")}
                  maxLength={32}
                  autoComplete="nickname"
                  className="bg-[#14181a] border border-[#2e3439] rounded-[4px] h-[40px] px-3 text-[14px] leading-[20px] text-white placeholder:text-white/30 focus:outline-none focus:border-[#f4db50]/60"
                />
              </div>
            )}

            {joinError && (
              <div className="rounded-[4px] bg-[#f26f63]/10 border border-[#f26f63]/40 p-2.5 text-[12px] text-[#f26f63]">
                {joinError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 h-[40px] text-[13px] text-white/70 hover:text-white"
              >
                {t("action.close")}
              </button>
              <button
                type="button"
                onClick={handleJoin}
                disabled={!canJoin}
                className="px-5 h-[40px] rounded-[6px] bg-[#f4db50] text-[#202427] text-[13px] font-medium hover:bg-[#f9e278] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {joining ? t("debrief.join.joining") : t("debrief.join.button")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
