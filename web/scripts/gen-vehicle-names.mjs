// Writes src/lib/vehicleNames.json: what vehicles are called in English and
// Russian, by string id ("AR-Vehicle_BRDM2_Name"). The Opfor PL mod sends the
// name as the vehicle's prefab has it, because the game server itself has no
// language. Mods put a name together from several ids ("#TF-Vehicle-Gaz233114
// - #TF-Vehicle-Color-Tan (#TF-Vehicle-Weapons-KORD)"), so this collects every
// id in the name of any vehicle: the game's and those of all unpacked mods.
//
//   node scripts/gen-vehicle-names.mjs [<folder with the unpacked game and mods>]
//
// Re-run after unpacking a mod with new vehicles. The first run can take a few minutes.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? "D:/VSCode_dev/arma-reforger/reference";
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/lib/vehicleNames.json");

/** The paint says nothing to a PL and makes long names longer. */
const PAINT = /-Color-|^RHS-(Camo|CamoExpo|Tan|Gray)$/;

/** Names given by hand, where the mod's own is not what people say. */
const OURS = {
  "TF-Vehicle-Gaz233014": ["Tigr", "Тигр"], // GAZ AMN-233114
  "TF-Vehicle-Gaz233114": ["Tigr", "Тигр"], // GAZ ASN-233115
};

/** Same format as in gen-place-names.mjs. Mods escape the quotes inside a text. */
function readTable(file) {
  const [idsPart, textsPart] = readFileSync(file, "utf8").split(/^ Texts \{\s*$/m);
  if (!textsPart) return new Map();
  const list = (part) => {
    const items = [];
    let open = false;
    for (const raw of part.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line.startsWith('"')) continue;
      const more = line.endsWith("\\");
      const text = line.replace(/\\$/, "").replace(/^"|"$/g, "");
      if (open) items[items.length - 1] += text;
      else items.push(text);
      open = more;
    }
    return items;
  };
  const ids = list(idsPart);
  const texts = list(textsPart);
  if (ids.length !== texts.length) {
    console.warn(`left out, ${ids.length} ids but ${texts.length} texts: ${file}`);
    return new Map();
  }
  return new Map(ids.map((id, i) => [id, texts[i].replace(/\\"/g, '"').trim()]));
}

const files = (dir, ext) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f))
    : [];

const en = new Map();
const ru = new Map();
const wanted = new Set();
for (const mod of readdirSync(root, { withFileTypes: true })) {
  if (!mod.isDirectory() || mod.name.startsWith("_") || mod.name.includes("(old ")) continue;
  const dir = path.join(root, mod.name);
  for (const lang of ["Language", "Languages"]) {
    for (const file of files(path.join(dir, lang), ".en_us.conf")) {
      for (const [id, text] of readTable(file)) en.set(id, text);
      const other = file.replace("en_us", "ru_ru");
      if (existsSync(other)) for (const [id, text] of readTable(other)) ru.set(id, text);
    }
  }
  for (const prefabs of ["Prefabs", "PrefabsEditable"]) {
    for (const file of files(path.join(dir, prefabs), ".et")) {
      const src = readFileSync(file, "utf8");
      for (const [, body] of src.matchAll(/SCR_EditableVehicleComponent[^\n]*\{\r?\n([\s\S]*?)\n {2}\}/g)) {
        const name = body.match(/^\s*Name "([^"]*)"/m)?.[1] ?? "";
        for (const [, id] of name.matchAll(/#([\w-]+)/g)) wanted.add(id);
      }
    }
  }
}

const names = {};
let missing = 0;
for (const id of [...wanted].sort()) {
  const text = en.get(id);
  if (OURS[id]) names[id] = OURS[id];
  else if (PAINT.test(id)) names[id] = ["", ""];
  else if (text) names[id] = [text, ru.get(id) || text];
  else missing++;
}
writeFileSync(out, JSON.stringify(names, null, 0).replace(/\],/g, "],\n") + "\n");
console.log(`${Object.keys(names).length} names -> vehicleNames.json, ${missing} without a text`);
