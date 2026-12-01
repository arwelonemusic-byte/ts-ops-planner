import type { DebriefRoomInfo, DebriefSession } from "@/lib/debrief";
import type { ImportedPolygon } from "@/lib/layerImport";
import type { Faction, MilitaryType } from "@/lib/militaryLibrary";

export const PLAN_SYNC_TOPIC = "plan-sync";

export const PARTICIPANT_COLORS = [
  "#f4db50", // yellow
  "#38bdf8", // sky
  "#f472b6", // pink
  "#fb923c", // orange
  "#a78bfa", // violet
  "#2dd4bf", // teal
  "#f87171", // coral
  "#a3e635", // lime
  "#60a5fa", // blue
  "#fbbf24", // amber
] as const;

export function participantColor(identity: string): string {
  let h = 2166136261;
  for (let i = 0; i < identity.length; i++) {
    h ^= identity.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = (h >>> 0) % PARTICIPANT_COLORS.length;
  return PARTICIPANT_COLORS[idx];
}

export interface MapPointer {
  id: string;
  name?: string;
  color?: string;
  worldX: number;
  worldY: number;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildPointerHtml(p: MapPointer): string {
  const color = p.color || "#f4db50";
  const label = p.name
    ? `<div class="ts-debrief-pointer-label" style="border:1px solid ${escapeHtml(color)}66">${escapeHtml(p.name)}</div>`
    : "";
  return `<div class="ts-debrief-pointer"><div class="ts-debrief-pointer-ring" style="border-color:${escapeHtml(color)};box-shadow:0 0 10px ${escapeHtml(color)}b3"></div><div class="ts-debrief-pointer-dot" style="background:${escapeHtml(color)};box-shadow:0 0 8px ${escapeHtml(color)}f2"></div>${label}</div>`;
}

export interface PlanSyncHubMeta {
  missionId: string;
  missionName: string;
  eventId: string | null;
}

export type PlanSyncLineWidth = 1 | 2 | 3 | 4 | 5;

export interface PlanSyncLine {
  id: string;
  colorName: string;
  width: PlanSyncLineWidth;
  points: [number, number][];
}

export type PlanSyncMarker =
  | {
      id: string;
      worldX: number;
      worldY: number;
      text: string;
      rotation: number;
      kind: "custom";
      iconCategory: string;
      iconQuad: string;
      colorName: string;
    }
  | {
      id: string;
      worldX: number;
      worldY: number;
      text: string;
      rotation: number;
      kind: "military";
      faction: Faction;
      type: MilitaryType;
    };

export interface PlanSyncSnapshot {
  rev: number;
  mapKey: string;
  markers: PlanSyncMarker[];
  lines: PlanSyncLine[];
  importedMarkers: PlanSyncMarker[];
  importedPolygons: ImportedPolygon[];
  hubMeta: PlanSyncHubMeta | null;
}

export type PlanReplaceReason = "map" | "import" | "load" | "clear";

export type PlanSyncPacket =
  | { type: "plan-request" }
  | { type: "plan-snapshot"; snapshot: PlanSyncSnapshot }
  | { type: "plan-replace"; snapshot: PlanSyncSnapshot; reason: PlanReplaceReason }
  | { type: "marker-upsert"; marker: PlanSyncMarker }
  | { type: "marker-delete"; id: string }
  | { type: "line-upsert"; line: PlanSyncLine }
  | { type: "line-delete"; id: string }
  | { type: "plan-pointer"; pointer: { worldX: number; worldY: number } | null };

interface PlanChunkEnvelope {
  type: "plan-chunk";
  transferId: string;
  index: number;
  total: number;
  data: string;
}

export interface PlanSyncSender {
  sendPacket: (
    packet: PlanSyncPacket,
    reliable: boolean,
    destinationIdentities?: string[],
  ) => void;
  requestSync: () => void;
}

const MAX_SINGLE_PACKET_BYTES = 11000;
const CHUNK_CHAR_SIZE = 7500;
const CHUNK_TTL_MS = 15000;

export function encodePlanPacketChunks(
  packet: PlanSyncPacket,
): Uint8Array<ArrayBuffer>[] {
  const encoder = new TextEncoder();
  const json = JSON.stringify(packet);
  const rawBytes = encoder.encode(json);
  if (rawBytes.byteLength <= MAX_SINGLE_PACKET_BYTES) {
    return [rawBytes];
  }
  const transferId = Math.random().toString(36).slice(2, 10);
  const total = Math.ceil(json.length / CHUNK_CHAR_SIZE);
  const out: Uint8Array<ArrayBuffer>[] = [];
  for (let index = 0; index < total; index++) {
    const chunk: PlanChunkEnvelope = {
      type: "plan-chunk",
      transferId,
      index,
      total,
      data: json.slice(index * CHUNK_CHAR_SIZE, (index + 1) * CHUNK_CHAR_SIZE),
    };
    out.push(encoder.encode(JSON.stringify(chunk)));
  }
  return out;
}

export class PlanChunkAssembler {
  private pending = new Map<
    string,
    { total: number; parts: string[]; received: number; updatedAt: number }
  >();

  accept(raw: string, senderIdentity: string): PlanSyncPacket | null {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.type !== "plan-chunk") {
      if (typeof obj.type === "string") {
        return parsed as PlanSyncPacket;
      }
      return null;
    }

    const transferId = typeof obj.transferId === "string" ? obj.transferId : "";
    const index = typeof obj.index === "number" ? obj.index : -1;
    const total = typeof obj.total === "number" ? obj.total : 0;
    const data = typeof obj.data === "string" ? obj.data : "";
    if (!transferId || total <= 0 || total > 512 || index < 0 || index >= total) {
      return null;
    }

    const now = Date.now();
    for (const [k, entry] of this.pending.entries()) {
      if (now - entry.updatedAt > CHUNK_TTL_MS) {
        this.pending.delete(k);
      }
    }

    const key = `${senderIdentity}:${transferId}`;
    let entry = this.pending.get(key);
    if (!entry || entry.total !== total) {
      entry = {
        total,
        parts: new Array<string>(total),
        received: 0,
        updatedAt: now,
      };
      this.pending.set(key, entry);
    }
    if (entry.parts[index] === undefined) {
      entry.received++;
    }
    entry.parts[index] = data;
    entry.updatedAt = now;

    if (entry.received < entry.total) {
      return null;
    }
    this.pending.delete(key);
    try {
      const full = entry.parts.join("");
      const inner = JSON.parse(full) as PlanSyncPacket;
      if (inner && typeof inner.type === "string") {
        return inner;
      }
    } catch {
      // ignore malformed reassembled JSON
    }
    return null;
  }

  clear() {
    this.pending.clear();
  }
}

export interface PlanRoomInfo extends DebriefRoomInfo {
  exists: boolean;
  code?: string;
}

export async function createPlanRoom(): Promise<{
  status: number;
  session?: DebriefSession;
  error?: string;
}> {
  const res = await fetch("/api/plan-room/create", {
    method: "POST",
    cache: "no-store",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return { status: res.status, error: err.error || `HTTP ${res.status}` };
  }
  return { status: res.status, session: (await res.json()) as DebriefSession };
}

export async function inspectPlanRoom(code: string): Promise<{
  status: number;
  data?: PlanRoomInfo;
  error?: string;
}> {
  const res = await fetch(`/api/plan-room/${encodeURIComponent(code)}`, {
    cache: "no-store",
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      status: res.status,
      error: body.error || `HTTP ${res.status}`,
    };
  }
  return { status: res.status, data: body as PlanRoomInfo };
}

export async function joinPlanRoom(
  code: string,
  nickname?: string,
): Promise<{
  status: number;
  session?: DebriefSession;
  error?: string;
}> {
  const res = await fetch(`/api/plan-room/${encodeURIComponent(code)}/join`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(nickname ? { nickname } : {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return { status: res.status, error: err.error || `HTTP ${res.status}` };
  }
  return { status: res.status, session: (await res.json()) as DebriefSession };
}

export async function moderatePlanRoom(
  code: string,
  action: "mute" | "unmute" | "kick" | "end",
  targetIdentity?: string,
): Promise<void> {
  const res = await fetch(
    `/api/plan-room/${encodeURIComponent(code)}/moderate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, targetIdentity }),
    },
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
}
