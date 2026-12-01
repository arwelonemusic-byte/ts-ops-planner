import { appendFile, mkdir } from "fs/promises";
import path from "path";

export interface VoiceLogEvent {
  app: "planner";
  kind: "plan" | "debrief";
  event: "create" | "join";
  code: string;
  user: string;
  discordId: string | null;
  guest: boolean;
}

export async function logVoiceEvent(ev: VoiceLogEvent): Promise<void> {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...ev });
  console.log("[voice-room]", line);
  const filePath = process.env.VOICE_LOG_PATH;
  if (!filePath) return;
  try {
    await mkdir(path.dirname(filePath), { recursive: true });
    await appendFile(filePath, line + "\n", "utf8");
  } catch {
    // Logging must never break room creation or joining.
  }
}
