// Prepared positions of the PL's side: fortifications and static weapons. The
// game sends them once, as flat numbers [kind, x, z, bearing, ...], and they
// never change, so a destroyed gun gives nothing away. Kind = fortification *
// 100 + weapon; the numbers are those of TS_OpforPosts.c in the mod.

/** Numbers per position in the report. */
export const POST_FIELDS = 4;
/** Positions the map takes from one report. */
export const POSTS_PER_REPORT = 100;
export const POST_KIND_MAX = 899;

export type FortKind = "nest" | "bunker" | "tower" | "checkpoint" | "barricade" | "sandbags" | "trench" | "mortarpit";
export type GunKind = "mg" | "hmg" | "gl" | "rcl" | "atgm" | "mortar" | "aa" | "howitzer";

export interface OpforPost {
  fort: FortKind | null;
  gun: GunKind | null;
  /** Which one, 0 = the mod doesn't know this model. */
  model: number;
  x: number;
  z: number;
  /** Where it faces, null when it has no front. */
  dir: number | null;
}

const FORTS: (FortKind | null)[] = [null, "nest", "bunker", "tower", "checkpoint", "barricade", "sandbags", "trench", "mortarpit"];
const GUNS: (GunKind | null)[] = [null, "mg", "hmg", "gl", "rcl", "atgm", "mortar", "aa", "howitzer"];

/** The positions of one report. What this page doesn't know is left out. */
export function readPosts(flat: number[] | undefined): OpforPost[] {
  const out: OpforPost[] = [];
  for (let i = 0; flat && i + POST_FIELDS <= flat.length; i += POST_FIELDS) {
    const [kind, x, z, dir] = flat.slice(i, i + POST_FIELDS);
    const fort = FORTS[Math.floor(kind / 100)] ?? null;
    const model = kind % 100;
    const gun = GUNS[Math.floor(model / 10)] ?? null;
    if (fort || gun) out.push({ fort, gun, model, x, z, dir: dir < 0 ? null : dir % 360 });
  }
  return out;
}

/** Of several close together the one that is drawn: the biggest gun, then the strongest walls. */
export const postWeight = (p: OpforPost) => p.model * 10 + (p.fort ? 9 - FORTS.indexOf(p.fort) : 0);
