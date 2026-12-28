// Writes src/lib/placeNames.json: the game's map location names in English
// and Russian, keyed by string id ("AR-MapLocation_Provins"). The Opfor PL
// mod sends the id, because the game server itself has no language. And
// src/lib/groupNames.json the same way: names of groups ("AR-Group_MGTeam")
// and of what a soldier is ("AR-Role_MachineGunner").
//
//   node scripts/gen-place-names.mjs [<unpacked ReferenceData folder>]
//
// Re-run after a game update that adds or renames places.

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? "D:/VSCode_dev/arma-reforger/reference/ReforgerData";
const lib = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/lib");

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

function write(file, wanted, extra = {}) {
  const names = { ...extra };
  for (const [id, text] of en) {
    if (!text || !wanted(id)) continue;
    names[id] = [text, ru.get(id) || text];
  }
  writeFileSync(path.join(lib, file), JSON.stringify(names, null, 0).replace(/\],/g, "],\n") + "\n");
  console.log(`${Object.keys(names).length} names -> ${file}`);
}

write("placeNames.json", (id) => id.includes("MapLocation_") && !id.endsWith("-UC"));
write(
  "groupNames.json",
  (id) => /^AR-GroupName_.*_Name$/.test(id) || /^AR-Role_/.test(id) || (/^AR-Group_/.test(id) && /(Team|TeamLight|Group|Squad|Section|HQ|Sentry)$/.test(id)),
  // The game itself has no text for its engineers.
  Object.fromEntries(["AR-Group_EngineerTeam", "AR-GroupName_dLAND_iENGINEER_aNONE_Name"].map((id) => [id, ["Engineer Team", "Инженерная группа"]])),
);
