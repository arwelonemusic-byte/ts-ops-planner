"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ConnectionState,
  DisconnectReason,
  Room,
  RoomEvent,
  Track,
  TrackEvent,
  type LocalAudioTrack,
  type Participant,
  type RemoteAudioTrack,
  type RemoteParticipant,
} from "livekit-client";
import { useT } from "@/components/LanguageProvider";
import {
  compareParticipants,
  moderateDebrief,
  type DebriefPresenter,
  type DebriefSession,
  type DebriefSyncPacket,
  type DebriefSyncSender,
} from "@/lib/debrief";
import {
  encodePlanPacketChunks,
  moderatePlanRoom,
  participantColor,
  PLAN_SYNC_TOPIC,
  PlanChunkAssembler,
  type PlanSyncPacket,
  type PlanSyncSender,
} from "@/lib/planRoom";

const VOL_STORAGE_KEY = "ts-ops-planner-debrief-vol-v1";
const PTT_STORAGE_PREFIX = "ts-ops-planner-debrief-ptt-v1:";
const DEFAULT_PTT_KEY = "KeyV";
const PTT_RELEASE_TAIL_MS = 200;
const CHAT_TOPIC = "debrief-chat";
const CHAT_HISTORY_LIMIT = 50;
const CHAT_MAX_LEN = 500;
const LOCAL_VAD_INTERVAL_MS = 40;
const LOCAL_VAD_START_RMS = 0.015;
const LOCAL_VAD_STOP_RMS = 0.008;
const LOCAL_VAD_HOLD_MS = 250;

interface PttSettings {
  enabled: boolean;
  keyCode: string;
  warningSeen: boolean;
}

interface ChatMessage {
  id: string;
  senderIdentity: string;
  senderName: string;
  senderIsHost: boolean;
  text: string;
  sentAt: number;
}

type ChatWirePacket =
  | { type: "chat-msg"; msg: ChatMessage }
  | { type: "chat-history-req" }
  | { type: "chat-history"; messages: ChatMessage[] };

interface ParsedMeta {
  role: "host" | "guest";
  avatarUrl: string | null;
  hardMuted: boolean;
  presenter: boolean;
}

interface ParticipantView {
  identity: string;
  name: string;
  isLocal: boolean;
  isHost: boolean;
  isPresenter: boolean;
  avatarUrl: string | null;
  isSpeaking: boolean;
  isMicMuted: boolean;
  hardMuted: boolean;
  isDeafened: boolean;
}

function parseMeta(raw: string | undefined): ParsedMeta {
  if (!raw) {
    return { role: "guest", avatarUrl: null, hardMuted: false, presenter: false };
  }
  try {
    const p = JSON.parse(raw) as Partial<ParsedMeta>;
    return {
      role: p.role === "host" ? "host" : "guest",
      avatarUrl: typeof p.avatarUrl === "string" ? p.avatarUrl : null,
      hardMuted: Boolean(p.hardMuted),
      presenter: Boolean(p.presenter),
    };
  } catch {
    return { role: "guest", avatarUrl: null, hardMuted: false, presenter: false };
  }
}

/** Hosts and the presenter may drive the replay sync. */
function canDriveSync(meta: ParsedMeta): boolean {
  return meta.role === "host" || meta.presenter;
}

function isMicMutedFor(p: Participant): boolean {
  const pub = p.getTrackPublication(Track.Source.Microphone);
  if (!pub) return true;
  return pub.isMuted;
}

function toView(
  p: Participant,
  isDeafened: boolean,
  speakingOverride?: boolean,
): ParticipantView {
  const meta = parseMeta(p.metadata);
  const canPublish = p.permissions?.canPublish ?? true;
  const hardMuted = meta.hardMuted || !canPublish;
  const isMicMuted = isMicMutedFor(p);
  const isSpeaking =
    hardMuted || isMicMuted || isDeafened
      ? false
      : (speakingOverride ?? p.isSpeaking);
  return {
    identity: p.identity,
    name: p.name || p.identity,
    isLocal: p.isLocal,
    isHost: meta.role === "host",
    isPresenter: meta.presenter,
    avatarUrl: meta.avatarUrl,
    isSpeaking,
    isMicMuted,
    hardMuted,
    isDeafened,
  };
}

function publishDeafenState(
  room: Room,
  deafened: boolean,
  destinationIdentities?: string[],
) {
  const payload = new TextEncoder().encode(
    JSON.stringify({ type: "deafen", deafened }),
  );
  room.localParticipant
    .publishData(payload, {
      reliable: true,
      topic: "debrief-state",
      ...(destinationIdentities ? { destinationIdentities } : {}),
    })
    .catch(() => {});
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

function pttStorageKey(identity: string): string {
  return `${PTT_STORAGE_PREFIX}${identity.startsWith("discord:") ? identity : "guest"}`;
}

function loadPttSettings(identity: string): PttSettings {
  const fallback: PttSettings = {
    enabled: false,
    keyCode: DEFAULT_PTT_KEY,
    warningSeen: false,
  };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(pttStorageKey(identity));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PttSettings>;
    return {
      enabled: Boolean(parsed.enabled),
      keyCode:
        typeof parsed.keyCode === "string" && parsed.keyCode.length > 0
          ? parsed.keyCode
          : DEFAULT_PTT_KEY,
      warningSeen: Boolean(parsed.warningSeen),
    };
  } catch {
    return fallback;
  }
}

function savePttSettings(identity: string, settings: PttSettings) {
  try {
    localStorage.setItem(pttStorageKey(identity), JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

function formatKeyCode(code: string): string {
  if (code.startsWith("Key") && code.length === 4) return code.slice(3);
  if (code.startsWith("Digit") && code.length === 6) return code.slice(5);
  if (code.startsWith("Numpad") && code.length > 6) return `Num ${code.slice(6)}`;
  switch (code) {
    case "Space":
      return "Space";
    case "CapsLock":
      return "Caps Lock";
    case "Backquote":
      return "~";
    case "ControlLeft":
      return "L-Ctrl";
    case "ControlRight":
      return "R-Ctrl";
    case "AltLeft":
      return "L-Alt";
    case "AltRight":
      return "R-Alt";
    case "ShiftLeft":
      return "L-Shift";
    case "ShiftRight":
      return "R-Shift";
    case "Tab":
      return "Tab";
    default:
      return code;
  }
}

function isNonTypingKeyCode(code: string): boolean {
  return (
    code === "CapsLock" ||
    code === "AltLeft" ||
    code === "AltRight" ||
    code === "ControlLeft" ||
    code === "ControlRight" ||
    code === "ShiftLeft" ||
    code === "ShiftRight" ||
    /^F([1-9]|1[0-2])$/.test(code)
  );
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    el.isContentEditable
  );
}

function sanitizeChatMessage(
  raw: unknown,
  overrideSender?: { identity: string; name: string; isHost: boolean },
): ChatMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<ChatMessage>;
  if (typeof r.id !== "string" || !r.id || r.id.length > 128) return null;
  if (typeof r.text !== "string") return null;
  const text = r.text.trim().slice(0, CHAT_MAX_LEN);
  if (!text) return null;
  const senderIdentity = overrideSender
    ? overrideSender.identity
    : typeof r.senderIdentity === "string" && r.senderIdentity
      ? r.senderIdentity
      : "";
  const senderName = overrideSender
    ? overrideSender.name
    : typeof r.senderName === "string" && r.senderName
      ? r.senderName
      : senderIdentity;
  if (!senderIdentity) return null;
  const senderIsHost = overrideSender
    ? overrideSender.isHost
    : Boolean(r.senderIsHost);
  const sentAt =
    typeof r.sentAt === "number" && Number.isFinite(r.sentAt) && r.sentAt > 0
      ? r.sentAt
      : Date.now();
  return {
    id: r.id,
    senderIdentity,
    senderName,
    senderIsHost,
    text,
    sentAt,
  };
}

function mergeChatMessages(
  prev: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of prev) byId.set(m.id, m);
  for (const m of incoming) {
    if (!byId.has(m.id)) byId.set(m.id, m);
  }
  const merged = Array.from(byId.values());
  merged.sort((a, b) => a.sentAt - b.sentAt);
  if (merged.length > CHAT_HISTORY_LIMIT) {
    return merged.slice(merged.length - CHAT_HISTORY_LIMIT);
  }
  return merged;
}

function formatChatTime(ts: number): string {
  const d = new Date(ts);
  const hh = d.getHours().toString().padStart(2, "0");
  const mm = d.getMinutes().toString().padStart(2, "0");
  return `${hh}:${mm}`;
}

