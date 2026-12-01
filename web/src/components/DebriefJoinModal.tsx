"use client";

import { useEffect, useState } from "react";
import { useT } from "@/components/LanguageProvider";
import {
  inspectDebriefRoom,
  joinDebriefRoom,
  type DebriefRoomInfo,
  type DebriefSession,
} from "@/lib/debrief";
import { inspectPlanRoom, joinPlanRoom } from "@/lib/planRoom";
import { HUB_URL } from "@/lib/hubLink";

const NICK_STORAGE_KEY = "ts-ops-planner-debrief-nick-v1";

type Stage =
  | { kind: "loading" }
  | { kind: "notFound" }
  | { kind: "authRequired" }
  | { kind: "error"; message: string }
  | { kind: "ready"; info: DebriefRoomInfo };

export function DebriefJoinModal({
  roomKind = "debrief",
  roomCode,
  requireAuthToCreate = false,
  onJoined,
  onClose,
}: {
  roomKind?: "debrief" | "plan";
  roomCode?: string;
  requireAuthToCreate?: boolean;
  onJoined: (session: DebriefSession) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const isPlan = roomKind === "plan";
  const prefix = isPlan ? "planRoom" : "debrief";
  const [stage, setStage] = useState<Stage>(() =>
    requireAuthToCreate ? { kind: "authRequired" } : { kind: "loading" },
  );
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

  useEffect(() => {
    if (requireAuthToCreate) {
      setStage({ kind: "authRequired" });
      return;
    }
    let cancelled = false;
    const inspect = () =>
      isPlan && roomCode ? inspectPlanRoom(roomCode) : inspectDebriefRoom();
    inspect()
      .then((res) => {
        if (cancelled) return;
        if (!res.data) {
          if (res.status === 404 || res.error === "not_found") {
            setStage({ kind: "notFound" });
          } else {
            setStage({ kind: "error", message: res.error ?? "Error" });
          }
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
  }, [isPlan, roomCode, requireAuthToCreate]);

  // Poll every 5s when logged out and waiting for a Discord member to open the room.
  const waitingForMember =
    stage.kind === "ready" && !stage.info.viewer && !stage.info.guestAllowed;
  useEffect(() => {
    if (!waitingForMember) return;
    let cancelled = false;
    const inspect = () =>
      isPlan && roomCode ? inspectPlanRoom(roomCode) : inspectDebriefRoom();
    const id = window.setInterval(() => {
      inspect()
        .then((res) => {
          if (cancelled) return;
          if (res.status === 404 || res.error === "not_found") {
            setStage({ kind: "notFound" });
            return;
          }
          if (!res.data) return;
          setStage({ kind: "ready", info: res.data });
        })
        .catch(() => {});
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [waitingForMember, isPlan, roomCode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const isLoggedIn = stage.kind === "ready" && Boolean(stage.info.viewer);
  const guestAllowed =
    stage.kind === "ready" && Boolean(stage.info.guestAllowed);
  const trimmedNick = nickname.trim();
  const canJoin =
    stage.kind === "ready" &&
    !joining &&
    (isLoggedIn ||
      (guestAllowed && trimmedNick.length >= 1 && trimmedNick.length <= 32));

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
      const nick = stage.info.viewer ? undefined : trimmedNick;
      const res =
        isPlan && roomCode
          ? await joinPlanRoom(roomCode, nick)
          : await joinDebriefRoom(nick);
      if (res.session) {
        onJoined(res.session);
        return;
      }
      if (res.status === 404 || res.error === "not_found") {
        setStage({ kind: "notFound" });
      } else if (res.error === "kicked") {
        setJoinError(t(`${prefix}.join.kicked`));
      } else if (res.error === "members_required") {
        setJoinError(t(`${prefix}.join.membersRequired`));
        const inspect =
          isPlan && roomCode ? inspectPlanRoom(roomCode) : inspectDebriefRoom();
        inspect
          .then((r) => {
            if (r.data) setStage({ kind: "ready", info: r.data });
          })
          .catch(() => {});
      } else {
        setJoinError(res.error ?? t(`${prefix}.join.failed`));
      }
    } catch (e) {
      setJoinError(e instanceof Error ? e.message : t(`${prefix}.join.failed`));
    } finally {
      setJoining(false);
    }
  }

  function renderDiscordButton() {
    return (
      <button
        type="button"
        onClick={() => {
          window.location.href = `${HUB_URL}/api/auth/login?next=${encodeURIComponent(window.location.href)}`;
        }}
        className="w-full h-[40px] rounded-[6px] bg-[#5865F2] hover:bg-[#4752C4] text-white text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
        </svg>
        {t("debrief.join.discordLogin")}
      </button>
    );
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
              {t(`${prefix}.join.title`)}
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
            {t(`${prefix}.join.loading`)}
          </div>
        )}

        {stage.kind === "notFound" && (
          <div className="flex flex-col gap-4">
            <div className="rounded-[6px] bg-[#14181a] border border-[#2e3439] p-3 text-[13px] leading-[18px] text-white/75">
              {t("planRoom.join.notFound")}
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

        {stage.kind === "authRequired" && (
          <div className="flex flex-col gap-4">
            <div className="rounded-[6px] bg-[#14181a] border border-[#2e3439] p-3 text-[13px] leading-[18px] text-white/75">
              {t("planRoom.join.authRequired")}
            </div>
            {renderDiscordButton()}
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
            <div className="rounded-[6px] bg-[#14181a] border border-[#2e3439] p-3 flex items-center justify-between gap-2 text-[13px]">
              <span className="text-white/60 truncate">
                {stage.info.hostNames.length > 0
                  ? t("debrief.join.host", {
                      host: stage.info.hostNames.join(", "),
                    })
                  : stage.info.participantCount > 0
                    ? t("debrief.join.openLobby")
                    : t("debrief.join.roomEmpty")}
              </span>
              <span className="text-white/80 font-mono text-[12px] shrink-0">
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
            ) : stage.info.guestAllowed ? (
              <div className="flex flex-col gap-3">
                {renderDiscordButton()}
                <div className="flex items-center gap-3 my-0.5">
                  <div className="h-px flex-1 bg-[#2e3439]" />
                  <span className="text-[11px] text-white/45">
                    {t("debrief.join.orGuest")}
                  </span>
                  <div className="h-px flex-1 bg-[#2e3439]" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="debrief-nick-input"
                    className="text-[12px] leading-[16px] text-white/60"
                  >
                    {t("debrief.join.nickname")}
                  </label>
                  <input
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
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="rounded-[6px] bg-[#14181a] border border-[#2e3439] p-3 text-[12px] leading-[18px] text-white/70">
                  {t(`${prefix}.join.membersRequired`)}
                </div>
                {renderDiscordButton()}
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
              {(isLoggedIn || guestAllowed) && (
                <button
                  type="button"
                  onClick={handleJoin}
                  disabled={!canJoin}
                  className="px-5 h-[40px] rounded-[6px] bg-[#f4db50] text-[#202427] text-[13px] font-medium hover:bg-[#f9e278] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {joining ? t("debrief.join.joining") : t(`${prefix}.join.button`)}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
