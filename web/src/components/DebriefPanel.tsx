"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ConnectionState,
  DisconnectReason,
  Room,
  RoomEvent,
  Track,
  type Participant,
  type RemoteAudioTrack,
  type RemoteParticipant,
} from "livekit-client";
import { useT } from "@/components/LanguageProvider";
import { moderateDebrief, type DebriefSession } from "@/lib/debrief";

const VOL_STORAGE_KEY = "ts-ops-planner-debrief-vol-v1";

interface ParsedMeta {
  role: "host" | "guest";
  avatarUrl: string | null;
  hardMuted: boolean;
}

interface ParticipantView {
  identity: string;
  name: string;
  isLocal: boolean;
  isHost: boolean;
  avatarUrl: string | null;
  isSpeaking: boolean;
  isMicMuted: boolean;
  hardMuted: boolean;
}

function parseMeta(raw: string | undefined): ParsedMeta {
  if (!raw) return { role: "guest", avatarUrl: null, hardMuted: false };
  try {
    const p = JSON.parse(raw) as Partial<ParsedMeta>;
    return {
      role: p.role === "host" ? "host" : "guest",
      avatarUrl: typeof p.avatarUrl === "string" ? p.avatarUrl : null,
      hardMuted: Boolean(p.hardMuted),
    };
  } catch {
    return { role: "guest", avatarUrl: null, hardMuted: false };
  }
}

function isMicMutedFor(p: Participant): boolean {
  const pub = p.getTrackPublication(Track.Source.Microphone);
  if (!pub) return true;
  return pub.isMuted;
}

function toView(p: Participant): ParticipantView {
  const meta = parseMeta(p.metadata);
  const canPublish = p.permissions?.canPublish ?? true;
  const hardMuted = meta.hardMuted || !canPublish;
  return {
    identity: p.identity,
    name: p.name || p.identity,
    isLocal: p.isLocal,
    isHost: meta.role === "host",
    avatarUrl: meta.avatarUrl,
    isSpeaking: p.isSpeaking,
    isMicMuted: isMicMutedFor(p),
    hardMuted,
  };
}

function sliderProgressStyle(
  value: number,
  min: number,
  max: number,
): CSSProperties {
  const pct = max === min ? 0 : ((value - min) / (max - min)) * 100;
  return {
    "--ts-slider-pct": `${Math.max(0, Math.min(100, pct))}%`,
  } as CSSProperties;
}

