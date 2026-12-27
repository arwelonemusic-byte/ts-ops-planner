// Writes src/lib/placeNames.json: the game's map location names in English
// and Russian, keyed by string id ("AR-MapLocation_Provins"). The Opfor PL
// mod sends the id, because the game server itself has no language.
//
//   node scripts/gen-place-names.mjs [<unpacked ReferenceData folder>]
//
// Re-run after a game update that adds or renames places.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? "D:/VSCode_dev/arma-reforger/reference/ReforgerData";
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/lib/placeNames.json");

/** Ids and texts are two parallel lists; a text can continue over lines with a trailing "\". */
function readTable(lang) {
  const src = readFileSync(path.join(root, `Language/localization.${lang}.conf`), "utf8");
  const [idsPart, textsPart] = src.split(/^ Texts \{$/m);
  // Quotes inside a text are not always escaped, so an entry is "everything
  // on this line", not "everything up to the next quote".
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
    throw new Error(`${lang}: ${ids.length} ids but ${texts.length} texts`);
  }
  return new Map(ids.map((id, i) => [id, texts[i]]));
}

const en = readTable("en_us");
const ru = readTable("ru_ru");
const names = {};
for (const [id, text] of en) {
  if (!id.includes("MapLocation_") || id.endsWith("-UC") || !text) continue;
  names[id] = [text, ru.get(id) || text];
}
writeFileSync(out, JSON.stringify(names, null, 0).replace(/\],/g, "],\n") + "\n");
console.log(`${Object.keys(names).length} places -> ${out}`);