function renderChatText(text: string): ReactNode {
  const parts = text.split(/(https?:\/\/[^\s<>]+)/g);
  return parts.map((part, idx) => {
    if (/^https?:\/\//.test(part)) {
      const m = part.match(/^(.*?)([.,!?;:)]+)$/);
      const href = m ? m[1] : part;
      const trail = m ? m[2] : "";
      return (
        <span key={idx}>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#f4db50] underline underline-offset-2 hover:text-[#f9e278] break-all"
          >
            {href}
          </a>
          {trail}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

const MOCK_HOST_ID = "discord:dev-admin";
const MOCK_GUEST_ID = "guest:dev-mock";
const MOCK_HOST_NAME = "VonScheer";
const MOCK_GUEST_NAME = "MockGuest";

/** The same room seen from the host tab or the guest tab (`&role=guest`). */
function buildMockParticipants(
  session: DebriefSession,
  initialMicMuted: boolean,
): ParticipantView[] {
  const base = {
    isLocal: false,
    isHost: false,
    isPresenter: false,
    avatarUrl: null,
    isSpeaking: false,
    isMicMuted: false,
    hardMuted: false,
    isDeafened: false,
  };
  const self = {
    ...base,
    identity: session.identity,
    isLocal: true,
    isMicMuted: initialMicMuted,
    hardMuted: session.hardMuted,
  };
  const list: ParticipantView[] = [
    session.isHost
      ? { ...self, name: MOCK_HOST_NAME, isHost: true }
      : { ...base, identity: MOCK_HOST_ID, name: MOCK_HOST_NAME, isHost: true },
    session.isHost
      ? { ...base, identity: MOCK_GUEST_ID, name: MOCK_GUEST_NAME }
      : { ...self, name: MOCK_GUEST_NAME },
    { ...base, identity: "mock:galaxy", name: "Galaxy", isSpeaking: true },
    { ...base, identity: "mock:alex", name: "\u0410\u043b\u0435\u043a\u0441" },
    { ...base, identity: "mock:kestrel", name: "kestrel" },
    { ...base, identity: "mock:sniper", name: "Sniper", hardMuted: true },
    {
      ...base,
      identity: "mock:ghost",
      name: "Ghost",
      isMicMuted: true,
      isDeafened: true,
    },
  ];
  return list.sort(compareParticipants);
}

const MOCK_INPUT_DEVICES = [
  { deviceId: "mock-mic-1", groupId: "g1", kind: "audioinput", label: "Headset Mic (Mock)", toJSON: () => ({}) },
  { deviceId: "mock-mic-2", groupId: "g2", kind: "audioinput", label: "Desktop Mic (Mock)", toJSON: () => ({}) },
] as MediaDeviceInfo[];

const MOCK_OUTPUT_DEVICES = [
  { deviceId: "mock-spk-1", groupId: "g1", kind: "audiooutput", label: "Headphones (Mock)", toJSON: () => ({}) },
  { deviceId: "mock-spk-2", groupId: "g2", kind: "audiooutput", label: "Speakers (Mock)", toJSON: () => ({}) },
] as MediaDeviceInfo[];

export function DebriefPanel({
  session,
  onCopyLink,
  onLeave,
  onSyncSenderReady,
  onReceiveSyncPacket,
  onPresentHostsChange,
  onPlanSenderReady,
  onReceivePlanPacket,
  onRemoteParticipantLeft,
  onParticipantsRosterChange,
  onPresenterGranted,
  onPresenterRevoked,
  onPresenterHandover,
}: {
  session: DebriefSession;
  onCopyLink: () => void;
  onLeave: (reasonMessage?: string) => void;
  onSyncSenderReady?: (sender: DebriefSyncSender | null) => void;
  onReceiveSyncPacket?: (
    packet: DebriefSyncPacket,
    senderIdentity: string,
    senderName: string,
  ) => void;
  onPresentHostsChange?: (hostIdentities: Set<string>) => void;
  onPlanSenderReady?: (sender: PlanSyncSender | null) => void;
  onReceivePlanPacket?: (
    packet: PlanSyncPacket,
    senderIdentity: string,
    senderName: string,
  ) => void;
  onRemoteParticipantLeft?: (identity: string) => void;
  onParticipantsRosterChange?: (
    roster: { identity: string; isHost: boolean }[],
  ) => void;
  /** Someone in the room (maybe the local user) was just made presenter. */
  onPresenterGranted?: (presenter: DebriefPresenter) => void;
  onPresenterRevoked?: (presenter: DebriefPresenter) => void;
  /** Steps of the local host's own assign / remove click. */
  onPresenterHandover?: (
    phase: "assigning" | "assign-failed" | "removed" | "remove-failed",
    target: { identity: string; name: string },
  ) => void;
}) {
  const { t } = useT();
  const isPlanRoom = session.kind === "plan";
  const noticePrefix = isPlanRoom ? "planRoom" : "debrief";
  const roomRef = useRef<Room | null>(null);
  const audioContainerRef = useRef<HTMLDivElement>(null);
  const audioElsRef = useRef<
    Map<string, { identity: string; track: RemoteAudioTrack; el: HTMLAudioElement }>
  >(new Map());
  const [pttSettings, setPttSettings] = useState<PttSettings>(() =>
    loadPttSettings(session.identity),
  );
  const intentionalLeaveRef = useRef(false);
  const selfMutedRef = useRef(pttSettings.enabled);
  const remoteDeafenedRef = useRef<Set<string>>(new Set());
  const syncLocalVadRef = useRef<(() => void) | null>(null);
  const syncRemoteAudioRef = useRef<(() => void) | null>(null);
  const chatPublishRef = useRef<
    ((pkt: ChatWirePacket, destinationIdentities?: string[]) => void) | null
  >(null);
  const onLeaveRef = useRef(onLeave);
  const onSyncSenderReadyRef = useRef(onSyncSenderReady);
  const onReceiveSyncPacketRef = useRef(onReceiveSyncPacket);
  const onPresentHostsChangeRef = useRef(onPresentHostsChange);
  const onPlanSenderReadyRef = useRef(onPlanSenderReady);
  const onReceivePlanPacketRef = useRef(onReceivePlanPacket);
  const onRemoteParticipantLeftRef = useRef(onRemoteParticipantLeft);
  const onParticipantsRosterChangeRef = useRef(onParticipantsRosterChange);
  const onPresenterGrantedRef = useRef(onPresenterGranted);
  const onPresenterRevokedRef = useRef(onPresenterRevoked);
  const onPresenterHandoverRef = useRef(onPresenterHandover);
  const isPresenterRef = useRef(Boolean(session.isPresenter));
  const mockSetPresenterRef = useRef<
    ((target: { identity: string; name: string }, present: boolean) => void) | null
  >(null);
  useEffect(() => {
    isPresenterRef.current = Boolean(session.isPresenter);
  }, [session.isPresenter]);
  useEffect(() => {
    onLeaveRef.current = onLeave;
    onSyncSenderReadyRef.current = onSyncSenderReady;
    onReceiveSyncPacketRef.current = onReceiveSyncPacket;
    onPresentHostsChangeRef.current = onPresentHostsChange;
    onPlanSenderReadyRef.current = onPlanSenderReady;
    onReceivePlanPacketRef.current = onReceivePlanPacket;
    onRemoteParticipantLeftRef.current = onRemoteParticipantLeft;
    onParticipantsRosterChangeRef.current = onParticipantsRosterChange;
    onPresenterGrantedRef.current = onPresenterGranted;
    onPresenterRevokedRef.current = onPresenterRevoked;
    onPresenterHandoverRef.current = onPresenterHandover;
  }, [
    onLeave,
    onSyncSenderReady,
    onReceiveSyncPacket,
    onPresentHostsChange,
    onPlanSenderReady,
    onReceivePlanPacket,
    onRemoteParticipantLeft,
    onParticipantsRosterChange,
    onPresenterGranted,
    onPresenterRevoked,
    onPresenterHandover,
  ]);

  const isMock = Boolean(session.mock || session.url === "mock://local");

  const [connState, setConnState] = useState<ConnectionState>(() =>
    isMock ? ConnectionState.Connected : ConnectionState.Connecting,
  );
  const [participants, setParticipants] = useState<ParticipantView[]>(() =>
    isMock
      ? buildMockParticipants(session, session.hardMuted || pttSettings.enabled)
      : [],
  );
  const [canPlaybackAudio, setCanPlaybackAudio] = useState(true);
  const [micMuted, setMicMuted] = useState(
    session.hardMuted || pttSettings.enabled,
  );
  const [hardMuted, setHardMuted] = useState(session.hardMuted);
  const [deafened, setDeafened] = useState(false);
  const [micError, setMicError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<"voice" | "chat">("voice");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [chatDraft, setChatDraft] = useState("");
  const [pttWarningPending, setPttWarningPending] = useState(false);
  const [capturingPttKey, setCapturingPttKey] = useState(false);
  const [pttActive, setPttActive] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [busyIdentity, setBusyIdentity] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [volumes, setVolumes] = useState<Record<string, number>>(() =>
    loadSavedVolumes(),
  );
  const [localMuted, setLocalMuted] = useState<Record<string, boolean>>({});
  const [inputDevices, setInputDevices] = useState<MediaDeviceInfo[]>(() =>
    isMock ? MOCK_INPUT_DEVICES : [],
  );
  const [outputDevices, setOutputDevices] = useState<MediaDeviceInfo[]>(() =>
    isMock ? MOCK_OUTPUT_DEVICES : [],
  );
  const [selectedInput, setSelectedInput] = useState("");
  const [selectedOutput, setSelectedOutput] = useState("");
  const sinkSupported = useMemo(() => supportsSinkId(), []);

  const deafenedRef = useRef(deafened);
  deafenedRef.current = deafened;
  const hardMutedRef = useRef(hardMuted);
  hardMutedRef.current = hardMuted;
  const pttSettingsRef = useRef(pttSettings);
  pttSettingsRef.current = pttSettings;
  const pttActiveRef = useRef(pttActive);
  pttActiveRef.current = pttActive;
  const pttReleaseTimerRef = useRef<number | null>(null);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const chatMessagesRef = useRef(chatMessages);
  chatMessagesRef.current = chatMessages;
  const chatListRef = useRef<HTMLDivElement>(null);
  const chatNearBottomRef = useRef(true);
  const volumesRef = useRef(volumes);
  volumesRef.current = volumes;
  const localMutedRef = useRef(localMuted);
  localMutedRef.current = localMuted;
  const selectedOutputRef = useRef(selectedOutput);
  selectedOutputRef.current = selectedOutput;

  useEffect(() => {
    if (activeTab === "chat") {
      setUnreadChat(0);
      chatNearBottomRef.current = true;
      requestAnimationFrame(() => {
        const el = chatListRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== "chat" || chatMessages.length === 0) return;
    const latest = chatMessages[chatMessages.length - 1];
    if (
      chatNearBottomRef.current ||
      latest?.senderIdentity === session.identity
    ) {
      requestAnimationFrame(() => {
        const el = chatListRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
  }, [activeTab, chatMessages, session.identity]);

  const acceptIncomingChatMessage = useCallback((msg: ChatMessage) => {
    if (chatMessagesRef.current.some((m) => m.id === msg.id)) return;
    const next = mergeChatMessages(chatMessagesRef.current, [msg]);
    chatMessagesRef.current = next;
    setChatMessages(next);
    if (activeTabRef.current !== "chat") {
      setUnreadChat((n) => n + 1);
    }
  }, []);

  const acceptIncomingChatHistory = useCallback((rawList: unknown) => {
    if (!Array.isArray(rawList)) return;
    const valid: ChatMessage[] = [];
    for (const item of rawList) {
      const m = sanitizeChatMessage(item);
      if (m) valid.push(m);
    }
    if (valid.length === 0) return;
    const next = mergeChatMessages(chatMessagesRef.current, valid);
    chatMessagesRef.current = next;
    setChatMessages(next);
  }, []);

  const refreshDevices = useCallback(async () => {
    if (isMock) return;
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
  }, [isMock, sinkSupported]);

  // Apply volume, local mute, deafen mute/unsubscribe, and sinkId whenever those change.
  useEffect(() => {
    syncRemoteAudioRef.current?.();
  }, [volumes, localMuted, deafened, selectedOutput, sinkSupported]);

  // Mock mode cross-tab sync bridge via BroadcastChannel (for local side-by-side testing).
  useEffect(() => {
    if (!isMock || typeof BroadcastChannel === "undefined") return;
    const channelName = isPlanRoom
      ? `ts-plan-room-mock:${session.code}`
      : `ts-debrief-mock:${session.code}`;
    const channel = new BroadcastChannel(channelName);
    const tabId = Math.random().toString(36).slice(2);

    if (isPlanRoom) {
      const peers = new Map<string, { identity: string; isHost: boolean }>();
      peers.set(session.identity, {
        identity: session.identity,
        isHost: session.isHost,
      });
      const emitRoster = () => {
        onParticipantsRosterChangeRef.current?.(Array.from(peers.values()));
      };
      type MockPlanWireMsg =
        | {
            tabId: string;
            kind: "plan-sync";
            packet: PlanSyncPacket;
            senderIdentity: string;
            senderName: string;
          }
        | {
            tabId: string;
            kind: "chat";
            packet: ChatWirePacket;
          }
        | {
            tabId: string;
            kind: "hello" | "hello-ack" | "bye";
            senderIdentity: string;
            isHost: boolean;
          };

      const postPlanSync = (packet: PlanSyncPacket) => {
        const msg: MockPlanWireMsg = {
          tabId,
          kind: "plan-sync",
          packet,
          senderIdentity: session.identity,
          senderName: session.isCreator ? "Galaxy" : "Guest",
        };
        channel.postMessage(msg);
      };

      const planSender: PlanSyncSender = {
        sendPacket: (packet) => postPlanSync(packet),
        requestSync: () => postPlanSync({ type: "plan-request" }),
      };
      chatPublishRef.current = (packet) => {
        channel.postMessage({
          tabId,
          kind: "chat",
          packet,
        } satisfies MockPlanWireMsg);
      };

      channel.onmessage = (ev: MessageEvent<MockPlanWireMsg>) => {
        const msg = ev.data;
        if (!msg || msg.tabId === tabId) return;
        if (msg.kind === "hello" || msg.kind === "hello-ack") {
          peers.set(msg.senderIdentity, {
            identity: msg.senderIdentity,
            isHost: msg.isHost,
          });
          emitRoster();
          if (msg.kind === "hello") {
            channel.postMessage({
              tabId,
              kind: "hello-ack",
              senderIdentity: session.identity,
              isHost: session.isHost,
            } satisfies MockPlanWireMsg);
          }
          return;
        }
        if (msg.kind === "bye") {
          peers.delete(msg.senderIdentity);
          emitRoster();
          onRemoteParticipantLeftRef.current?.(msg.senderIdentity);
          return;
        }
        if (msg.kind === "chat" && msg.packet) {
          if (msg.packet.type === "chat-msg") {
            const parsed = sanitizeChatMessage(msg.packet.msg);
            if (parsed) acceptIncomingChatMessage(parsed);
          } else if (msg.packet.type === "chat-history-req") {
            if (session.isHost && chatMessagesRef.current.length > 0) {
              chatPublishRef.current?.({
                type: "chat-history",
                messages: chatMessagesRef.current.slice(-CHAT_HISTORY_LIMIT),
              });
            }
          } else if (msg.packet.type === "chat-history") {
            acceptIncomingChatHistory(msg.packet.messages);
          }
          return;
        }
        if (msg.kind === "plan-sync" && msg.packet) {
          onReceivePlanPacketRef.current?.(
            msg.packet,
            msg.senderIdentity ?? "mock",
            msg.senderName ?? "Mock",
          );
        }
      };

      emitRoster();
      onPlanSenderReadyRef.current?.(planSender);
      channel.postMessage({
        tabId,
        kind: "hello",
        senderIdentity: session.identity,
        isHost: session.isHost,
      } satisfies MockPlanWireMsg);
      planSender.requestSync();
      chatPublishRef.current({ type: "chat-history-req" });

      const onBeforeUnload = () => {
        channel.postMessage({
          tabId,
          kind: "bye",
          senderIdentity: session.identity,
          isHost: session.isHost,
        } satisfies MockPlanWireMsg);
      };
      window.addEventListener("beforeunload", onBeforeUnload);

      return () => {
        window.removeEventListener("beforeunload", onBeforeUnload);
        onBeforeUnload();
        chatPublishRef.current = null;
        onPlanSenderReadyRef.current?.(null);
        channel.close();
      };
    }

    type MockWireMsg =
      | {
          tabId: string;
          kind: "sync";
          packet: DebriefSyncPacket;
          senderIdentity: string;
          senderName: string;
          canDrive: boolean;
        }
      | {
          tabId: string;
          kind: "chat";
          packet: ChatWirePacket;
        }
      | {
          tabId: string;
          kind: "presenter";
          target: { identity: string; name: string };
          present: boolean;
        }
      | {
          tabId: string;
          kind: "host-presence";
          senderIdentity: string;
          present: boolean;
        };

    const postSync = (packet: DebriefSyncPacket) => {
      const msg: MockWireMsg = {
        tabId,
        kind: "sync",
        packet,
        senderIdentity: session.identity,
        senderName: session.isHost ? MOCK_HOST_NAME : MOCK_GUEST_NAME,
        canDrive: session.isHost || isPresenterRef.current,
      };
      channel.postMessage(msg);
    };

    const sender: DebriefSyncSender = {
      sendState: (state) => postSync({ type: "sync-state", state }),
      sendCamera: (camera) => postSync({ type: "sync-camera", camera }),
      sendPointer: (pointer) => postSync({ type: "sync-pointer", pointer }),
      requestSync: () => postSync({ type: "sync-request" }),
    };
    chatPublishRef.current = (packet) => {
      channel.postMessage({
        tabId,
        kind: "chat",
        packet,
      } satisfies MockWireMsg);
    };

    // Remote identities that may drive (host tab, presenter tab).
    const drivers = new Set<string>();
    const applyPresenter = (
      target: { identity: string; name: string },
      present: boolean,
    ) => {
      const isLocal = target.identity === session.identity;
      setParticipants((prev) =>
        prev.map((p) => ({
          ...p,
          isPresenter: present && p.identity === target.identity,
        })),
      );
      if (!isLocal) {
        if (present) drivers.add(target.identity);
        else drivers.delete(target.identity);
        onPresentHostsChangeRef.current?.(new Set(drivers));
      }
      const presenter: DebriefPresenter = { ...target, isLocal };
      if (present) {
        onPresenterGrantedRef.current?.(presenter);
        if (!isLocal) sender.requestSync();
      } else {
        onPresenterRevokedRef.current?.(presenter);
      }
    };
    mockSetPresenterRef.current = (target, present) => {
      channel.postMessage({
        tabId,
        kind: "presenter",
        target,
        present,
      } satisfies MockWireMsg);
      applyPresenter(target, present);
    };

    channel.onmessage = (ev: MessageEvent<MockWireMsg>) => {
      const msg = ev.data;
      if (!msg || msg.tabId === tabId) return;
      if (msg.kind === "presenter") {
        applyPresenter(msg.target, msg.present);
        return;
      }
      if (msg.kind === "host-presence") {
        const id = msg.senderIdentity || MOCK_HOST_ID;
        if (msg.present) drivers.add(id);
        else drivers.delete(id);
        onPresentHostsChangeRef.current?.(new Set(drivers));
        return;
      }
      if (msg.kind === "chat" && msg.packet) {
        if (msg.packet.type === "chat-msg") {
          const parsed = sanitizeChatMessage(msg.packet.msg);
          if (parsed) acceptIncomingChatMessage(parsed);
        } else if (msg.packet.type === "chat-history-req") {
          if (session.isHost && chatMessagesRef.current.length > 0) {
            chatPublishRef.current?.({
              type: "chat-history",
              messages: chatMessagesRef.current.slice(-CHAT_HISTORY_LIMIT),
            });
          }
        } else if (msg.packet.type === "chat-history") {
          acceptIncomingChatHistory(msg.packet.messages);
        }
        return;
      }
      if (msg.kind === "sync" && msg.packet && typeof msg.packet.type === "string") {
        if (msg.packet.type !== "sync-request") {
          if (msg.canDrive !== true) return;
          drivers.add(msg.senderIdentity);
        }
        onReceiveSyncPacketRef.current?.(
          msg.packet,
          msg.senderIdentity ?? "mock",
          msg.senderName ?? "Mock",
        );
      }
    };

    onSyncSenderReadyRef.current?.(sender);
    if (session.isHost) {
      channel.postMessage({
        tabId,
        kind: "host-presence",
        senderIdentity: session.identity,
        present: true,
      } satisfies MockWireMsg);
    }
    sender.requestSync();
    chatPublishRef.current({ type: "chat-history-req" });

    const onBeforeUnload = () => {
      if (session.isHost || isPresenterRef.current) {
        channel.postMessage({
          tabId,
          kind: "host-presence",
          senderIdentity: session.identity,
          present: false,
        } satisfies MockWireMsg);
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      mockSetPresenterRef.current = null;
      if (session.isHost || isPresenterRef.current) {
        channel.postMessage({
          tabId,
          kind: "host-presence",
          senderIdentity: session.identity,
          present: false,
        } satisfies MockWireMsg);
      }
      chatPublishRef.current = null;
      onSyncSenderReadyRef.current?.(null);
      channel.close();
    };
  }, [
    isMock,
    isPlanRoom,
    session.code,
    session.identity,
    session.isHost,
    session.isCreator,
    acceptIncomingChatMessage,
    acceptIncomingChatHistory,
  ]);

  useEffect(() => {
    if (isMock) return;
    let cancelled = false;
    intentionalLeaveRef.current = false;
    const audioEls = audioElsRef.current;
    let guestAloneTimer: number | null = null;
    const clearGuestTimer = () => {
      if (guestAloneTimer !== null) {
        window.clearTimeout(guestAloneTimer);
        guestAloneTimer = null;
      }
    };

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

    let localSpeaking = false;
    let localAnalyserActive = false;
    let observedAudioTrack: LocalAudioTrack | null = null;
    let observedMediaTrack: MediaStreamTrack | null = null;
    let audioCtx: AudioContext | null = null;
    let mediaSource: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let vadBuffer: Float32Array<ArrayBuffer> | null = null;
    let vadTimer: number | null = null;
    let lastVoiceAt = 0;
    let prevHostsKey: string | null = null;
    let prevRosterKey: string | null = null;
    const planAssembler = new PlanChunkAssembler();

    const syncSnapshot = () => {
      if (cancelled) return;
      const localSpeakingOverride =
        localAnalyserActive && audioCtx?.state === "running"
          ? localSpeaking
          : undefined;
      const list: ParticipantView[] = [
        toView(
          room.localParticipant,
          deafenedRef.current,
          localSpeakingOverride,
        ),
        ...Array.from(room.remoteParticipants.values()).map((p) =>
          toView(p, remoteDeafenedRef.current.has(p.identity)),
        ),
      ];
      list.sort(compareParticipants);
      setParticipants(list);
      const localView = list.find((p) => p.isLocal);
      if (localView) {
        setHardMuted(localView.hardMuted);
        setMicMuted(localView.isMicMuted || localView.hardMuted);
      }
      if (isPlanRoom) {
        const roster = list.map((p) => ({
          identity: p.identity,
          isHost: p.isHost,
        }));
        const rosterKey = roster
          .map((r) => `${r.identity}:${r.isHost ? 1 : 0}`)
          .sort()
          .join(",");
        if (rosterKey !== prevRosterKey) {
          prevRosterKey = rosterKey;
          onParticipantsRosterChangeRef.current?.(roster);
        }
      }
      const presentHosts = new Set<string>();
      for (const p of room.remoteParticipants.values()) {
        if (canDriveSync(parseMeta(p.metadata))) {
          presentHosts.add(p.identity);
        }
      }
      const hostsKey = Array.from(presentHosts).sort().join(",");
      if (hostsKey !== prevHostsKey) {
        prevHostsKey = hostsKey;
        onPresentHostsChangeRef.current?.(presentHosts);
      }

      // Guests can stay in voice only while at least one Discord member is present (60s grace window).
      if (
        session.identity.startsWith("guest:") &&
        room.state === ConnectionState.Connected
      ) {
        const discordMembers = Array.from(room.remoteParticipants.values()).filter(
          (p) => p.identity.startsWith("discord:"),
        ).length;
        if (discordMembers === 0) {
          if (guestAloneTimer === null) {
            guestAloneTimer = window.setTimeout(() => {
              guestAloneTimer = null;
              if (cancelled || intentionalLeaveRef.current) return;
              intentionalLeaveRef.current = true;
              room.disconnect(true).catch(() => {});
              onLeaveRef.current(t(`${noticePrefix}.notice.noMembers`));
            }, 60_000);
          }
        } else {
          clearGuestTimer();
        }
      } else {
        clearGuestTimer();
      }
    };

    const attachAudio = (
      track: RemoteAudioTrack,
      participant: RemoteParticipant,
    ) => {
      if (
        deafenedRef.current ||
        Boolean(localMutedRef.current[participant.identity])
      ) {
        return;
      }
      const key = `${participant.identity}:${track.sid}`;
      if (audioElsRef.current.has(key)) return;
      const el = track.attach() as HTMLAudioElement;
      el.autoplay = true;
      const vol = volumesRef.current[participant.identity] ?? 1;
      el.volume = vol;
      el.muted = vol === 0;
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

    const syncRemoteAudio = () => {
      if (cancelled) return;
      for (const p of room.remoteParticipants.values()) {
        const shouldMute =
          deafenedRef.current || Boolean(localMutedRef.current[p.identity]);
        for (const pub of p.audioTrackPublications.values()) {
          if (pub.kind !== Track.Kind.Audio) continue;
          const sid = pub.trackSid ?? pub.track?.sid;
          if (shouldMute) {
            detachAllForTrack(sid, p.identity);
            if (pub.isDesired) {
              pub.setSubscribed(false);
            }
          } else {
            if (!pub.isDesired) {
              pub.setSubscribed(true);
            }
            if (pub.track) {
              attachAudio(pub.track as RemoteAudioTrack, p);
            }
          }
        }
      }
      for (const [k, entry] of audioElsRef.current.entries()) {
        const shouldMute =
          deafenedRef.current || Boolean(localMutedRef.current[entry.identity]);
        if (shouldMute) {
          entry.track.detach(entry.el);
          entry.el.remove();
          audioElsRef.current.delete(k);
          continue;
        }
        const vol = volumesRef.current[entry.identity] ?? 1;
        entry.el.volume = vol;
        entry.el.muted = vol === 0;
        if (
          sinkSupported &&
          selectedOutputRef.current &&
          typeof (
            entry.el as HTMLAudioElement & {
              setSinkId?: (id: string) => Promise<void>;
            }
          ).setSinkId === "function"
        ) {
          (
            entry.el as HTMLAudioElement & {
              setSinkId: (id: string) => Promise<void>;
            }
          )
            .setSinkId(selectedOutputRef.current)
            .catch(() => {});
        }
      }
    };
    syncRemoteAudioRef.current = syncRemoteAudio;

    const handleLocalTrackRestarted = () => {
      syncLocalVad();
    };

    const teardownLocalVad = (resetSpeaking = true) => {
      if (vadTimer !== null) {
        window.clearInterval(vadTimer);
        vadTimer = null;
      }
      if (observedAudioTrack) {
        observedAudioTrack.off(TrackEvent.Restarted, handleLocalTrackRestarted);
        observedAudioTrack = null;
      }
      observedMediaTrack = null;
      try {
        mediaSource?.disconnect();
      } catch {
        // ignore disconnect errors on teardown
      }
      try {
        analyser?.disconnect();
      } catch {
        // ignore disconnect errors on teardown
      }
      mediaSource = null;
      analyser = null;
      vadBuffer = null;
      localAnalyserActive = false;
      if (audioCtx) {
        const ctxToClose = audioCtx;
        audioCtx = null;
        ctxToClose.close().catch(() => {});
      }
      if (resetSpeaking && localSpeaking) {
        localSpeaking = false;
      }
    };

    const pollLocalVad = () => {
      if (cancelled || !analyser || !vadBuffer || !observedMediaTrack) return;
      if (audioCtx?.state === "suspended") {
        audioCtx.resume().catch(() => {});
        return;
      }
      const pub = room.localParticipant.getTrackPublication(
        Track.Source.Microphone,
      );
      if (
        !pub ||
        pub.isMuted ||
        observedMediaTrack.readyState !== "live" ||
        deafenedRef.current
      ) {
        if (localSpeaking) {
          localSpeaking = false;
          syncSnapshot();
        }
        return;
      }
      analyser.getFloatTimeDomainData(vadBuffer);
      let sumSq = 0;
      for (let i = 0; i < vadBuffer.length; i++) {
        const sample = vadBuffer[i];
        sumSq += sample * sample;
      }
      const rms = Math.sqrt(sumSq / vadBuffer.length);
      const now = performance.now();
      let nextSpeaking = localSpeaking;
      if (rms >= LOCAL_VAD_START_RMS) {
        lastVoiceAt = now;
        nextSpeaking = true;
      } else if (localSpeaking) {
        if (rms >= LOCAL_VAD_STOP_RMS) {
          lastVoiceAt = now;
        } else if (now - lastVoiceAt >= LOCAL_VAD_HOLD_MS) {
          nextSpeaking = false;
        }
      }
      if (nextSpeaking !== localSpeaking) {
        localSpeaking = nextSpeaking;
        syncSnapshot();
      }
    };

    function syncLocalVad() {
      if (cancelled) return;
      const pub = room.localParticipant.getTrackPublication(
        Track.Source.Microphone,
      );
      const track = pub?.audioTrack as LocalAudioTrack | undefined;
      const mst = track?.mediaStreamTrack;
      if (
        !pub ||
        pub.isMuted ||
        !track ||
        !mst ||
        mst.readyState !== "live" ||
        deafenedRef.current
      ) {
        const wasSpeaking = localSpeaking;
        teardownLocalVad(true);
        if (wasSpeaking) syncSnapshot();
        return;
      }
      if (
        observedAudioTrack === track &&
        observedMediaTrack === mst &&
        analyser &&
        audioCtx
      ) {
        if (audioCtx.state === "suspended") {
          audioCtx.resume().catch(() => {});
        }
        return;
      }
      teardownLocalVad(true);
      const AudioCtx =
        window.AudioContext ||
        (window as Window & { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const ctx = new AudioCtx();
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(new MediaStream([mst]));
        const node = ctx.createAnalyser();
        node.fftSize = 512;
        source.connect(node);
        const buf = new Float32Array(node.fftSize);
        audioCtx = ctx;
        mediaSource = source;
        analyser = node;
        vadBuffer = buf;
        observedAudioTrack = track;
        observedMediaTrack = mst;
        localAnalyserActive = true;
        track.on(TrackEvent.Restarted, handleLocalTrackRestarted);
        vadTimer = window.setInterval(pollLocalVad, LOCAL_VAD_INTERVAL_MS);
      } catch {
        teardownLocalVad(true);
      }
    }
    syncLocalVadRef.current = syncLocalVad;

    const handleLocalAudioChange = () => {
      syncLocalVad();
      syncSnapshot();
    };

    room
      .on(RoomEvent.ConnectionStateChanged, (state) => {
        if (!cancelled) setConnState(state);
      })
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (!cancelled) {
          setCanPlaybackAudio(room.canPlaybackAudio);
          syncLocalVad();
        }
      })
      .on(RoomEvent.ParticipantConnected, (p) => {
        if (deafenedRef.current) {
          publishDeafenState(room, true, [p.identity]);
        }
        syncSnapshot();
      })
      .on(RoomEvent.ParticipantDisconnected, (p) => {
        remoteDeafenedRef.current.delete(p.identity);
        onRemoteParticipantLeftRef.current?.(p.identity);
        for (const [k, entry] of audioElsRef.current.entries()) {
          if (entry.identity === p.identity) {
            entry.track.detach(entry.el);
            entry.el.remove();
            audioElsRef.current.delete(k);
          }
        }
        syncSnapshot();
      })
      .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
        if (topic === "debrief-state" && participant) {
          try {
            const msg = JSON.parse(new TextDecoder().decode(payload)) as {
              type?: unknown;
              deafened?: unknown;
            };
            if (msg.type === "deafen" && typeof msg.deafened === "boolean") {
              if (msg.deafened) remoteDeafenedRef.current.add(participant.identity);
              else remoteDeafenedRef.current.delete(participant.identity);
              syncSnapshot();
            }
          } catch {
            // ignore malformed data packets
          }
          return;
        }
        if (topic === PLAN_SYNC_TOPIC && participant && isPlanRoom) {
          try {
            const raw = new TextDecoder().decode(payload);
            const packet = planAssembler.accept(raw, participant.identity);
            if (packet) {
              onReceivePlanPacketRef.current?.(
                packet,
                participant.identity,
                participant.name || participant.identity,
              );
            }
          } catch {
            // ignore malformed plan-sync packets
          }
          return;
        }
        if (topic === CHAT_TOPIC && participant) {
          try {
            const packet = JSON.parse(
              new TextDecoder().decode(payload),
            ) as ChatWirePacket;
            if (!packet || typeof packet.type !== "string") return;
            if (packet.type === "chat-msg") {
              const parsed = sanitizeChatMessage(packet.msg, {
                identity: participant.identity,
                name: participant.name || participant.identity,
                isHost: parseMeta(participant.metadata).role === "host",
              });
              if (parsed) acceptIncomingChatMessage(parsed);
            } else if (packet.type === "chat-history-req") {
              if (chatMessagesRef.current.length === 0) return;
              const candidates: Participant[] = [
                room.localParticipant,
                ...Array.from(room.remoteParticipants.values()),
              ].filter((p) => p.identity !== participant.identity);
              candidates.sort((a, b) => {
                const aHost = parseMeta(a.metadata).role === "host";
                const bHost = parseMeta(b.metadata).role === "host";
                if (aHost !== bHost) return aHost ? -1 : 1;
                return a.identity.localeCompare(b.identity);
              });
              if (candidates[0]?.identity === room.localParticipant.identity) {
                chatPublishRef.current?.(
                  {
                    type: "chat-history",
                    messages: chatMessagesRef.current.slice(
                      -CHAT_HISTORY_LIMIT,
                    ),
                  },
                  [participant.identity],
                );
              }
            } else if (packet.type === "chat-history") {
              acceptIncomingChatHistory(packet.messages);
            }
          } catch {
            // ignore malformed chat packets
          }
          return;
        }
        if (topic === "debrief-sync" && participant && !isPlanRoom) {
          try {
            const packet = JSON.parse(
              new TextDecoder().decode(payload),
            ) as DebriefSyncPacket;
            if (!packet || typeof packet.type !== "string") return;
            // Security: only accept state/camera/pointer packets from a host
            // or the presenter. Anyone may ask for a snapshot (the page
            // answers only while it is driving).
            if (
              packet.type !== "sync-request" &&
              !canDriveSync(parseMeta(participant.metadata))
            ) {
              return;
            }
            onReceiveSyncPacketRef.current?.(
              packet,
              participant.identity,
              participant.name || participant.identity,
            );
          } catch {
            // ignore malformed sync packets
          }
        }
      })
      .on(RoomEvent.TrackPublished, (pub, participant) => {
        if (
          pub.kind === Track.Kind.Audio &&
          (deafenedRef.current ||
            Boolean(localMutedRef.current[participant.identity]))
        ) {
          if (pub.isDesired) pub.setSubscribed(false);
        }
      })
      .on(RoomEvent.TrackSubscribed, (track, pub, participant) => {
        if (track.kind === Track.Kind.Audio) {
          if (
            deafenedRef.current ||
            Boolean(localMutedRef.current[participant.identity])
          ) {
            detachAllForTrack(pub.trackSid ?? track.sid, participant.identity);
            if (pub.isDesired) pub.setSubscribed(false);
          } else {
            attachAudio(track as RemoteAudioTrack, participant);
          }
        }
        syncSnapshot();
      })
      .on(RoomEvent.Reconnected, () => {
        syncRemoteAudio();
        syncSnapshot();
      })
      .on(RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
        if (track.kind === Track.Kind.Audio) {
          detachAllForTrack(pub.trackSid ?? track.sid, participant.identity);
        }
        syncSnapshot();
      })
      .on(RoomEvent.TrackMuted, handleLocalAudioChange)
      .on(RoomEvent.TrackUnmuted, handleLocalAudioChange)
      .on(RoomEvent.LocalTrackPublished, handleLocalAudioChange)
      .on(RoomEvent.LocalTrackUnpublished, handleLocalAudioChange)
      .on(RoomEvent.ActiveDeviceChanged, () => {
        syncLocalVad();
      })
      .on(RoomEvent.ActiveSpeakersChanged, syncSnapshot)
      .on(RoomEvent.ParticipantMetadataChanged, (prevRaw, participant) => {
        syncSnapshot();
        // No previous metadata = the initial fill on join, not a role change.
        if (cancelled || isPlanRoom || !prevRaw) return;
        const was = parseMeta(prevRaw).presenter;
        const is = parseMeta(participant.metadata).presenter;
        if (was === is) return;
        const presenter: DebriefPresenter = {
          identity: participant.identity,
          name: participant.name || participant.identity,
          isLocal: participant.isLocal,
        };
        if (!is) {
          onPresenterRevokedRef.current?.(presenter);
          return;
        }
        onPresenterGrantedRef.current?.(presenter);
        // Their first sync packet can arrive before this role change does and
        // is dropped then, so ask for the current state.
        if (!participant.isLocal) {
          room.localParticipant
            .publishData(
              new TextEncoder().encode(JSON.stringify({ type: "sync-request" })),
              {
                reliable: true,
                topic: "debrief-sync",
                destinationIdentities: [participant.identity],
              },
            )
            .catch(() => {});
        }
      })
      .on(RoomEvent.ParticipantPermissionsChanged, (prev, participant) => {
        if (participant.isLocal) {
          const prevCanPub = prev?.canPublish ?? true;
          const nextCanPub = participant.permissions?.canPublish ?? true;
          if (!nextCanPub) {
            room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
          } else if (
            !prevCanPub &&
            !selfMutedRef.current &&
            !deafenedRef.current &&
            !pttSettingsRef.current.enabled
          ) {
            room.localParticipant.setMicrophoneEnabled(true).catch(() => {});
          }
          syncLocalVad();
        }
        syncSnapshot();
      })
      .on(RoomEvent.Disconnected, (reason) => {
        if (cancelled || intentionalLeaveRef.current) return;
        let msg: string | undefined;
        if (reason === DisconnectReason.PARTICIPANT_REMOVED) {
          msg = t(`${noticePrefix}.notice.kicked`);
        } else if (reason === DisconnectReason.ROOM_DELETED) {
          msg = t(`${noticePrefix}.notice.ended`);
        } else {
          msg = t(`${noticePrefix}.notice.disconnected`);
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

        if (isPlanRoom) {
          const planSender: PlanSyncSender = {
            sendPacket: (packet, reliable, destinationIdentities) => {
              const chunks = encodePlanPacketChunks(packet);
              for (const chunk of chunks) {
                room.localParticipant
                  .publishData(chunk, {
                    reliable,
                    topic: PLAN_SYNC_TOPIC,
                    ...(destinationIdentities ? { destinationIdentities } : {}),
                  })
                  .catch(() => {});
              }
            },
            requestSync: () => {
              const chunks = encodePlanPacketChunks({ type: "plan-request" });
              for (const chunk of chunks) {
                room.localParticipant
                  .publishData(chunk, {
                    reliable: true,
                    topic: PLAN_SYNC_TOPIC,
                  })
                  .catch(() => {});
              }
            },
          };
          onPlanSenderReadyRef.current?.(planSender);
          planSender.requestSync();
        } else {
          const encoder = new TextEncoder();
          const sendPacket = (
            packet: DebriefSyncPacket,
            reliable: boolean,
            destinationIdentities?: string[],
          ) => {
            room.localParticipant
              .publishData(encoder.encode(JSON.stringify(packet)), {
                reliable,
                topic: "debrief-sync",
                ...(destinationIdentities ? { destinationIdentities } : {}),
              })
              .catch(() => {});
          };
          const sender: DebriefSyncSender = {
            sendState: (state, destinationIdentities) =>
              sendPacket({ type: "sync-state", state }, true, destinationIdentities),
            sendCamera: (camera, reliable) =>
              sendPacket({ type: "sync-camera", camera }, reliable),
            sendPointer: (pointer, reliable) =>
              sendPacket({ type: "sync-pointer", pointer }, reliable),
            requestSync: (destinationIdentities) =>
              sendPacket({ type: "sync-request" }, true, destinationIdentities),
          };
          onSyncSenderReadyRef.current?.(sender);
          sender.requestSync();
        }

        const chatEncoder = new TextEncoder();
        chatPublishRef.current = (packet, destinationIdentities) => {
          room.localParticipant
            .publishData(chatEncoder.encode(JSON.stringify(packet)), {
              reliable: true,
              topic: CHAT_TOPIC,
              ...(destinationIdentities ? { destinationIdentities } : {}),
            })
            .catch(() => {});
        };
        chatPublishRef.current({ type: "chat-history-req" });

        await room.startAudio().catch(() => {});
        if (!cancelled) {
          setCanPlaybackAudio(room.canPlaybackAudio);
        }

        // Sync remote audio subscriptions / attachments cleanly on connect.
        syncRemoteAudio();

        const localCanPublish =
          room.localParticipant.permissions?.canPublish !== false &&
          !session.hardMuted;
        if (localCanPublish) {
          try {
            await room.localParticipant.setMicrophoneEnabled(true);
            if (
              !cancelled &&
              pttSettingsRef.current.enabled &&
              !pttActiveRef.current
            ) {
              await room.localParticipant.setMicrophoneEnabled(false);
            }
            if (!cancelled) setMicError(false);
          } catch {
            if (!cancelled) setMicError(true);
          }
        }
        syncLocalVad();
        syncSnapshot();
        await refreshDevices();
      } catch (e) {
        if (!cancelled) {
          const msg = e instanceof Error ? e.message : t(`${noticePrefix}.notice.failed`);
          onLeaveRef.current(msg);
        }
      }
    })();

    return () => {
      cancelled = true;
      clearGuestTimer();
      planAssembler.clear();
      chatPublishRef.current = null;
      syncRemoteAudioRef.current = null;
      syncLocalVadRef.current = null;
      teardownLocalVad(false);
      onSyncSenderReadyRef.current?.(null);
      onPlanSenderReadyRef.current?.(null);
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
  }, [isMock, session.url, session.token, session.hardMuted]);

  const startPtt = useCallback(() => {
    if (
      !pttSettingsRef.current.enabled ||
      hardMutedRef.current ||
      deafenedRef.current
    ) {
      return;
    }
    if (pttReleaseTimerRef.current !== null) {
      window.clearTimeout(pttReleaseTimerRef.current);
      pttReleaseTimerRef.current = null;
    }
    if (pttActiveRef.current) return;
    pttActiveRef.current = true;
    setPttActive(true);
    selfMutedRef.current = false;
    if (isMock) {
      setMicMuted(false);
      setParticipants((prev) =>
        prev.map((p) =>
          p.isLocal ? { ...p, isMicMuted: false, isSpeaking: true } : p,
        ),
      );
      return;
    }
    const room = roomRef.current;
    if (!room) return;
    room.localParticipant
      .setMicrophoneEnabled(true)
      .then(() => {
        setMicMuted(false);
        setMicError(false);
        syncLocalVadRef.current?.();
      })
      .catch(() => {
        setMicError(true);
      });
  }, [isMock]);

  const stopPttImmediate = useCallback(() => {
    if (pttReleaseTimerRef.current !== null) {
      window.clearTimeout(pttReleaseTimerRef.current);
      pttReleaseTimerRef.current = null;
    }
    pttActiveRef.current = false;
    setPttActive(false);
    selfMutedRef.current = true;
    if (isMock) {
      setMicMuted(true);
      setParticipants((prev) =>
        prev.map((p) =>
          p.isLocal ? { ...p, isMicMuted: true, isSpeaking: false } : p,
        ),
      );
      return;
    }
    const room = roomRef.current;
    if (room) {
      room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
    }
    setMicMuted(true);
    syncLocalVadRef.current?.();
  }, [isMock]);

  const schedulePttStop = useCallback(() => {
    if (!pttActiveRef.current) return;
    if (pttReleaseTimerRef.current !== null) {
      window.clearTimeout(pttReleaseTimerRef.current);
    }
    pttReleaseTimerRef.current = window.setTimeout(() => {
      pttReleaseTimerRef.current = null;
      stopPttImmediate();
    }, PTT_RELEASE_TAIL_MS);
  }, [stopPttImmediate]);

  useEffect(() => {
    if (!capturingPttKey) return;
    const onCaptureKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setCapturingPttKey(false);
        return;
      }
      const next: PttSettings = {
        ...pttSettingsRef.current,
        keyCode: e.code,
      };
      pttSettingsRef.current = next;
      setPttSettings(next);
      savePttSettings(session.identity, next);
      setCapturingPttKey(false);
    };
    window.addEventListener("keydown", onCaptureKey, true);
    return () => window.removeEventListener("keydown", onCaptureKey, true);
  }, [capturingPttKey, session.identity]);

  useEffect(() => {
    if (!pttSettings.enabled || capturingPttKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== pttSettingsRef.current.keyCode || e.repeat) return;
      if (isEditableTarget(e.target) && !isNonTypingKeyCode(e.code)) return;
      if (e.code === "Space") e.preventDefault();
      startPtt();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== pttSettingsRef.current.keyCode) return;
      schedulePttStop();
    };
    const onBlur = () => {
      stopPttImmediate();
    };
    const onVisibilityChange = () => {
      if (document.hidden) stopPttImmediate();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [
    pttSettings.enabled,
    capturingPttKey,
    startPtt,
    schedulePttStop,
    stopPttImmediate,
  ]);

  useEffect(() => {
    return () => {
      if (pttReleaseTimerRef.current !== null) {
        window.clearTimeout(pttReleaseTimerRef.current);
        pttReleaseTimerRef.current = null;
      }
    };
  }, []);

  async function enablePttMode() {
    const next: PttSettings = {
      ...pttSettingsRef.current,
      enabled: true,
      warningSeen: true,
    };
    pttSettingsRef.current = next;
    setPttSettings(next);
    savePttSettings(session.identity, next);
    setPttWarningPending(false);
    stopPttImmediate();
  }

  function handleSelectPttMode() {
    if (pttSettings.enabled) return;
    if (!pttSettings.warningSeen) {
      setPttWarningPending(true);
      return;
    }
    void enablePttMode();
  }

  async function handleSelectOpenMicMode() {
    setPttWarningPending(false);
    setCapturingPttKey(false);
    if (pttReleaseTimerRef.current !== null) {
      window.clearTimeout(pttReleaseTimerRef.current);
      pttReleaseTimerRef.current = null;
    }
    pttActiveRef.current = false;
    setPttActive(false);
    const next: PttSettings = {
      ...pttSettingsRef.current,
      enabled: false,
    };
    pttSettingsRef.current = next;
    setPttSettings(next);
    savePttSettings(session.identity, next);
    selfMutedRef.current = false;
    if (hardMutedRef.current || deafenedRef.current) return;
    if (isMock) {
      setMicMuted(false);
      setParticipants((prev) =>
        prev.map((p) => (p.isLocal ? { ...p, isMicMuted: false } : p)),
      );
      return;
    }
    const room = roomRef.current;
    if (!room) return;
    try {
      await room.localParticipant.setMicrophoneEnabled(true);
      setMicMuted(false);
      setMicError(false);
      syncLocalVadRef.current?.();
    } catch {
      setMicError(true);
    }
  }

  function handleSendChat(e: FormEvent) {
    e.preventDefault();
    const text = chatDraft.trim().slice(0, CHAT_MAX_LEN);
    if (!text) return;
    const localView = participants.find((p) => p.isLocal);
    const localName =
      localView?.name || roomRef.current?.localParticipant.name || session.identity;
    const msg: ChatMessage = {
      id: `${session.identity}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
      senderIdentity: session.identity,
      senderName: localName,
      senderIsHost: session.isHost,
      text,
      sentAt: Date.now(),
    };
    const next = mergeChatMessages(chatMessagesRef.current, [msg]);
    chatMessagesRef.current = next;
    setChatMessages(next);
    setChatDraft("");
    chatPublishRef.current?.({ type: "chat-msg", msg });
  }

  async function toggleMic() {
    if (hardMuted || pttSettingsRef.current.enabled) return;
    const nextMuted = !micMuted;
    selfMutedRef.current = nextMuted;
    if (isMock) {
      setMicMuted(nextMuted);
      const nextDeafened = deafened && !nextMuted ? false : deafened;
      if (nextDeafened !== deafened) setDeafened(nextDeafened);
      setParticipants((prev) =>
        prev.map((p) =>
          p.isLocal
            ? { ...p, isMicMuted: nextMuted, isDeafened: nextDeafened }
            : p,
        ),
      );
      return;
    }
    const room = roomRef.current;
    if (!room) return;
    try {
      const clearingDeafen = deafened && !nextMuted;
      if (clearingDeafen) {
        deafenedRef.current = false;
        syncRemoteAudioRef.current?.();
        setDeafened(false);
        publishDeafenState(room, false);
      }
      await room.localParticipant.setMicrophoneEnabled(!nextMuted);
      setMicMuted(nextMuted);
      setMicError(false);
      if (clearingDeafen) {
        setParticipants((prev) =>
          prev.map((p) => (p.isLocal ? { ...p, isDeafened: false } : p)),
        );
      }
    } catch {
      setMicError(true);
    }
  }

  async function toggleDeafen() {
    const nextDeafened = !deafened;
    if (isMock) {
      setDeafened(nextDeafened);
      if (nextDeafened) {
        if (!micMuted) setMicMuted(true);
        setParticipants((prev) =>
          prev.map((p) =>
            p.isLocal ? { ...p, isMicMuted: true, isDeafened: true } : p,
          ),
        );
      } else {
        const nextMicMuted = selfMutedRef.current || hardMuted;
        setMicMuted(nextMicMuted);
        setParticipants((prev) =>
          prev.map((p) =>
            p.isLocal
              ? { ...p, isMicMuted: nextMicMuted, isDeafened: false }
              : p,
          ),
        );
      }
      return;
    }
    const room = roomRef.current;
    if (!room) return;
    deafenedRef.current = nextDeafened;
    syncRemoteAudioRef.current?.();
    setDeafened(nextDeafened);
    publishDeafenState(room, nextDeafened);
    setParticipants((prev) =>
      prev.map((p) =>
        p.isLocal
          ? {
              ...p,
              isDeafened: nextDeafened,
              isSpeaking: nextDeafened ? false : p.isSpeaking,
            }
          : p,
      ),
    );
    if (nextDeafened) {
      if (pttActiveRef.current) stopPttImmediate();
      if (!micMuted) {
        await room.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        setMicMuted(true);
      }
    } else {
      if (!selfMutedRef.current && !hardMuted && !pttSettingsRef.current.enabled) {
        await room.localParticipant.setMicrophoneEnabled(true).catch(() => {});
        setMicMuted(false);
      }
    }
    syncLocalVadRef.current?.();
  }

  async function handleEnableAudio() {
    const room = roomRef.current;
    if (!room) return;
    await room.startAudio().catch(() => {});
    setCanPlaybackAudio(room.canPlaybackAudio);
    syncLocalVadRef.current?.();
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
      if (isPlanRoom) {
        await moderatePlanRoom(session.code, "end");
      } else {
        await moderateDebrief("end");
      }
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
    if (isMock) {
      if (action === "kick") {
        setParticipants((prev) =>
          prev.filter((p) => p.identity !== targetIdentity),
        );
      } else {
        const nextHardMuted = action === "mute";
        setParticipants((prev) =>
          prev.map((p) =>
            p.identity === targetIdentity
              ? {
                  ...p,
                  hardMuted: nextHardMuted,
                  isSpeaking: nextHardMuted ? false : p.isSpeaking,
                }
              : p,
          ),
        );
      }
      return;
    }
    setBusyIdentity(targetIdentity);
    try {
      if (isPlanRoom) {
        await moderatePlanRoom(session.code, action, targetIdentity);
      } else {
        await moderateDebrief(action, targetIdentity);
      }
    } catch {
      // ignore
    } finally {
      setBusyIdentity(null);
    }
  }

  async function handleSetPresenter(
    target: { identity: string; name: string },
    present: boolean,
  ) {
    if (!session.isHost || isPlanRoom || busyIdentity) return;
    // Stop driving before the role changes hands, so a heartbeat already on
    // its way can't take the replay back from the new presenter.
    if (present) onPresenterHandover?.("assigning", target);
    if (isMock) {
      mockSetPresenterRef.current?.(target, present);
      if (!present) onPresenterHandover?.("removed", target);
      return;
    }
    setBusyIdentity(target.identity);
    try {
      await moderateDebrief(present ? "present" : "unpresent", target.identity);
      if (!present) onPresenterHandoverRef.current?.("removed", target);
    } catch {
      onPresenterHandoverRef.current?.(
        present ? "assign-failed" : "remove-failed",
        target,
      );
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
    if (clamped > 0 && localMuted[identity]) {
      setLocalMuted((prev) => ({ ...prev, [identity]: false }));
    }
  }

  function toggleLocalMute(identity: string) {
    const nextMuted = !localMuted[identity];
    setLocalMuted((prev) => ({ ...prev, [identity]: nextMuted }));
    if (!nextMuted && (volumes[identity] ?? 1) === 0) {
      setVolumes((prev) => {
        const next = { ...prev, [identity]: 1 };
        saveVolumes(next);
        return next;
      });
    }
  }

  async function handleDeviceChange(
    kind: "audioinput" | "audiooutput",
    deviceId: string,
  ) {
    if (kind === "audioinput") setSelectedInput(deviceId);
    else setSelectedOutput(deviceId);
    if (isMock) return;
    const room = roomRef.current;
    if (!room) return;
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
            {isPlanRoom ? t("planRoom.panel.title") : t("debrief.panel.title")}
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

      {/* Voice / Chat tab bar */}
      <div className="grid grid-cols-2 border-b border-[#2e3439] bg-[#14181a]/50 shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab("voice")}
          className={`h-[34px] text-[12px] font-medium transition-colors border-b-2 ${
            activeTab === "voice"
              ? "border-[#f4db50] text-white bg-[#202427]/60"
              : "border-transparent text-white/55 hover:text-white/85"
          }`}
        >
          {t("debrief.tabs.voice")}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("chat")}
          className={`h-[34px] text-[12px] font-medium transition-colors border-b-2 flex items-center justify-center gap-1.5 ${
            activeTab === "chat"
              ? "border-[#f4db50] text-white bg-[#202427]/60"
              : "border-transparent text-white/55 hover:text-white/85"
          }`}
        >
          <span>{t("debrief.tabs.chat")}</span>
          {unreadChat > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#f4db50] text-[#202427] text-[10px] leading-none font-semibold font-mono">
              {unreadChat > 99 ? "99+" : unreadChat}
            </span>
          )}
        </button>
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

      {activeTab === "voice" ? (
        /* Participant list */
        <div className="flex-1 min-h-0 overflow-y-auto ts-thin-scrollbar p-2 flex flex-col gap-1">
        {participants.map((p) => {
          const vol = volumes[p.identity] ?? 1;
          const isLocallyMuted = !p.isLocal && Boolean(localMuted[p.identity]);
          const displayVol = isLocallyMuted ? 0 : vol;
          const isExpanded = expandedUser === p.identity;
          const isBusy = busyIdentity === p.identity;
          const pColor = isPlanRoom ? participantColor(p.identity) : null;
          return (
            <div
              key={p.identity}
              className={`rounded-[8px] px-2.5 py-2 transition-colors ${
                p.isSpeaking
                  ? "bg-[#4ade80]/10 ring-1 ring-[#4ade80]/50"
                  : isExpanded
                    ? "bg-[#2e3439]/45"
                    : "hover:bg-[#2e3439]/50"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {/* Avatar with speaking / participant-color ring */}
                <button
                  type="button"
                  onClick={() =>
                    !p.isLocal &&
                    setExpandedUser((cur) =>
                      cur === p.identity ? null : p.identity,
                    )
                  }
                  disabled={p.isLocal}
                  style={
                    pColor
                      ? {
                          boxShadow: p.isSpeaking
                            ? `0 0 0 2px ${pColor}, 0 0 10px ${pColor}`
                            : `0 0 0 2px ${pColor}`,
                        }
                      : undefined
                  }
                  className={`relative w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold transition-shadow ${
                    pColor
                      ? ""
                      : p.isSpeaking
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
                  {p.isPresenter && !p.isHost && (
                    <div className="text-[10px] leading-[13px] text-[#f4db50]">
                      {t("debrief.panel.presenterBadge")}
                    </div>
                  )}
                </button>

                {/* Talking / muted / deafened status icons */}
                <div className="flex items-center gap-0.5 shrink-0">
                  {p.hardMuted ? (
                    <span
                      title={t("debrief.panel.hardMutedBadge")}
                      className="w-6 h-6 rounded-[4px] bg-[#f26f63]/15 text-[#f26f63] flex items-center justify-center"
                    >
                      <MicOffIcon className="w-3.5 h-3.5" />
                    </span>
                  ) : p.isMicMuted || p.isDeafened ? (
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
                  ) : null}
                  {p.isDeafened && (
                    <span
                      title={t("debrief.panel.deafened")}
                      className="w-6 h-6 rounded-[4px] text-white/40 flex items-center justify-center"
                    >
                      <HeadphonesOffIcon className="w-3.5 h-3.5" />
                    </span>
                  )}
                  {isLocallyMuted && (
                    <span
                      title={t("debrief.panel.localMutedBadge")}
                      className="w-6 h-6 rounded-[4px] bg-[#f26f63]/15 text-[#f26f63] flex items-center justify-center"
                    >
                      <VolumeOffIcon className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
              </div>

              {/* Expanded participant card: local volume slider + moderation/mute actions */}
              {!p.isLocal && isExpanded && (
                <div className="mt-2 pt-2 border-t border-[#2e3439]/70 flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-white/50 shrink-0">
                      {t("debrief.panel.volume")}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(displayVol * 100)}
                      onChange={(e) =>
                        handleVolumeChange(
                          p.identity,
                          Number(e.target.value) / 100,
                        )
                      }
                      style={sliderProgressStyle(
                        Math.round(displayVol * 100),
                        0,
                        100,
                      )}
                      className="ts-slider flex-1 min-w-0"
                    />
                    <span className="text-[11px] font-mono text-white/60 w-8 text-right shrink-0">
                      {Math.round(displayVol * 100)}%
                    </span>
                  </div>

                  {session.isHost && !p.isHost && !isPlanRoom && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        handleSetPresenter(
                          { identity: p.identity, name: p.name },
                          !p.isPresenter,
                        )
                      }
                      title={t("debrief.panel.presenterHint")}
                      className={`w-full h-[28px] rounded-[6px] text-[11px] font-medium transition-colors disabled:opacity-40 ${
                        p.isPresenter
                          ? "bg-[#2e3439] text-white/85 hover:bg-[#3a4249] hover:text-white"
                          : "bg-[#f4db50] text-[#202427] hover:bg-[#f9e278]"
                      }`}
                    >
                      {p.isPresenter
                        ? t("debrief.panel.removePresenter")
                        : t("debrief.panel.makePresenter")}
                    </button>
                  )}

                  {session.isHost && !p.isHost ? (
                    <div className="flex items-center gap-1.5">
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
                        className={`flex-1 h-[28px] rounded-[6px] flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                          p.hardMuted
                            ? "bg-[#f26f63]/20 text-[#f26f63] hover:bg-[#f26f63]/30"
                            : "bg-[#2e3439] text-white/85 hover:bg-[#3a4249] hover:text-white"
                        }`}
                      >
                        <BanMicIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="leading-none translate-y-[1px]">
                          {p.hardMuted
                            ? t("debrief.panel.unmute")
                            : t("debrief.panel.mute")}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleModerate("kick", p.identity)}
                        title={t("debrief.panel.kickUser")}
                        className="flex-1 h-[28px] rounded-[6px] bg-[#f26f63]/15 text-[#f26f63] hover:bg-[#f26f63]/25 flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors disabled:opacity-40"
                      >
                        <KickIcon className="w-3.5 h-3.5 shrink-0" />
                        <span className="leading-none translate-y-[1px]">{t("debrief.panel.kickShort")}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleLocalMute(p.identity)}
                      title={
                        isLocallyMuted
                          ? t("debrief.panel.localUnmuteUser")
                          : t("debrief.panel.localMuteUser")
                      }
                      className={`w-full h-[28px] rounded-[6px] flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors ${
                        isLocallyMuted
                          ? "bg-[#f26f63]/20 text-[#f26f63] hover:bg-[#f26f63]/30"
                          : "bg-[#2e3439] text-white/85 hover:bg-[#3a4249] hover:text-white"
                      }`}
                    >
                      <BanMicIcon className="w-3.5 h-3.5 shrink-0" />
                      <span className="leading-none translate-y-[1px]">
                        {isLocallyMuted
                          ? t("debrief.panel.unmute")
                          : t("debrief.panel.mute")}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        </div>
      ) : (
        /* Text chat tab */
        <div className="flex-1 min-h-0 flex flex-col">
          <div
            ref={chatListRef}
            onScroll={() => {
              const el = chatListRef.current;
              if (!el) return;
              chatNearBottomRef.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
            className="flex-1 min-h-0 overflow-y-auto ts-thin-scrollbar p-2.5 flex flex-col gap-2"
          >
            {chatMessages.length === 0 ? (
              <div className="my-auto text-center text-[12px] text-white/40 px-4">
                {t("debrief.chat.empty")}
              </div>
            ) : (
              chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className="rounded-[8px] bg-[#14181a]/75 border border-[#2e3439]/70 px-2.5 py-1.5 flex flex-col gap-0.5"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span
                      className={`text-[11px] font-medium truncate ${
                        msg.senderIsHost ? "text-[#f4db50]" : "text-white/90"
                      }`}
                    >
                      {msg.senderName}
                    </span>
                    <span className="text-[10px] font-mono text-white/35 shrink-0">
                      {formatChatTime(msg.sentAt)}
                    </span>
                  </div>
                  <div className="text-[12px] leading-[16px] text-white/85 whitespace-pre-wrap break-words">
                    {renderChatText(msg.text)}
                  </div>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleSendChat}
            className="p-2 border-t border-[#2e3439] flex items-center gap-1.5 shrink-0"
          >
            <input
              type="text"
              value={chatDraft}
              onChange={(e) => setChatDraft(e.target.value)}
              maxLength={CHAT_MAX_LEN}
              placeholder={t("debrief.chat.placeholder")}
              className="flex-1 min-w-0 h-[32px] rounded-[6px] bg-[#14181a] border border-[#2e3439] px-2.5 text-[12px] text-white placeholder:text-white/35 focus:outline-none focus:border-[#f4db50]/60"
            />
            <button
              type="submit"
              disabled={!chatDraft.trim()}
              title={t("debrief.chat.send")}
              aria-label={t("debrief.chat.send")}
              className="w-[32px] h-[32px] rounded-[6px] bg-[#f4db50] text-[#202427] hover:bg-[#f9e278] disabled:bg-[#2e3439] disabled:text-white/30 flex items-center justify-center shrink-0 transition-colors"
            >
              <SendIcon className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>
      )}

      {/* Collapsible audio device & input-mode settings */}
      {settingsOpen && (
        <div className="px-3 py-2.5 border-t border-[#2e3439] bg-[#14181a]/70 flex flex-col gap-2.5 shrink-0">
          <div className="flex flex-col gap-1">
            <label className="text-[11px] text-white/50">
              {t("debrief.ptt.modeLabel")}
            </label>
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-[6px] bg-[#14181a] border border-[#2e3439]">
              <button
                type="button"
                onClick={() => void handleSelectOpenMicMode()}
                className={`h-[26px] rounded-[4px] text-[11px] font-medium transition-colors ${
                  !pttSettings.enabled && !pttWarningPending
                    ? "bg-[#2e3439] text-white"
                    : "text-white/55 hover:text-white/85"
                }`}
              >
                {t("debrief.ptt.openMic")}
              </button>
              <button
                type="button"
                onClick={handleSelectPttMode}
                className={`h-[26px] rounded-[4px] text-[11px] font-medium transition-colors ${
                  pttSettings.enabled || pttWarningPending
                    ? "bg-[#f4db50] text-[#202427]"
                    : "text-white/55 hover:text-white/85"
                }`}
              >
                {t("debrief.ptt.pushToTalk")}
              </button>
            </div>
          </div>

          {pttWarningPending && (
            <div className="rounded-[6px] bg-[#f4db50]/10 border border-[#f4db50]/35 p-2 flex flex-col gap-1.5">
              <div className="text-[11px] font-semibold text-[#f4db50]">
                {t("debrief.ptt.warningTitle")}
              </div>
              <div className="text-[11px] leading-[15px] text-white/80">
                {t("debrief.ptt.warningBody")}
              </div>
              <div className="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => void enablePttMode()}
                  className="flex-1 h-[26px] rounded-[5px] bg-[#f4db50] text-[#202427] hover:bg-[#f9e278] text-[11px] font-medium transition-colors"
                >
                  {t("debrief.ptt.warningConfirm")}
                </button>
                <button
                  type="button"
                  onClick={() => setPttWarningPending(false)}
                  className="h-[26px] px-2.5 rounded-[5px] bg-[#2e3439] text-white/80 hover:bg-[#3a4249] text-[11px] font-medium transition-colors"
                >
                  {t("debrief.ptt.warningCancel")}
                </button>
              </div>
            </div>
          )}

          {pttSettings.enabled && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-white/50">
                {t("debrief.ptt.keyLabel")}
              </span>
              <button
                type="button"
                onClick={() => setCapturingPttKey((cur) => !cur)}
                className={`h-[26px] px-2.5 rounded-[4px] border text-[11px] font-mono transition-colors ${
                  capturingPttKey
                    ? "bg-[#f4db50]/15 border-[#f4db50] text-[#f4db50] animate-pulse"
                    : "bg-[#14181a] border-[#2e3439] text-white hover:border-white/30"
                }`}
              >
                {capturingPttKey
                  ? t("debrief.ptt.pressKey")
                  : formatKeyCode(pttSettings.keyCode)}
              </button>
            </div>
          )}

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

      {/* Compact Ctrl-pointer hint in Plan Together mode */}
      {isPlanRoom && (
        <div className="hidden md:flex items-center gap-2 px-3 py-2 border-t border-[#2e3439] bg-[#14181a]/50 text-[11px] leading-[15px] text-white/60 shrink-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: participantColor(session.identity) }}
          />
          <span className="truncate">{t("debrief.sync.ctrlHint")}</span>
        </div>
      )}

      {/* Footer controls */}
      <div className="p-3 border-t border-[#2e3439] flex flex-col gap-2 shrink-0">
        <div className="flex items-center gap-1.5">
          {pttSettings.enabled ? (
            <button
              type="button"
              disabled={hardMuted || deafened}
              onPointerDown={(e) => {
                e.preventDefault();
                startPtt();
              }}
              onPointerUp={schedulePttStop}
              onPointerCancel={stopPttImmediate}
              onPointerLeave={() => {
                if (pttActiveRef.current) schedulePttStop();
              }}
              title={
                hardMuted
                  ? t("debrief.panel.hardMutedNotice")
                  : deafened
                    ? t("debrief.panel.deafened")
                    : t("debrief.ptt.holdHint", {
                        key: formatKeyCode(pttSettings.keyCode),
                      })
              }
              className={`flex-1 h-[36px] rounded-[6px] flex items-center justify-center gap-1.5 text-[12px] font-medium transition-colors select-none disabled:opacity-40 disabled:cursor-not-allowed ${
                pttActive
                  ? "bg-[#4ade80]/20 text-[#4ade80] ring-1 ring-[#4ade80]/50"
                  : "bg-[#2e3439] text-white/85 hover:bg-[#3a4249]"
              }`}
            >
              {pttActive ? (
                <MicOnIcon className="w-4 h-4 shrink-0" />
              ) : (
                <MicOffIcon className="w-4 h-4 shrink-0" />
              )}
              <span className="leading-none translate-y-[1px] truncate">
                {pttActive
                  ? t("debrief.ptt.talking")
                  : t("debrief.ptt.holdHint", {
                      key: formatKeyCode(pttSettings.keyCode),
                    })}
              </span>
            </button>
          ) : (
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
                <MicOffIcon className="w-4 h-4 shrink-0" />
              ) : (
                <MicOnIcon className="w-4 h-4 shrink-0" />
              )}
              <span className="leading-none translate-y-[1px]">
                {micMuted ? t("debrief.panel.unmute") : t("debrief.panel.mute")}
              </span>
            </button>
          )}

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
            {deafened ? (
              <HeadphonesOffIcon className="w-4 h-4" />
            ) : (
              <HeadphonesIcon className="w-4 h-4" />
            )}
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
          <span>{isPlanRoom ? t("planRoom.panel.title") : t("debrief.panel.title")}</span>
          <span className="font-mono text-white/60">{participants.length}</span>
          {unreadChat > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#f4db50] text-[#202427] text-[10px] leading-none font-semibold font-mono">
              {unreadChat > 99 ? "99+" : unreadChat}
            </span>
          )}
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

function VolumeOffIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
      <line x1="22" x2="16" y1="9" y2="15" />
      <line x1="16" x2="22" y1="9" y2="15" />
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
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3" />
    </svg>
  );
}

function HeadphonesOffIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M21 14h-1.343" />
      <path d="M9.128 3.47A9 9 0 0 1 21 12v3.343" />
      <path d="m2 2 20 20" />
      <path d="M20.414 20.414A2 2 0 0 1 19 21h-1a2 2 0 0 1-2-2v-3" />
      <path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 1.048-4.132" />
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

function SendIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden>
      <path d="M14 2 7.2 8.8M14 2l-4.2 12-2.6-5.2L2 6.2 14 2Z" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