function loadSavedVolumes(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(VOL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && v >= 0 && v <= 1) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function saveVolumes(vols: Record<string, number>) {
  try {
    localStorage.setItem(VOL_STORAGE_KEY, JSON.stringify(vols));
  } catch {
    // ignore storage quota errors
  }
}

function supportsSinkId(): boolean {
  if (typeof document === "undefined") return false;
  return "setSinkId" in HTMLMediaElement.prototype;
}

export function DebriefPanel({
  session,
  onCopyLink,
  onLeave,
}: {
  session: DebriefSession;
  onCopyLink: () => void;
  onLeave: (reasonMessage?: string) => void;
}) {
  const { t } = useT();
  const roomRef = useRef<Room | null>(null);
  const audioContainerRef = useRef<HTMLDivElement>(null);
  const audioElsRef = useRef<
    Map<string, { identity: string; track: RemoteAudioTrack; el: HTMLAudioElement }>
  >(new Map());
  const intentionalLeaveRef = useRef(false);
  const preDeafenMicRef = useRef(true);
  const onLeaveRef = useRef(onLeave);
  useEffect(() => {
    onLeaveRef.current = onLeave;
  }, [onLeave]);

  const [connState, setConnState] = useState<ConnectionState>(
    ConnectionState.Connecting,
  );
  const [participants, setParticipants] = useState<ParticipantView[]>([]);
  const [canPlaybackAudio, setCanPlaybackAudio] = useState(true);
  const [micMuted, setMicMuted] = useState(session.hardMuted);
  const [hardMuted, setHardMuted] = useState(session.hardMuted);
  const [deafened, setDeafened] = useState(false);
  const [micError, setMicError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [busyIdentity, setBusyIdentity] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [volumes, setVolumes] = useState<Record<string, number>>(() =>
    loadSavedVolumes(),
  );
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedInput, setSelectedInput] = useState("");
  const [selectedOutput, setSelectedOutput] = useState("");
  const sinkSupported = useMemo(() => supportsSinkId(), []);

  const deafenedRef = useRef(deafened);
  useEffect(() => {
    deafenedRef.current = deafened;
  }, [deafened]);
  const volumesRef = useRef(volumes);
  useEffect(() => {
    volumesRef.current = volumes;
  }, [volumes]);
  const selectedOutputRef = useRef(selectedOutput);
  useEffect(() => {
    selectedOutputRef.current = selectedOutput;
  }, [selectedOutput]);

  const refreshDevices = useCallback(async () => {
    try {
      const inputs = await Room.getLocalDevices("audioinput", false);
      setInputDevices(inputs);
      if (sinkSupported) {
        const outputs = await Room.getLocalDevices("audiooutput", false);
        setOutputDevices(outputs);
      }
    } catch {
      // ignore device enumeration failures
    }
  }, [sinkSupported]);

  // Apply volume, deafen mute, and sinkId whenever those change.
  useEffect(() => {
    for (const entry of audioElsRef.current.values()) {
      const vol = volumes[entry.identity] ?? 1;
      entry.el.volume = deafened ? 0 : vol;
      entry.el.muted = deafened;
      if (
        sinkSupported &&
        selectedOutput &&
        typeof (entry.el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId === "function"
      ) {
        (entry.el as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> })
          .setSinkId(selectedOutput)
          .catch(() => {});
      }
    }
  }, [volumes, deafened, selectedOutput, sinkSupported]);

  useEffect(() => {
    let cancelled = false;
    intentionalLeaveRef.current = false;
    const audioEls = audioElsRef.current;

    const room = new Room({
      adaptiveStream: false,
      dynacast: false,
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    roomRef.current = room;

    const syncSnapshot = () => {
      if (cancelled) return;
      const list: ParticipantView[] = [
        toView(room.localParticipant),
        ...Array.from(room.remoteParticipants.values()).map(toView),
      ];
      list.sort((a, b) => {
        if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
        if (a.isSpeaking !== b.isSpeaking) return a.isSpeaking ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      setParticipants(list);
      const localView = list.find((p) => p.isLocal);
      if (localView) {
        setHardMuted(localView.hardMuted);
        setMicMuted(localView.isMicMuted || localView.hardMuted);
      }
    };

    const attachAudio = (
      track: RemoteAudioTrack,
      participant: RemoteParticipant,
    ) => {
      const key = `${participant.identity}:${track.sid}`;
      if (audioElsRef.current.has(key)) return;
      const el = track.attach() as HTMLAudioElement;
      el.autoplay = true;
      const vol = volumesRef.current[participant.identity] ?? 1;
      el.volume = deafenedRef.current ? 0 : vol;
      el.muted = deafenedRef.current;
      if (
        selectedOutputRef.current &&
        typeof (el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }).setSinkId === "function"
      ) {
        (el as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> })
          .setSinkId(selectedOutputRef.current)
          .catch(() => {});
      }
      audioContainerRef.current?.appendChild(el);
      audioElsRef.current.set(key, {
        identity: participant.identity,
        track,
        el,
      });
    };

    const detachAllForTrack = (
      trackSid: string | undefined,
      identity: string,
    ) => {
      if (!trackSid) return;
      const key = `${identity}:${trackSid}`;
      const entry = audioElsRef.current.get(key);
      if (entry) {
        entry.track.detach(entry.el);
        entry.el.remove();
        audioElsRef.current.delete(key);
      }
    };

    room
      .on(RoomEvent.ConnectionStateChanged, (state) => {
        if (!cancelled) setConnState(state);
      })
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (!cancelled) setCanPlaybackAudio(room.canPlaybackAudio);
      })
      .on(RoomEvent.ParticipantConnected, syncSnapshot)
      .on(RoomEvent.ParticipantDisconnected, (p) => {
        for (const [k, entry] of audioElsRef.current.entries()) {
          if (entry.identity === p.identity) {
            entry.track.detach(entry.el);
            entry.el.remove();
            audioElsRef.current.delete(k);
          }
        }
        syncSnapshot();
      })
      .on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
        if (track.kind === Track.Kind.Audio) {
          attachAudio(track as RemoteAudioTrack, participant);
        }
        syncSnapshot();
      })
      .on(RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
        if (track.kind === Track.Kind.Audio) {
          detachAllForTrack(pub.trackSid ?? track.sid, participant.identity);
        }
        syncSnapshot();
      })
      .on(RoomEvent.TrackMuted, syncSnapshot)
      .on(RoomEvent.TrackUnmuted, syncSnapshot)
      .on(RoomEvent.LocalTrackPublished, syncSnapshot)
      .on(RoomEvent.LocalTrackUnpublished, syncSnapshot)
      .on(RoomEvent.ActiveSpeakersChanged, syncSnapshot)
      .on(RoomEvent.ParticipantMetadataChanged, syncSnapshot)
      .on(RoomEvent.ParticipantPermissionsChanged, (prev, participant) => {
        if (participant.isLocal) {
          const canPub = participant.permissions?.canPublish ?? true;
          if (!canPub) {
            room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
          }
        }
        syncSnapshot();
      })
      .on(RoomEvent.Disconnected, (reason) => {
        if (cancelled || intentionalLeaveRef.current) return;
        let msg: string | undefined;
        if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
          msg = t("debrief.notice.kicked");
        } else if (reason === DisconnectReason.ROOM_DELETED) {
          msg = t("debrief.notice.ended");
        } else {
          msg = t("debrief.notice.disconnected");
        }
        onLeaveRef.current(msg);
      });

    (async () => {
      try {
        await room.connect(session.url, session.token);
        if (cancelled) {
          await room.disconnect(true);
          return;
        }
        setConnState(room.state);
        setCanPlaybackAudio(room.canPlaybackAudio);
        await room.startAudio().catch(() => {});
        if (!cancelled) {
          setCanPlaybackAudio(room.canPlaybackAudio);
        }

        // Attach any tracks that subscribed before listener settled.
        for (const p of room.remoteParticipants.values()) {
          for (const pub of p.audioTrackPublications.values()) {
            if (pub.track) {
              attachAudio(pub.track as RemoteAudioTrack, p);
            }
          }
        }

        const localCanPublish =
          room.localParticipant.permissions?.canPublish !== false &&
          !session.hardMuted;
        if (localCanPublish) {
          try {
            await room.localParticipant.setMicrophoneEnabled(true);
            if (!cancelled) setMicError(false);
          } catch {
            if (!cancelled) setMicError(true);
          }
        }
        syncSnapshot();
        await refreshDevices();
      } catch (e) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : t("debrief.notice.failed");
          onLeaveRef.current(msg);
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const entry of audioEls.values()) {
        entry.track.detach(entry.el);
        entry.el.remove();
      }
      audioEls.clear();
      room.removeAllListeners();
      room.disconnect(true).catch(() => {});
      if (roomRef.current === room) roomRef.current = null;
    };
    // Intentionally connect once per session token/url.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.url, session.token, session.hardMuted]);

  async function toggleMic() {
    const room = roomRef.current;
    if (!room || hardMuted) return;
    const nextMuted = !micMuted;
    try {
      await room.localParticipant.setMicrophoneEnabled(!nextMuted);
      setMicMuted(nextMuted);
      setMicError(false);
      if (deafened && !nextMuted) {
        setDeafened(false);
      }
    } catch {
      setMicError(true);
    }
  }

  async function toggleDeafen() {
    const room = roomRef.current;
    if (!room) return;
    const nextDeafened = !deafened;
    if (nextDeafened) {
      preDeafenMicRef.current = !micMuted && !hardMuted;
      setDeafened(true);
      if (!micMuted) {
        await room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        setMicMuted(true);
      }
    } else {
      setDeafened(false);
      if (preDeafenMicRef.current && !hardMuted) {
        await room.localParticipant.setMicrophoneEnabled(true).catch(() => {});
        setMicMuted(false);
      }
    }
  }

  async function handleEnableAudio() {
    const room = roomRef.current;
    if (!room) return;
    await room.startAudio().catch(() => {});
    setCanPlaybackAudio(room.canPlaybackAudio);
  }

  function handleCopy() {
    onCopyLink();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  function handleLeave() {
    intentionalLeaveRef.current = true;
    roomRef.current?.disconnect(true).catch(() => {});
    onLeave();
  }

  async function handleEndRoom() {
    if (!session.isHost || ending) return;
    setEnding(true);
    intentionalLeaveRef.current = true;
    try {
      await moderateDebrief(session.code, "end");
    } catch {
      // ignore if already gone
    }
    roomRef.current?.disconnect(true).catch(() => {});
    onLeave();
  }

  async function handleModerate(
    action: "mute" | "unmute" | "kick",
    targetIdentity: string,
  ) {
    if (!session.isHost || busyIdentity) return;
    setBusyIdentity(targetIdentity);
    try {
      await moderateDebrief(session.code, action, targetIdentity);
    } catch {
      // ignore
    } finally {
      setBusyIdentity(null);
    }
  }

  function handleVolumeChange(identity: string, value: number) {
    const clamped = Math.max(0, Math.min(1, value));
    setVolumes((prev) => {
      const next = { ...prev, [identity]: clamped };
      saveVolumes(next);
      return next;
    });
  }

  async function handleDeviceChange(
    kind: "audioinput" | "audiooutput",
    deviceId: string,
  ) {
    const room = roomRef.current;
    if (!room) return;
    if (kind === "audioinput") setSelectedInput(deviceId);
    else setSelectedOutput(deviceId);
    try {
      await room.switchActiveDevice(kind, deviceId);
    } catch {
      // ignore
    }
  }

  const statusColor =
    connState === ConnectionState.Connected
      ? "bg-[#4ade80]"
      : "bg-[#f4db50] animate-pulse";

  const panelBody = (
    <div className="flex flex-col h-full bg-[#202427] rounded-[12px] shadow-[0px_16px_32px_0px_rgba(0,0,0,0.45)] border border-[#2e3439] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-[#2e3439] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${statusColor}`} />
          <span className="font-slab text-[15px] leading-[20px] font-medium text-white truncate">
            {t("debrief.panel.title")}
          </span>
          <span className="px-1.5 py-0.5 rounded-[4px] bg-[#14181a] text-[11px] font-mono text-white/60">
            {participants.length}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            title={t("debrief.panel.copyLink")}
            className="h-[28px] px-2.5 rounded-[6px] bg-[#2e3439] hover:bg-[#3a4249] text-[11px] font-medium text-white/90 transition-colors"
          >
            {copied ? t("push.success.copied") : t("debrief.panel.copyLink")}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="md:hidden w-[28px] h-[28px] rounded-[6px] bg-[#2e3439] text-white/70 hover:text-white flex items-center justify-center text-[13px]"
            aria-label={t("action.close")}
          >
            ✕
          </button>
        </div>
      </div>

      {/* Audio playback / mic warnings */}
      {!canPlaybackAudio && (
        <div className="px-3 pt-2.5 shrink-0">
          <button
            type="button"
            onClick={handleEnableAudio}
            className="w-full h-[34px] rounded-[6px] bg-[#f4db50] text-[#202427] text-[12px] font-medium hover:bg-[#f9e278] transition-colors"
          >
            {t("debrief.panel.enableAudio")}
          </button>
        </div>
      )}

      {micError && !hardMuted && (
        <div className="px-3 pt-2.5 shrink-0">
          <div className="rounded-[6px] bg-[#f4db50]/10 border border-[#f4db50]/30 px-2.5 py-1.5 text-[11px] leading-[15px] text-[#f4db50]">
            {t("debrief.panel.micUnavailable")}
          </div>
        </div>
      )}

      {hardMuted && (
        <div className="px-3 pt-2.5 shrink-0">
          <div className="rounded-[6px] bg-[#f26f63]/10 border border-[#f26f63]/30 px-2.5 py-1.5 text-[11px] leading-[15px] text-[#f26f63]">
            {t("debrief.panel.hardMutedNotice")}
          </div>
        </div>
      )}

      {/* Participant list */}
      <div className="flex-1 min-h-0 overflow-y-auto ts-thin-scrollbar p-2 flex flex-col gap-1">
        {participants.map((p) => {
          const vol = volumes[p.identity] ?? 1;
          const isExpanded = expandedUser === p.identity;
          const isBusy = busyIdentity === p.identity;
          return (
            <div
              key={p.identity}
              className={`rounded-[8px] px-2.5 py-2 transition-colors ${
                p.isSpeaking
                  ? "bg-[#4ade80]/10 ring-1 ring-[#4ade80]/50"
                  : "hover:bg-[#2e3439]/50"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {/* Avatar with speaking ring */}
                <button
                  type="button"
                  onClick={() =>
                    !p.isLocal &&
                    setExpandedUser((cur) =>
                      cur === p.identity ? null : p.identity,
                    )
                  }
                  disabled={p.isLocal}
                  className={`relative w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold transition-shadow ${
                    p.isSpeaking
                      ? "ring-2 ring-[#4ade80] shadow-[0_0_8px_rgba(74,222,128,0.5)]"
                      : "ring-1 ring-white/15"
                  } ${p.isLocal ? "cursor-default" : "cursor-pointer"}`}
                  title={!p.isLocal ? t("debrief.panel.volume") : undefined}
                >
                  {p.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.avatarUrl}
                      alt={p.name}
                      className="w-7 h-7 rounded-full object-cover"
                    />
                  ) : (
                    <span className="w-7 h-7 rounded-full bg-[#14181a] text-white/90 flex items-center justify-center">
                      {p.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </button>

                {/* Name & role */}
                <button
                  type="button"
                  onClick={() =>
                    !p.isLocal &&
                    setExpandedUser((cur) =>
                      cur === p.identity ? null : p.identity,
                    )
                  }
                  disabled={p.isLocal}
                  className={`min-w-0 flex-1 text-left ${
                    p.isLocal ? "cursor-default" : "cursor-pointer"
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] leading-[17px] text-white truncate">
                      {p.name}
                    </span>
                    {p.isLocal && (
                      <span className="text-[10px] text-white/40 shrink-0">
                        ({t("debrief.panel.you")})
                      </span>
                    )}
                  </div>
                  {p.isHost && (
                    <div className="text-[10px] leading-[13px] text-[#f4db50]">
                      {t("debrief.panel.hostBadge")}
                    </div>
                  )}
                </button>

                {/* Talking / muted status icon */}
                <div className="flex items-center gap-1 shrink-0">
                  {p.hardMuted ? (
                    <span
                      title={t("debrief.panel.hardMutedBadge")}
                      className="w-6 h-6 rounded-[4px] bg-[#f26f63]/15 text-[#f26f63] flex items-center justify-center"
                    >
                      <MicOffIcon className="w-3.5 h-3.5" />
                    </span>
                  ) : p.isMicMuted ? (
                    <span
                      title={t("debrief.panel.muted")}
                      className="w-6 h-6 rounded-[4px] text-white/40 flex items-center justify-center"
                    >
                      <MicOffIcon className="w-3.5 h-3.5" />
                    </span>
                  ) : p.isSpeaking ? (
                    <span
                      title={t("debrief.panel.speaking")}
                      className="w-6 h-6 rounded-[4px] bg-[#4ade80]/20 text-[#4ade80] flex items-center justify-center"
                    >
                      <VolumeHighIcon className="w-3.5 h-3.5" />
                    </span>
                  ) : (
                    <span className="w-6 h-6 rounded-[4px] text-white/55 flex items-center justify-center">
                      <MicOnIcon className="w-3.5 h-3.5" />
                    </span>
                  )}

                  {/* Admin controls (mute/unmute + kick) for remote participants */}
                  {session.isHost && !p.isLocal && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleModerate(
                            p.hardMuted ? "unmute" : "mute",
                            p.identity,
                          )
                        }
                        title={
                          p.hardMuted
                            ? t("debrief.panel.unmuteUser")
                            : t("debrief.panel.muteUser")
                        }
                        className={`w-6 h-6 rounded-[4px] flex items-center justify-center transition-colors disabled:opacity-40 ${
                          p.hardMuted
                            ? "bg-[#f26f63]/20 text-[#f26f63] hover:bg-[#f26f63]/30"
                            : "bg-[#2e3439] text-white/70 hover:text-white hover:bg-[#3a4249]"
                        }`}
                      >
                        <BanMicIcon className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleModerate("kick", p.identity)}
                        title={t("debrief.panel.kickUser")}
                        className="w-6 h-6 rounded-[4px] bg-[#2e3439] text-white/60 hover:text-[#f26f63] hover:bg-[#f26f63]/15 flex items-center justify-center transition-colors disabled:opacity-40"
                      >
                        <KickIcon className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Per-user local volume slider */}
              {!p.isLocal && isExpanded && (
                <div className="mt-2 pt-2 border-t border-[#2e3439]/70 flex items-center gap-2">
                  <span className="text-[11px] text-white/50 shrink-0">
                    {t("debrief.panel.volume")}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={Math.round(vol * 100)}
                    onChange={(e) =>
                      handleVolumeChange(
                        p.identity,
                        Number(e.target.value) / 100,
                      )
                    }
                    style={sliderProgressStyle(Math.round(vol * 100), 0, 100)}
                    className="ts-slider flex-1 min-w-0"
                  />
                  <span className="text-[11px] font-mono text-white/60 w-8 text-right shrink-0">
                    {Math.round(vol * 100)}%
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Collapsible audio device settings */}
      {settingsOpen && (
        <div className="px-3 py-2.5 border-t border-[#2e3439] bg-[#14181a]/70 flex flex-col gap-2 shrink-0">
          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-white/50">
              {t("debrief.panel.micDevice")}
            </label>
            <select
              value={selectedInput}
              onChange={(e) => handleDeviceChange("audioinput", e.target.value)}
              className="h-[30px] rounded-[4px] bg-[#14181a] border border-[#2e3439] px-2 text-[12px] text-white focus:outline-none focus:border-[#f4db50]/60"
            >
              <option value="">{t("debrief.panel.defaultDevice")}</option>
              {inputDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || d.deviceId.slice(0, 12)}
                </option>
              ))}
            </select>
          </div>
          {sinkSupported && outputDevices.length > 0 && (
            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-white/50">
                {t("debrief.panel.speakerDevice")}
              </label>
              <select
                value={selectedOutput}
                onChange={(e) =>
                  handleDeviceChange("audiooutput", e.target.value)
                }
                className="h-[30px] rounded-[4px] bg-[#14181a] border border-[#2e3439] px-2 text-[12px] text-white focus:outline-none focus:border-[#f4db50]/60"
              >
                <option value="">{t("debrief.panel.defaultDevice")}</option>
                {outputDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || d.deviceId.slice(0, 12)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Footer controls */}
      <div className="p-3 border-t border-[#2e3439] flex flex-col gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleMic}
            disabled={hardMuted}
            title={
              hardMuted
                ? t("debrief.panel.hardMutedNotice")
                : micMuted
                  ? t("debrief.panel.unmute")
                  : t("debrief.panel.mute")
            }
            className={`flex-1 h-[36px] rounded-[6px] flex items-center justify-center gap-1.5 text-[12px] font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              micMuted
                ? "bg-[#f26f63]/20 text-[#f26f63] hover:bg-[#f26f63]/30"
                : "bg-[#2e3439] text-white hover:bg-[#3a4249]"
            }`}
          >
            {micMuted ? (
              <MicOffIcon className="w-4 h-4" />
            ) : (
              <MicOnIcon className="w-4 h-4" />
            )}
            <span>
              {micMuted ? t("debrief.panel.unmute") : t("debrief.panel.mute")}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleDeafen}
            title={
              deafened
                ? t("debrief.panel.undeafen")
                : t("debrief.panel.deafen")
            }
            className={`w-[36px] h-[36px] rounded-[6px] flex items-center justify-center transition-colors ${
              deafened
                ? "bg-[#f26f63]/20 text-[#f26f63] hover:bg-[#f26f63]/30"
                : "bg-[#2e3439] text-white/80 hover:bg-[#3a4249] hover:text-white"
            }`}
          >
            <HeadphonesIcon className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !settingsOpen;
              setSettingsOpen(next);
              if (next) void refreshDevices();
            }}
            title={t("debrief.panel.audioSettings")}
            className={`w-[36px] h-[36px] rounded-[6px] flex items-center justify-center transition-colors ${
              settingsOpen
                ? "bg-[#f4db50] text-[#202427]"
                : "bg-[#2e3439] text-white/80 hover:bg-[#3a4249] hover:text-white"
            }`}
          >
            <GearIcon className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleLeave}
            className="flex-1 h-[34px] rounded-[6px] bg-[#2e3439] hover:bg-[#3a4249] text-white/80 hover:text-white text-[12px] font-medium transition-colors"
          >
            {t("debrief.panel.leave")}
          </button>
          {session.isHost && (
            <button
              type="button"
              onClick={handleEndRoom}
              disabled={ending}
              className="flex-1 h-[34px] rounded-[6px] bg-[#f26f63]/15 hover:bg-[#f26f63]/25 text-[#f26f63] text-[12px] font-medium transition-colors disabled:opacity-40"
            >
              {t("debrief.panel.end")}
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      <div ref={audioContainerRef} className="hidden" aria-hidden="true" />
      {/* Mobile collapsed pill */}
      {!mobileOpen && (
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="md:hidden fixed top-14 right-2 z-[1500] h-[36px] px-3 rounded-[8px] bg-[#202427] border border-[#2e3439] shadow-[0px_8px_20px_rgba(0,0,0,0.45)] flex items-center gap-2 text-[12px] font-medium text-white"
        >
          <span className={`w-2 h-2 rounded-full ${statusColor}`} />
          <span>{t("debrief.panel.title")}</span>
          <span className="font-mono text-white/60">{participants.length}</span>
        </button>
      )}

      {/* Desktop always-visible right panel; mobile expanded overlay */}
      <div
        className={`${
          mobileOpen ? "fixed top-14 right-2 w-[min(320px,calc(100vw-16px))] h-[65vh]" : "hidden"
        } md:block md:fixed md:top-4 md:right-4 md:bottom-4 md:w-[280px] md:h-auto z-[1500]`}
      >
        {panelBody}
      </div>
    </>
  );
}

function MicOnIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <rect x="5.5" y="1.5" width="5" height="8" rx="2.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M3.2 7.5a4.8 4.8 0 0 0 9.6 0M8 12.3v2.2M5.8 14.5h4.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function MicOffIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <path d="M6 3.5a2 2 0 0 1 4 0v3.3M10.2 9.4a2.5 2.5 0 0 1-4.2-1.9V6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M3.2 7.5a4.8 4.8 0 0 0 7.7 3.8M12.8 7.5a4.8 4.8 0 0 1-.4 1.9M8 12.3v2.2M5.8 14.5h4.4M2.5 2.5l11 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function VolumeHighIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <path d="M2.5 6.2h2.6l3.4-2.8v9.2L5.1 9.8H2.5V6.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M10.8 5.6a3.4 3.4 0 0 1 0 4.8M12.6 3.8a6 6 0 0 1 0 8.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function BanMicIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M4.2 11.8 11.8 4.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function KickIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <path d="M6.5 3H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h3M10 11l3-3-3-3M13 8H6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function HeadphonesIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <path d="M2.5 9V8a5.5 5.5 0 0 1 11 0v1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <rect x="2" y="8.5" width="2.6" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="11.4" y="8.5" width="2.6" height="4.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function GearIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <circle cx="8" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 2v1.3M8 12.7V14M2 8h1.3M12.7 8H14M3.8 3.8l.9.9M11.3 11.3l.9.9M12.2 3.8l-.9.9M4.7 11.3l-.9.9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}
