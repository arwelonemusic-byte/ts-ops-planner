// Platoon Net shapes shared by the server store (lib/plNet.ts) and the
// browser (usePlatoonNet, PlatoonNetPanel). No server-only imports here.

export const PL_BODY_MAX = 300;
export const PL_KINDS = ["text", "ace", "sitrep", "locstat"] as const;
export type PlKind = (typeof PL_KINDS)[number];
export type PlDir = "pl" | "sl" | "sys";

export interface PlMessage {
  seq: number;
  at: number; // epoch ms
  dir: PlDir;
  squad: string | null; // sender squad (sl) / addressee (pl); null = all
  author: string;
  kind: string;
  body: string;
  delivered: boolean; // the game server has it
  ackedAt: number | null; // a squad leader dismissed it
}

export interface PlSquad {
  id: number;
  name: string;
  leader: string;
}
