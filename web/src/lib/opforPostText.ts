import type { Locale } from "@/lib/i18n";
import type { FortKind, GunKind, OpforPost } from "@/lib/opforPosts";
import { lookName } from "@/lib/opforText";

// What the prepared positions are called on the map.

const FORT_NAME: Record<FortKind, [string, string]> = {
  nest: ["Machine gun nest", "Пулемётное гнездо"],
  bunker: ["Bunker", "Бункер"],
  tower: ["Guard tower", "Наблюдательная вышка"],
  checkpoint: ["Checkpoint", "Блокпост"],
  barricade: ["Barricade", "Баррикада"],
  sandbags: ["Sandbag position", "Позиция из мешков с песком"],
  trench: ["Trench", "Окоп"],
  mortarpit: ["Mortar pit", "Миномётная позиция"],
};
const GUN_NAME: Record<GunKind, [string, string]> = {
  mg: ["Machine gun", "Пулемёт"],
  hmg: ["Heavy machine gun", "Крупнокалиберный пулемёт"],
  gl: ["Automatic grenade launcher", "Автоматический гранатомёт"],
  rcl: ["Recoilless gun", "Безоткатное орудие"],
  atgm: ["Anti-tank missile", "ПТРК"],
  mortar: ["Mortar", "Миномёт"],
  aa: ["Anti-aircraft gun", "Зенитная установка"],
  howitzer: ["Howitzer", "Гаубица"],
};
/** By weapon number: tens = kind, ones = model. */
const MODEL_NAME: Record<number, [string, string]> = {
  11: ["PKM", "ПКМ"],
  12: ["M60", "M60"],
  13: ["PKP", "ПКП"],
  14: ["L7A2", "L7A2"],
  21: ["NSV", "НСВ"],
  22: ["M2HB", "M2HB"],
  23: ["Kord", "Корд"],
  24: ["DShK", "ДШК"],
  25: ["L1A1", "L1A1"],
  31: ["AGS-17", "АГС-17"],
  32: ["Mk 19", "Mk 19"],
  33: ["AGS-30", "АГС-30"],
  41: ["SPG-9", "СПГ-9"],
  51: ["TOW", "TOW"],
  52: ["Kornet", "«Корнет»"],
  53: ["Metis", "«Метис»"],
  54: ["Konkurs", "«Конкурс»"],
  61: ["2B14", "2Б14"],
  62: ["M252", "M252"],
  63: ["MRS120", "MRS120"],
  64: ["2B9 Vasilek", "2Б9 «Василёк»"],
  71: ["ZU-23", "ЗУ-23"],
  81: ["D-30", "Д-30"],
};

/** What it is, line by line: "Checkpoint", "Machine gun PKM", "Faces north, 005°". */
export function postLines(p: OpforPost, l: Locale): string[] {
  const i = l === "ru" ? 1 : 0;
  const lines: string[] = [];
  if (p.fort) lines.push(FORT_NAME[p.fort][i]);
  if (p.gun) {
    const model = MODEL_NAME[p.model]?.[i];
    lines.push(GUN_NAME[p.gun][i] + (model ? ` ${model}` : ""));
  }
  if (p.dir !== null) {
    const look = `${lookName(p.dir, l)}, ${String(p.dir).padStart(3, "0")}°`;
    lines.push(l === "ru" ? `Направлено на ${look}` : `Faces ${look}`);
  }
  return lines;
}
