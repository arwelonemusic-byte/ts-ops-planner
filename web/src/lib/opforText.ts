import type { Locale } from "@/lib/i18n";
import groupNames from "@/lib/groupNames.json";
import placeNames from "@/lib/placeNames.json";
import vehicleNames from "@/lib/vehicleNames.json";
import type { OpforData, OpforEntry } from "@/lib/opforTypes";
import { kit, orderName, orderPoints, type OpforGroup } from "@/lib/opforState";

// Words the radio traffic. The game sends type, tone and values; the
// sentences live here, so they exist in both languages and can be improved
// without publishing the mod.

const NAMES = placeNames as unknown as Record<string, [string, string]>;

const GROUP_NAMES = groupNames as unknown as Record<string, [string, string]>;

/** "Machine Gun Team", "Medic". Null when the game has no text for the key; a mod's plain text stays as it is. */
export function gameName(name: string | null | undefined, l: Locale): string | null {
  if (!name) return null;
  if (!name.startsWith("#")) return name;
  return GROUP_NAMES[name.slice(1)]?.[l === "ru" ? 1 : 0] ?? null;
}

const VEHICLE_NAMES = vehicleNames as unknown as Record<string, [string, string]>;

/**
 * "BRDM-2 Reconnaissance Vehicle". Mods glue several keys and plain text
 * together ("#TF-Vehicle-Gaz233114 - #TF-Vehicle-Color-Tan (#...-KORD)"); what
 * has no text is left out. Null when nothing readable remains.
 */
export function vehicleName(name: string | null | undefined, l: Locale): string | null {
  if (!name) return null;
  const said = name
    .replace(/#([\w-]+)/g, (_, key: string) => VEHICLE_NAMES[key]?.[l === "ru" ? 1 : 0] ?? "")
    .replace(/\(\s*\)/g, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ [-–/] (?=\(|$)/g, " ")
    .replace(/^[\s\-–/+]+|[\s\-–/+]+$/g, "");
  return /[\p{L}\d]/u.test(said) ? said : null;
}

/** "BRDM-2", what a soldier would say and what fits on the map. */
export function vehicleShort(name: string | null | undefined, l: Locale): string | null {
  const full = vehicleName(name, l);
  if (!full) return null;
  // Without what is in brackets: "Tigr (PKP 1P29)" is no 1P29.
  const bare = full.replace(/ \(.*$/, "");
  const words = bare.split(" ").map((w) => w.replace(/^["'«(]+|[,"'″»)]+$/g, ""));
  const i = words.findIndex((w) => /\d/.test(w) && !w.startsWith("."));
  if (i < 0) return bare.length > 18 ? `${bare.slice(0, 17).trimEnd()}…` : bare;
  // Some say little on their own: "Ural 4320", "GTK Boxer A2", "Marder 1A3".
  if (!/\p{L}/u.test(words[i])) return words.slice(Math.max(0, i - 1), i + 1).join(" ");
  return words[i].length <= 3 ? words.slice(0, i + 1).join(" ") : words[i];
}

/** The same after "in" / «на»: designations don't change in Russian, a word does («на Тигре»). */
export const vehicleIn = (name: string | null | undefined, l: Locale) => vehicleShort(name, l)?.replace(/^Тигр$/, "Тигре") ?? null;

/** Inside a Russian sentence: "разведывательная машина БРДМ-2", but "Урал-4320" and "Тигр". */
const lowerFirst = (name: string) => name.replace(/^[А-ЯЁ](?=[а-яё]+ )(?!рал |игр )/, (c) => c.toLowerCase());

/** The same inside a sentence: "machine gun team", but "platoon HQ". */
function inSentence(name: string): string {
  return name.replace(/\p{L}+/gu, (w) => (w.length > 1 && w === w.toUpperCase() ? w : w.toLowerCase()));
}

/** "2 × Rifleman", one entry per role: the men still standing, and those reported down. */
export function kitLines(g: Pick<OpforGroup, "roles" | "fallen">, l: Locale) {
  const words = (list: { role: string; n: number }[]) =>
    list.flatMap(({ role, n }) => {
      const name = gameName(role, l);
      return name ? [`${n} × ${name}`] : [];
    });
  const { up, down } = kit(g);
  return { up: words(up), down: words(down) };
}

const COMPANY: Record<Locale, string[]> = {
  en: ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"],
  ru: ["Альфа", "Браво", "Чарли", "Дельта", "Эхо", "Фокстрот"],
};

type Who = Pick<OpforGroup, "garrison" | "c" | "p" | "s" | "place" | "side" | "no" | "pos">;

/** 4-digit reference as in game: metres / 10. */
export function grid(x: number, z: number): string {
  const f = (m: number) => String(Math.max(0, Math.floor(m / 10))).padStart(4, "0");
  return `${f(x)}\u00a0${f(z)}`; // no line break inside a grid reference
}

export function placeName(place: string | null, l: Locale): string | null {
  if (!place) return null;
  if (!place.startsWith("#")) return place;
  const hit = NAMES[place.slice(1).replace(/-UC$/, "")];
  if (!hit) return null;
  // The game writes farms, quarries and the like in lower case.
  const name = hit[l === "ru" ? 1 : 0];
  return name[0].toUpperCase() + name.slice(1);
}

const SIDES: Record<Locale, string[]> = {
  en: ["North", "North-East", "East", "South-East", "South", "South-West", "West", "North-West"],
  ru: ["север", "северо-восток", "восток", "юго-восток", "юг", "юго-запад", "запад", "северо-запад"],
};

/** "Provins", "Provins North", "Provins North 2". Null when it isn't named after a place. */
function garrisonPlace(g: Who, l: Locale): string | null {
  const place = placeName(g.place, l);
  if (!place) return null;
  const side = SIDES[l][g.side - 1];
  return place + (side ? (l === "ru" ? `, ${side}` : ` ${side}`) : "") + (g.no ? ` ${g.no}` : "");
}

/** "Bravo 1'2", "Provins garrison", "Garrison 3". */
export function groupName(g: Who, l: Locale): string {
  if (g.garrison) {
    const word = l === "ru" ? "Гарнизон" : "Garrison";
    const place = garrisonPlace(g, l);
    if (!place && !g.place && g.no) return `${word} ${g.no}`;
    const where = place ?? (g.pos ? grid(g.pos.x, g.pos.z) : "?");
    return l === "ru" ? `${word} ${where}` : `${where} garrison`;
  }
  return `${COMPANY[l][(g.c - 1) % COMPANY[l].length]} ${g.p}'${g.s}`;
}

/** Map label: "1'2" is enough while everybody is in Bravo. */
export function groupShort(g: Who, l: Locale): string {
  if (g.garrison) return garrisonPlace(g, l) ?? (!g.place && g.no ? groupName(g, l) : "");
  const num = `${g.p}'${g.s}`;
  return g.c === 2 ? num : `${COMPANY[l][(g.c - 1) % COMPANY[l].length][0]} ${num}`;
}

const PL_NAME: Record<Locale, string> = { en: "HQ", ru: "Штаб" };
const BATTERY_NAME: Record<Locale, string> = { en: "Hammer", ru: "Молот" };
export const batteryName = (l: Locale) => BATTERY_NAME[l];

function ruPlural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return `${n} ${one}`;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}
const roundsWord = (n: number, l: Locale) =>
  l === "ru" ? ruPlural(n, "снаряд", "снаряда", "снарядов") : n === 1 ? "1 round" : `${n} rounds`;
const secondsWord = (n: number, l: Locale) =>
  l === "ru" ? ruPlural(n, "секунда", "секунды", "секунд") : n === 1 ? "1 second" : `${n} seconds`;

const COMPASS: Record<Locale, string[]> = {
  en: ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"],
  ru: ["с севера", "с северо-востока", "с востока", "с юго-востока", "с юга", "с юго-запада", "с запада", "с северо-запада"],
};
const compass = (deg: number, l: Locale) => COMPASS[l][Math.round(deg / 45) % 8];
/** Where they look, not where something comes from. */
const LOOK_RU = ["север", "северо-восток", "восток", "юго-восток", "юг", "юго-запад", "запад", "северо-запад"];
export const lookName = (deg: number, l: Locale) => (l === "ru" ? LOOK_RU : COMPASS.en)[Math.round(deg / 45) % 8];

function menEn(n: number) {
  return n === 1 ? "1 man" : `${n} men`;
}
function menRu(n: number) {
  const d = n % 10;
  const h = n % 100;
  return `${n} ${d >= 2 && d <= 4 && (h < 12 || h > 14) ? "человека" : "человек"}`;
}
export const men = (n: number, l: Locale) => (l === "ru" ? menRu(n) : menEn(n));

/** What was seen: "infantry, fireteam", "BTR-70 Armored Personnel Carrier". */
export function contactName(type: string, count: number | null, vehicle: string | null, l: Locale): string {
  const en = l !== "ru";
  const known = type === "inf" ? null : vehicleName(vehicle, l);
  if (known) return lowerFirst(known);
  if (type === "car") return en ? "a light vehicle" : "лёгкая машина";
  if (type === "apc") return en ? "an armoured vehicle" : "бронемашина";
  if (type === "tank") return en ? "a tank" : "танк";
  if (!count) return en ? "infantry" : "пехота";
  if (count <= 2) return en ? "infantry, one or two" : "пехота, один-два";
  if (count <= 5) return en ? "infantry, fireteam" : "пехота, до пяти человек";
  if (count <= 12) return en ? "infantry, squad" : "пехота, до отделения";
  return en ? "infantry, more than a squad" : "пехота, больше отделения";
}

type Line = (a: Args) => string;
interface Args {
  me: string;
  short: string;
  pl: string;
  at: string; // the place the report is about
  here: string; // own position
  what: string; // contact
  act: string;
  from: string; // bearing
  wrongFrom: string; // wrong bearing shouted before self-correction (broken)
  left: string;
  lost: string;
  task: string;
  mood: string;
  reason: string;
  n: string;
  leg: string; // "2 of 4"
  watch: string; // ", watching north"
  kind: string; // ", machine gun team"
  ride: string; // ", in our BRDM-2"
  car: string; // "our BRDM-2"
  other: string; // "Bravo 5'1", the squad that is no more
}
/** One list per tone: strong (0), shaken (1), broken (2). A missing tone uses the one before it. */
type Lines = Record<string, Line[][]>;

const EN: Lines = {
  join: [
    [(a) => `${a.pl}, this is ${a.me}${a.kind}, on the net. Position ${a.here}, ${a.n}${a.ride}.`],
    [(a) => `${a.short}, on the net! At ${a.here}, ${a.n}${a.ride}.`],
    [(a) => `${a.short}! We're on the net, ${a.here}, ${a.n}${a.ride} — it's bad out here!`],
  ],
  ack: [
    [(a) => `${a.pl}, this is ${a.me}, ${a.task}.`, (a) => `${a.me}, copy, ${a.task}.`],
    [
      (a) => `${a.short}, copy, ${a.task}.`,
      (a) => `${a.short}, roger. ${a.task}.`,
      (a) => `${a.short}, got it — ${a.task}!`,
    ],
    [
      (a) => `${a.short}! Copy, ${a.task}!`,
      (a) => `${a.short}! Heard you — ${a.task}, doing what we can!`,
      (a) => `${a.short}! Yeah, yeah, ${a.task}!`,
    ],
  ],
  refuse: [
    [(a) => `${a.pl}, this is ${a.me}, negative, ${a.reason}.`],
    [(a) => `${a.short}, negative! ${a.reason}!`, (a) => `${a.short}, can't do it — ${a.reason}!`],
    [(a) => `${a.short}! No way — ${a.reason}!`, (a) => `${a.short}! Forget it, ${a.reason}!`],
  ],
  // DEFEND: he reports moving (ack), then this once inside the radius. Already
  // inside it when the order comes: no ack, only the second line.
  defending: [
    [
      (a) => `${a.pl}, this is ${a.me}, reached ${a.at}, setting up defence${a.watch}.`,
      (a) => `${a.me}, we've reached ${a.at}. Setting up defence${a.watch}.`,
    ],
    [
      (a) => `${a.short}, we're at ${a.at}, digging in${a.watch}!`,
      (a) => `${a.short}, made it to ${a.at}, taking cover${a.watch}!`,
    ],
    [
      (a) => `${a.short}! Made it to ${a.at}, getting our heads down${a.watch}!`,
      (a) => `${a.short}! We're at ${a.at}, holding on as best we can${a.watch}!`,
    ],
  ],
  defendingHere: [
    [
      (a) => `${a.pl}, this is ${a.me}, in position at ${a.at}, setting up defence${a.watch}.`,
      (a) => `${a.me}, we're already at ${a.at}. Setting up defence${a.watch}.`,
    ],
    [
      (a) => `${a.short}, already at ${a.at}, digging in${a.watch}!`,
      (a) => `${a.short}, staying put at ${a.at}, holding${a.watch}!`,
    ],
    [
      (a) => `${a.short}! Already at ${a.at}, we're not going anywhere${a.watch}!`,
      (a) => `${a.short}! Digging in right here at ${a.at}, barely hanging on${a.watch}!`,
    ],
  ],
  // On a route: a point on the way, the first point of a patrol, a whole round.
  leg: [
    [
      (a) => `${a.pl}, this is ${a.me}, point ${a.leg} reached, ${a.at}. Moving on.`,
      (a) => `${a.me}, at point ${a.leg}, ${a.at}, moving on.`,
    ],
    [
      (a) => `${a.short}, point ${a.leg}, ${a.at}, pushing on!`,
      (a) => `${a.short}, past point ${a.leg} at ${a.at}, keeping moving!`,
    ],
    [
      (a) => `${a.short}! Point ${a.leg}, around ${a.at}, still moving!`,
      (a) => `${a.short}! Passed ${a.leg}, ${a.at} — pushing through!`,
    ],
  ],
  skip: [
    [(a) => `${a.pl}, this is ${a.me}, can't get to point ${a.leg}, ${a.at}. Leaving it out, moving on.`],
    [(a) => `${a.short}, no way to point ${a.leg}, ${a.at}, moving on!`],
    [
      (a) => `${a.short}! Point ${a.leg} is cut off, skipping ${a.at}, moving on!`,
      (a) => `${a.short}! Can't reach ${a.leg}, ${a.at} — going around!`,
    ],
  ],
  patrolStart: [
    [
      (a) => `${a.pl}, this is ${a.me}, at ${a.at}, starting our round.`,
      (a) => `${a.me}, reached the route at ${a.at}. Patrol under way.`,
    ],
    [(a) => `${a.short}, at ${a.at}, starting the round!`],
    [(a) => `${a.short}! At ${a.at}, starting the patrol — it's too quiet out here!`],
  ],
  patrolLap: [
    [
      (a) => `${a.pl}, this is ${a.me}, round finished, back at ${a.at}. Going again.`,
      (a) => `${a.me}, completed a round, at ${a.at}. Continuing.`,
    ],
    [(a) => `${a.short}, round done, at ${a.at}, carrying on!`],
    [(a) => `${a.short}! Back at ${a.at}, round done, going again!`],
  ],
  arrived: [
    [(a) => `${a.pl}, this is ${a.me}, reached ${a.at}.`, (a) => `${a.me}, in position at ${a.at}.`],
    [(a) => `${a.short}, we're at ${a.at}.`, (a) => `${a.short}, made it to ${a.at}!`],
    [
      (a) => `${a.short}! We made it to ${a.at}, catching our breath!`,
      (a) => `${a.short}! At ${a.at}! Don't know how long we can stay here!`,
    ],
  ],
  stuck: [
    [(a) => `${a.pl}, this is ${a.me}, can't get to ${a.at}. Stopped at ${a.here}.`],
    [(a) => `${a.short}, no way through to ${a.at}! Stopped at ${a.here}!`],
    [
      (a) => `${a.short}! We're blocked, can't get to ${a.at}! Stuck at ${a.here}!`,
      (a) => `${a.short}! No way to ${a.at}! We're pinned at ${a.here}!`,
    ],
  ],
  clear: [
    [(a) => `${a.pl}, this is ${a.me}, searched ${a.at}, nobody here.`],
    [(a) => `${a.short}, checked ${a.at}, nobody here — for now!`],
    [(a) => `${a.short}! Nobody at ${a.at}, they're gone — or hiding!`],
  ],
  contact: [
    [
      (a) => `${a.pl}, this is ${a.me}, enemy spotted, ${a.what}, grid ${a.at}. ${a.act}.`,
      (a) => `${a.me}, contact. ${a.what}, grid ${a.at}. ${a.act}.`,
    ],
    [
      (a) => `${a.short}, contact! ${a.what}, around ${a.at}! ${a.act}!`,
      (a) => `${a.short}, enemy spotted — ${a.what}, near ${a.at}! ${a.act}!`,
    ],
    [
      (a) => `${a.short}! They're all over us! ${a.what}, somewhere near ${a.at}!`,
      (a) => `${a.short}! Contact!! ${a.what} — maybe more — around ${a.at}!`,
      (a) => `${a.short}! Enemy near ${a.at}, looks like ${a.what}! ${a.act}!`,
    ],
  ],
  // The net knows this contact already: "we see them, too", a correction, "still there".
  contactConfirm: [
    [
      (a) => `${a.pl}, this is ${a.me}, confirm that contact, grid ${a.at}. We see them, too.`,
      (a) => `${a.me}, confirmed, we have eyes on them at grid ${a.at}, too. ${a.act}.`,
    ],
    [
      (a) => `${a.short}, confirmed, we see them, too, around ${a.at}! ${a.act}!`,
      (a) => `${a.short}, that contact near ${a.at}, we've got them, too! ${a.act}!`,
    ],
    [
      (a) => `${a.short}! Yeah, we see them! Near ${a.at}!`,
      (a) => `${a.short}! Same ones, around ${a.at}, they're on us, too!`,
    ],
  ],
  contactUpdate: [
    [
      (a) => `${a.pl}, this is ${a.me}, update on that contact: ${a.what}, grid ${a.at}. ${a.act}.`,
      (a) => `${a.me}, contact update. ${a.what}, grid ${a.at}. ${a.act}.`,
    ],
    [
      (a) => `${a.short}, update on the contact! ${a.what}, around ${a.at}! ${a.act}!`,
      (a) => `${a.short}, correction — ${a.what}, near ${a.at}! ${a.act}!`,
    ],
    [
      (a) => `${a.short}! No, wait — ${a.what}, somewhere near ${a.at}!`,
      (a) => `${a.short}! They're around ${a.at} now! ${a.what}, I think!`,
    ],
  ],
  contactStill: [
    [
      (a) => `${a.pl}, this is ${a.me}, contact unchanged: ${a.what}, grid ${a.at}.`,
      (a) => `${a.me}, enemy still at grid ${a.at}, ${a.what}.`,
    ],
    [(a) => `${a.short}, they're still there, ${a.what}, around ${a.at}!`],
    [(a) => `${a.short}! Still there, near ${a.at}! They won't let up!`],
  ],
  casualty: [
    [
      (a) => `${a.pl}, this is ${a.me}, ${a.lost} down, ${a.left} left.`,
      (a) => `${a.me}, we took casualties: ${a.lost} down, ${a.left} still up.`,
    ],
    [
      (a) => `${a.short}, taking casualties! ${a.lost} down, ${a.left} left!`,
      (a) => `${a.short}, man down! Lost ${a.lost}, ${a.left} still standing!`,
    ],
    [
      (a) => `${a.short}! We're losing people! ${a.left} left, maybe less!`,
      (a) => `${a.short}! Getting chewed up here! ${a.lost} down — I think ${a.left} left!`,
      (a) => `${a.short}! Too many down! Maybe ${a.left} of us still fighting!`,
    ],
  ],
  fire: [
    [(a) => `${a.pl}, this is ${a.me}, taking fire${a.from}.`, (a) => `${a.me}, taking small arms fire${a.from}.`],
    [(a) => `${a.short}, under fire${a.from}!`, (a) => `${a.short}, taking heavy fire${a.from}!`],
    [
      (a) => `${a.short}! Taking fire${a.wrongFrom}!! Correction,${a.from}!!`,
      (a) => `${a.short}! Contact${a.wrongFrom} — no, wait,${a.from}!!`,
      (a) => `${a.short}! We're pinned${a.from}, can't move!`,
    ],
  ],
  fireUnknown: [
    [(a) => `${a.pl}, this is ${a.me}, taking fire, direction unknown.`],
    [(a) => `${a.short}, under fire, can't spot the shooters!`],
    [
      (a) => `${a.short}! Taking fire from everywhere, can't tell where!!`,
      (a) => `${a.short}! Shots from all sides, we're pinned!!`,
    ],
  ],
  arty: [
    [(a) => `${a.pl}, this is ${a.me}, artillery landing on us at ${a.here}.`],
    [(a) => `${a.short}! Incoming artillery at ${a.here}!`, (a) => `${a.short}! Shells dropping on ${a.here}!`],
    [
      (a) => `${a.short}! Artillery right on top of us at ${a.here}!!`,
      (a) => `${a.short}! Shells everywhere at ${a.here}, we're getting pounded!!`,
    ],
  ],
  sitrep: [
    [(a) => `${a.pl}, this is ${a.me}, at ${a.here}, ${a.task}. ${a.n}${a.ride}${a.mood}.`],
    [
      (a) => `${a.short}, at ${a.here}, ${a.task}! ${a.n}${a.ride}${a.mood}!`,
      (a) => `${a.short}, ${a.here}, ${a.task} — ${a.n}${a.ride}${a.mood}!`,
    ],
    [
      (a) => `${a.short}! Somewhere around ${a.here}, ${a.task}! ${a.n}${a.ride}${a.mood}!`,
      (a) => `${a.short}! At ${a.here}, ${a.task} — ${a.n}${a.ride}${a.mood}!`,
    ],
  ],
  sitrepBusy: [
    [
      (a) => `${a.short}, in contact, stand by!`,
      (a) => `${a.short}! Busy, we're in a fight — stand by!`,
      (a) => `${a.short}! Can't talk right now, in contact — wait one!`,
    ],
  ],
  checkin: [
    [(a) => `${a.pl}, this is ${a.me}, read you loud and clear.`, (a) => `${a.me}, here. All quiet.`],
    [(a) => `${a.short}, still here!`, (a) => `${a.short}, reading you — hanging in!`],
    [
      (a) => `${a.short}! Still alive, barely!`,
      (a) => `${a.short}! Can't talk, still here!`,
      (a) => `${a.short}! Yeah, still on the net — it's chaos here!`,
    ],
  ],
  leader: [
    [(a) => `${a.pl}, this is ${a.me}. Our leader is down, I'm taking over. ${a.n}.`],
    [
      (a) => `${a.short}, the leader's down! I've got it now! ${a.n}!`,
      (a) => `${a.short}, leader's hit! I'm on the radio now, ${a.n}!`,
    ],
    [
      (a) => `${a.short}! Leader's out! I got the radio — ${a.n} left, I think!`,
      (a) => `${a.short}! Commander's down!! I'm taking over, ${a.n} — what do we do?!`,
    ],
  ],
  dismounted: [
    [
      (a) => `${a.pl}, this is ${a.me}, we've left ${a.car}. On foot at ${a.here}.`,
      (a) => `${a.me}, we're out of ${a.car}, on foot now, ${a.here}.`,
    ],
    [(a) => `${a.short}, we're out of ${a.car}! On foot at ${a.here}!`],
    [
      (a) => `${a.short}! Ditched ${a.car}! We're on foot around ${a.here}!`,
      (a) => `${a.short}! Bailed out of ${a.car}, on foot at ${a.here}!`,
    ],
  ],
  joined: [
    [
      (a) => `${a.pl}, this is ${a.me}. The last man of ${a.other} has joined us, we are ${a.left} now.`,
      (a) => `${a.me}, we've picked up the last man of ${a.other}. We are ${a.left} now.`,
    ],
    [
      (a) => `${a.short}, the last man of ${a.other} is with us! We're ${a.left} now!`,
      (a) => `${a.short}, got the last man of ${a.other}! ${a.left} of us now!`,
    ],
    [
      (a) => `${a.short}! Last guy from ${a.other} ran into us! ${a.left} of us left now!`,
      (a) => `${a.short}! Picked up a survivor from ${a.other} — ${a.left} of us!`,
    ],
  ],
  mounted: [
    [
      (a) => `${a.pl}, this is ${a.me}, mounted up, we're in ${a.car}, ${a.here}.`,
      (a) => `${a.me}, everybody aboard ${a.car}, ${a.here}.`,
    ],
    [(a) => `${a.short}, in ${a.car}, ${a.here}!`],
    [(a) => `${a.short}! Piled into ${a.car}, ${a.here}!`],
  ],
};

const RU: Lines = {
  join: [
    [(a) => `${a.pl}, я ${a.me}${a.kind}, на связи. Нахожусь в ${a.here}, ${a.n}${a.ride}.`],
    [(a) => `${a.short}, на связи! Мы в ${a.here}, ${a.n}${a.ride}.`],
    [(a) => `${a.short}! На связи, ${a.here}, ${a.n}${a.ride} — у нас тут жарко!`],
  ],
  ack: [
    [(a) => `${a.pl}, я ${a.me}, ${a.task}.`, (a) => `${a.me}, принял, ${a.task}.`],
    [
      (a) => `${a.short}, принял, ${a.task}.`,
      (a) => `${a.short}, понял. ${a.task}.`,
      (a) => `${a.short}, есть — ${a.task}!`,
    ],
    [
      (a) => `${a.short}! Понял, ${a.task}!`,
      (a) => `${a.short}! Слышу — ${a.task}, делаем что можем!`,
      (a) => `${a.short}! Да-да, принял, ${a.task}!`,
    ],
  ],
  refuse: [
    [(a) => `${a.pl}, я ${a.me}, не могу, ${a.reason}.`],
    [(a) => `${a.short}, не можем! ${a.reason}!`, (a) => `${a.short}, никак — ${a.reason}!`],
    [(a) => `${a.short}! Не выйдет — ${a.reason}!`, (a) => `${a.short}! Невозможно, ${a.reason}!`],
  ],
  defending: [
    [
      (a) => `${a.pl}, я ${a.me}, вышли в ${a.at}, занимаем оборону${a.watch}.`,
      (a) => `${a.me}, мы в ${a.at}. Занимаем оборону${a.watch}.`,
    ],
    [
      (a) => `${a.short}, дошли до ${a.at}, закрепляемся${a.watch}!`,
      (a) => `${a.short}, добрались до ${a.at}, занимаем укрытия${a.watch}!`,
    ],
    [
      (a) => `${a.short}! Добрались до ${a.at}, вжимаемся в землю${a.watch}!`,
      (a) => `${a.short}! Мы в ${a.at}, держимся как можем${a.watch}!`,
    ],
  ],
  defendingHere: [
    [
      (a) => `${a.pl}, я ${a.me}, мы на месте, ${a.at}, занимаем оборону${a.watch}.`,
      (a) => `${a.me}, уже в ${a.at}. Занимаем оборону${a.watch}.`,
    ],
    [
      (a) => `${a.short}, уже в ${a.at}, закрепляемся${a.watch}!`,
      (a) => `${a.short}, остаёмся в ${a.at}, держим${a.watch}!`,
    ],
    [
      (a) => `${a.short}! Уже в ${a.at}, никуда не уходим${a.watch}!`,
      (a) => `${a.short}! Окапываемся тут, в ${a.at}, еле держимся${a.watch}!`,
    ],
  ],
  leg: [
    [
      (a) => `${a.pl}, я ${a.me}, прошли точку ${a.leg}, ${a.at}. Идём дальше.`,
      (a) => `${a.me}, точка ${a.leg}, ${a.at}, продолжаем движение.`,
    ],
    [
      (a) => `${a.short}, точка ${a.leg}, ${a.at}, идём дальше!`,
      (a) => `${a.short}, прошли ${a.leg} в ${a.at}, не останавливаемся!`,
    ],
    [
      (a) => `${a.short}! Точка ${a.leg}, район ${a.at}, двигаемся дальше!`,
      (a) => `${a.short}! Проскочили ${a.leg}, ${a.at} — идём!`,
    ],
  ],
  skip: [
    [(a) => `${a.pl}, я ${a.me}, к точке ${a.leg}, ${a.at}, не пройти. Пропускаем её, идём дальше.`],
    [(a) => `${a.short}, к точке ${a.leg}, ${a.at}, не пройти, идём дальше!`],
    [
      (a) => `${a.short}! К ${a.leg} не подойти, пропускаем ${a.at}, идём дальше!`,
      (a) => `${a.short}! Точка ${a.leg} закрыта, ${a.at} — обходим!`,
    ],
  ],
  patrolStart: [
    [
      (a) => `${a.pl}, я ${a.me}, вышли на маршрут, ${a.at}, начинаем обход.`,
      (a) => `${a.me}, мы в ${a.at}. Начинаем обход.`,
    ],
    [(a) => `${a.short}, в ${a.at}, начинаем обход!`],
    [(a) => `${a.short}! В ${a.at}, начинаем обход — неспокойно тут!`],
  ],
  patrolLap: [
    [
      (a) => `${a.pl}, я ${a.me}, обход закончили, снова в ${a.at}. Идём на следующий круг.`,
      (a) => `${a.me}, круг пройден, мы в ${a.at}. Продолжаем.`,
    ],
    [(a) => `${a.short}, круг пройден, ${a.at}, продолжаем!`],
    [(a) => `${a.short}! Снова в ${a.at}, круг прошли, идём дальше!`],
  ],
  arrived: [
    [(a) => `${a.pl}, я ${a.me}, вышли в ${a.at}.`, (a) => `${a.me}, на месте, ${a.at}.`],
    [(a) => `${a.short}, мы в ${a.at}.`, (a) => `${a.short}, дошли до ${a.at}!`],
    [
      (a) => `${a.short}! Добрались до ${a.at}, переводим дух!`,
      (a) => `${a.short}! Мы в ${a.at}! Не знаю, долго ли продержимся!`,
    ],
  ],
  stuck: [
    [(a) => `${a.pl}, я ${a.me}, к ${a.at} не пройти. Встали в ${a.here}.`],
    [(a) => `${a.short}, к ${a.at} не пробиться! Встали в ${a.here}!`],
    [
      (a) => `${a.short}! Перекрыто, к ${a.at} не пройти! Застряли в ${a.here}!`,
      (a) => `${a.short}! Нет пути к ${a.at}! Нас зажали в ${a.here}!`,
    ],
  ],
  clear: [
    [(a) => `${a.pl}, я ${a.me}, осмотрели ${a.at}, никого.`],
    [(a) => `${a.short}, проверили ${a.at}, никого — пока тихо!`],
    [(a) => `${a.short}! В ${a.at} пусто, ушли — или затаились!`],
  ],
  contact: [
    [
      (a) => `${a.pl}, я ${a.me}, вижу противника: ${a.what}, квадрат ${a.at}. ${a.act}.`,
      (a) => `${a.me}, контакт. ${a.what}, квадрат ${a.at}. ${a.act}.`,
    ],
    [
      (a) => `${a.short}, контакт! ${a.what}, район ${a.at}! ${a.act}!`,
      (a) => `${a.short}, противник — ${a.what}, возле ${a.at}! ${a.act}!`,
    ],
    [
      (a) => `${a.short}! Они повсюду! ${a.what}, где-то у ${a.at}!`,
      (a) => `${a.short}! Контакт!! ${a.what} — может, больше — район ${a.at}!`,
      (a) => `${a.short}! Противник у ${a.at}, похоже, ${a.what}! ${a.act}!`,
    ],
  ],
  // Контакт в сети уже известен: подтверждение, уточнение, «всё ещё там».
  contactConfirm: [
    [
      (a) => `${a.pl}, я ${a.me}, контакт подтверждаю, квадрат ${a.at}. Тоже наблюдаем.`,
      (a) => `${a.me}, подтверждаю, противника в квадрате ${a.at} тоже видим. ${a.act}.`,
    ],
    [
      (a) => `${a.short}, подтверждаю, тоже их видим, район ${a.at}! ${a.act}!`,
      (a) => `${a.short}, тех, что возле ${a.at}, мы тоже видим! ${a.act}!`,
    ],
    [
      (a) => `${a.short}! Да, видим их! Где-то у ${a.at}!`,
      (a) => `${a.short}! Те же самые, район ${a.at}, по нам тоже работают!`,
    ],
  ],
  contactUpdate: [
    [
      (a) => `${a.pl}, я ${a.me}, уточняю по контакту: ${a.what}, квадрат ${a.at}. ${a.act}.`,
      (a) => `${a.me}, уточнение по контакту. ${a.what}, квадрат ${a.at}. ${a.act}.`,
    ],
    [
      (a) => `${a.short}, уточняю! ${a.what}, район ${a.at}! ${a.act}!`,
      (a) => `${a.short}, поправка — ${a.what}, возле ${a.at}! ${a.act}!`,
    ],
    [
      (a) => `${a.short}! Нет, стой — ${a.what}, где-то у ${a.at}!`,
      (a) => `${a.short}! Они теперь у ${a.at}! Похоже, ${a.what}!`,
    ],
  ],
  contactStill: [
    [
      (a) => `${a.pl}, я ${a.me}, по контакту без изменений: ${a.what}, квадрат ${a.at}.`,
      (a) => `${a.me}, противник всё ещё в квадрате ${a.at}, ${a.what}.`,
    ],
    [(a) => `${a.short}, они всё ещё там, ${a.what}, район ${a.at}!`],
    [(a) => `${a.short}! Всё ещё там, у ${a.at}! Не отстают!`],
  ],
  casualty: [
    [
      (a) => `${a.pl}, я ${a.me}, потери: ${a.lost}. В строю ${a.left}.`,
      (a) => `${a.me}, несём потери: выбыло ${a.lost}, в строю ${a.left}.`,
    ],
    [
      (a) => `${a.short}, несём потери! Минус ${a.lost}, осталось ${a.left}!`,
      (a) => `${a.short}, людей выбивает! Минус ${a.lost}, нас ${a.left}!`,
    ],
    [
      (a) => `${a.short}! Теряем людей! Осталось ${a.left}, может, меньше!`,
      (a) => `${a.short}! Нас тут крошат! Минус ${a.lost} — вроде ${a.left} осталось!`,
      (a) => `${a.short}! Слишком много выбыло! Человек ${a.left} ещё держится!`,
    ],
  ],
  fire: [
    [(a) => `${a.pl}, я ${a.me}, по нам ведут огонь${a.from}.`, (a) => `${a.me}, обстреливают${a.from}.`],
    [(a) => `${a.short}, под огнём${a.from}!`, (a) => `${a.short}, по нам плотный огонь${a.from}!`],
    [
      (a) => `${a.short}! Бьют${a.wrongFrom}!! Отставить,${a.from}!!`,
      (a) => `${a.short}! Огонь${a.wrongFrom} — нет, стоп,${a.from}!!`,
      (a) => `${a.short}! Нас прижали${a.from}, головы не поднять!`,
    ],
  ],
  fireUnknown: [
    [(a) => `${a.pl}, я ${a.me}, по нам ведут огонь, направление не ясно.`],
    [(a) => `${a.short}, под огнём, не видим откуда!`],
    [
      (a) => `${a.short}! Бьют со всех сторон, не понять откуда!!`,
      (a) => `${a.short}! Огонь отовсюду, нас прижали!!`,
    ],
  ],
  arty: [
    [(a) => `${a.pl}, я ${a.me}, нас накрывает артиллерия, ${a.here}.`],
    [(a) => `${a.short}! Артиллерия по нам, ${a.here}!`, (a) => `${a.short}! Мины ложатся по ${a.here}!`],
    [
      (a) => `${a.short}! Арта прямо по нам, ${a.here}!!`,
      (a) => `${a.short}! Накрывает плотно в ${a.here}, головы не поднять!!`,
    ],
  ],
  sitrep: [
    [(a) => `${a.pl}, я ${a.me}, нахожусь в ${a.here}, ${a.task}. ${a.n}${a.ride}${a.mood}.`],
    [
      (a) => `${a.short}, ${a.here}, ${a.task}! ${a.n}${a.ride}${a.mood}!`,
      (a) => `${a.short}, мы в ${a.here}, ${a.task} — ${a.n}${a.ride}${a.mood}!`,
    ],
    [
      (a) => `${a.short}! Где-то в ${a.here}, ${a.task}! ${a.n}${a.ride}${a.mood}!`,
      (a) => `${a.short}! В ${a.here}, ${a.task} — ${a.n}${a.ride}${a.mood}!`,
    ],
  ],
  sitrepBusy: [
    [
      (a) => `${a.short}, в бою, ждите!`,
      (a) => `${a.short}! Не до доклада, у нас бой — ждите!`,
      (a) => `${a.short}! Ведём бой, не могу говорить, ждите!`,
    ],
  ],
  checkin: [
    [(a) => `${a.pl}, я ${a.me}, слышу вас хорошо.`, (a) => `${a.me}, на связи. Всё тихо.`],
    [(a) => `${a.short}, ещё держимся!`, (a) => `${a.short}, на связи — держимся!`],
    [
      (a) => `${a.short}! Живы ещё, еле-еле!`,
      (a) => `${a.short}! Некогда говорить, мы тут!`,
      (a) => `${a.short}! Да, на связи — тут полный бардак!`,
    ],
  ],
  leader: [
    [(a) => `${a.pl}, я ${a.me}. Командир выбыл, принял командование. ${a.n}.`],
    [
      (a) => `${a.short}, командир выбыл! Теперь я за него! ${a.n}!`,
      (a) => `${a.short}, командира задело! Я на связи, ${a.n}!`,
    ],
    [
      (a) => `${a.short}! Командира срубили! Рация у меня — вроде ${a.n}!`,
      (a) => `${a.short}! Командир выбыл!! Я за него, ${a.n} — что нам делать?!`,
    ],
  ],
  dismounted: [
    [
      (a) => `${a.pl}, я ${a.me}, оставили ${a.car}. Дальше пешком, мы в ${a.here}.`,
      (a) => `${a.me}, спешились, ${a.car} оставили. Мы в ${a.here}.`,
    ],
    [(a) => `${a.short}, оставили ${a.car}! Мы пешком, ${a.here}!`],
    [
      (a) => `${a.short}! Бросили ${a.car}! Идём пешком, район ${a.here}!`,
      (a) => `${a.short}! Выскочили из ${a.car}, мы пешком в ${a.here}!`,
    ],
  ],
  joined: [
    [
      (a) => `${a.pl}, я ${a.me}. К нам вышел последний из ${a.other}, теперь нас ${a.left}.`,
      (a) => `${a.me}, подобрали последнего из ${a.other}. Теперь нас ${a.left}.`,
    ],
    [
      (a) => `${a.short}, последний из ${a.other} у нас! Нас теперь ${a.left}!`,
      (a) => `${a.short}, к нам прорвался последний из ${a.other}! Нас ${a.left}!`,
    ],
    [
      (a) => `${a.short}! Последний из ${a.other} к нам выбежал! Нас теперь ${a.left}!`,
      (a) => `${a.short}! Подобрали выжившего из ${a.other} — нас ${a.left}!`,
    ],
  ],
  mounted: [
    [
      (a) => `${a.pl}, я ${a.me}, погрузились, мы${a.ride}, ${a.here}.`,
      (a) => `${a.me}, все на борту. Мы${a.ride}, ${a.here}.`,
    ],
    [(a) => `${a.short}, погрузились, мы${a.ride}, ${a.here}!`],
    [(a) => `${a.short}! Заскочили в ${a.car}, ${a.here}!`],
  ],
};

const ACK: Record<Locale, Record<string, string>> = {
  en: {
    move: "moving",
    "move.slow": "moving at a walk",
    patrol: "moving to the route",
    defend: "moving to the defence point",
    "defend.line": "moving to the defence line",
    sd: "going in",
    withdraw: "pulling back",
    regroup: "making a run for the nearest squad",
    "roe.green": "free to engage",
    "roe.yellow": "returning fire only",
    "roe.red": "holding fire",
    "": "will do",
  },
  ru: {
    move: "выдвигаемся",
    "move.slow": "выдвигаемся шагом",
    patrol: "выходим на маршрут",
    defend: "выдвигаемся на место обороны",
    "defend.line": "выдвигаемся на рубеж обороны",
    sd: "идём на штурм",
    withdraw: "отходим",
    regroup: "бегу к ближайшей группе",
    "roe.green": "огонь свободный",
    "roe.yellow": "огонь только в ответ",
    "roe.red": "огонь не открываем",
    "": "выполняем",
  },
};
const TASK: Record<Locale, Record<string, string>> = {
  en: {
    hold: "holding",
    move: "on the move",
    defend: "defending",
    search: "searching the area",
    patrol: "on patrol",
    fight: "in contact",
  },
  ru: {
    hold: "стоим на месте",
    move: "в движении",
    defend: "держим оборону",
    search: "прочёсываем район",
    patrol: "патрулируем",
    fight: "ведём бой",
  },
};
const REASON: Record<Locale, Record<string, string>> = {
  en: {
    pinned: "we're pinned down",
    mounted: "we stay with the vehicle",
    broken: "we're done here",
    cannot: "can't do that",
    notalone: "I'm not alone here any more",
  },
  ru: {
    pinned: "нас прижали огнём",
    mounted: "остаёмся с машиной",
    broken: "с нас хватит",
    cannot: "это невозможно",
    notalone: "я здесь уже не один",
  },
};

const cap = (s: string) => {
  // First letter of every sentence, so fragments can be reused anywhere.
  return s.replace(/(^|[.!?]\s+)(\p{Ll})/gu, (_, a: string, b: string) => a + b.toUpperCase());
};

function ackName(order: OpforEntry): string {
  const name = orderName(order.kind, order.data);
  if (name === "move" && order.data.slow) return "move.slow";
  return name === "defend" && order.data.pts ? "defend.line" : name;
}

/** By `rep`, see CONTACT_AGAIN. */
const CONTACT_LINE = ["contact", "contactConfirm", "contactUpdate", "contactStill"];

/** The sentence a leader says. `order` is what he answers, when he answers something; `other` the squad in `who`. */
export function wordReport(
  e: OpforEntry,
  g: Who,
  order: OpforEntry | undefined,
  l: Locale,
  other?: Who,
): string {
  const d: OpforData = e.data;
  const kind =
    e.kind === "arrived" && order?.kind === "defend"
      ? d.moved === 0 ? "defendingHere" : "defending"
      : e.kind === "leg" && order?.data.cycle
        ? d.lap ? "patrolLap" : "patrolStart"
        : e.kind === "ride"
          ? d.veh === 1 ? "mounted" : "dismounted"
          : e.kind === "fire" && (d.dir === undefined || d.dir < 0)
            ? "fireUnknown"
            : e.kind === "sitrep" && d.busy === 1
              ? "sitrepBusy"
              : e.kind === "contact"
                ? CONTACT_LINE[d.rep ?? 0]
                : e.kind;
  const table = (l === "ru" ? RU : EN)[kind];
  if (!table) return "";
  const tone = Math.min(d.tone ?? 0, table.length - 1);
  const lines = table[tone];
  const ru = l === "ru";
  const v = d.v ?? e.seq;
  const moodLines =
    d.mood === 1
      ? ru ? [", люди на пределе", ", бойцы вымотаны"] : [", the men are shaken", ", morale is low"]
      : d.mood === 2
        ? ru ? [", мы тут разваливаемся", ", держимся из последних сил"] : [", we're falling apart here", ", barely holding together"]
        : [];
  const wrongDeg = d.wdir !== undefined ? d.wdir : d.dir !== undefined && d.dir >= 0 ? (d.dir + 90) % 360 : -1;

  const route = order ? orderPoints(order.data) : [];
  const point = d.leg === undefined ? undefined : route[d.leg - 1];
  const target = point
    ? grid(point.x, point.z)
    : d.x !== undefined && d.z !== undefined
      ? grid(d.x, d.z)
      : order?.data.x !== undefined && order.data.z !== undefined
        ? grid(order.data.x, order.data.z)
        : "";
  const here =
    d.px !== undefined && d.pz !== undefined
      ? grid(d.px, d.pz)
      : g.pos
        ? grid(g.pos.x, g.pos.z)
        : "?";
  const ackKey = !order ? "" : order.kind === "roe" ? `roe.${order.data.roe}` : ackName(order);
  const n = d.n;
  const called = gameName(d.name, l);
  const car = vehicleShort(d.vn, l);
  const args: Args = {
    me: groupName(g, l),
    short: g.garrison ? groupName(g, l) : `${g.p}'${g.s}`,
    pl: PL_NAME[l],
    at: target || here,
    here,
    what: contactName(d.ct ?? "inf", d.cn ?? null, d.cv ?? null, l),
    act:
      d.act === "hold"
        ? ru ? "огонь не открываем" : "holding fire"
        : ru ? "ведём бой" : "engaging",
    from: d.dir !== undefined && d.dir >= 0 ? (ru ? ` ${compass(d.dir, l)}` : ` from the ${compass(d.dir, l)}`) : "",
    wrongFrom: wrongDeg >= 0 ? (ru ? ` ${compass(wrongDeg, l)}` : ` from the ${compass(wrongDeg, l)}`) : "",
    left: n === undefined ? "?" : String(n),
    lost: d.lost === undefined ? "?" : String(d.lost),
    task:
      e.kind === "ack"
        ? (ACK[l][ackKey] ?? ACK[l][""])
        : (TASK[l][d.task ?? "hold"] ?? TASK[l].hold),
    mood: moodLines.length ? moodLines[v % moodLines.length] : "",
    reason: REASON[l][d.reason ?? "cannot"] ?? REASON[l].cannot,
    n: n === undefined ? (ru ? "численность неизвестна" : "strength unknown") : men(n, l),
    kind: !called ? "" : `, ${d.name!.startsWith("#") ? inSentence(called) : called}`,
    ride: d.veh !== 1 ? "" : ru ? ` на ${vehicleIn(d.vn, l) ?? "технике"}` : `, in our ${car ?? "vehicle"}`,
    car: ru ? (car ?? "машину") : `our ${car ?? "vehicle"}`,
    other: other ? groupName(other, l) : ru ? "другой группы" : "another squad",
    leg: `${d.leg ?? "?"} ${ru ? "из" : "of"} ${route.length || "?"}`,
    watch: order?.data.dir === undefined ? "" : `, ${ru ? "смотрим на" : "watching"} ${lookName(order.data.dir, l)}`,
  };
  return cap(lines[(d.v ?? e.seq) % lines.length](args));
}

/** The PL's own order as he would say it. */
export function wordOrder(e: OpforEntry, g: Who, l: Locale): string {
  const d = e.data;
  const at = d.x !== undefined && d.z !== undefined ? grid(d.x, d.z) : "";
  const pts = orderPoints(d).map((p) => grid(p.x, p.z));
  const [pace, look] =
    l === "ru"
      ? [d.slow ? "шагом " : "", d.dir === undefined ? "" : `, наблюдение на ${lookName(d.dir, l)}`]
      : [d.slow ? " at a walk" : "", d.dir === undefined ? "" : `, watch ${lookName(d.dir, l)}`];
  // A long route is easier to see on the map than to read.
  const list = pts.length <= 4 ? pts.join(", ") : `${pts.slice(0, 2).join(", ")} … ${pts[pts.length - 1]}`;
  const via = pts.length <= 4 ? pts.slice(0, -1).join(", ") : pts.length - 1;
  const head = l === "ru" ? `${groupName(g, l)}, я ${PL_NAME.ru}, ` : `${groupName(g, l)}, this is ${PL_NAME.en}, `;
  const EN_ORDER: Record<string, string> = {
    move: pts.length > 1 ? `move${pace} to grid ${at} via ${via}${pts.length > 4 ? " points" : ""}.` : `move${pace} to grid ${at}.`,
    patrol: `patrol${pace}, round and round: ${list}.`,
    defend: d.pts ? `defend the line ${pts.join(" to ")}${look}.` : `defend grid ${at}, radius ${d.r} m${look}.`,
    sd: `assault grid ${at}.`,
    withdraw: `break contact, withdraw to grid ${at}.`,
    regroup: "get out of there, run to the nearest squad and join them.",
    "roe.green": "fire at will.",
    "roe.yellow": "return fire only.",
    "roe.red": "hold your fire.",
    sitrep: "send SITREP.",
    checkin: "radio check.",
  };
  const RU_ORDER: Record<string, string> = {
    move: pts.length > 1 ? `выдвигайтесь ${pace}в квадрат ${at} через ${via}${pts.length > 4 ? " точек" : ""}.` : `выдвигайтесь ${pace}в квадрат ${at}.`,
    patrol: `патрулируйте ${pace}по кругу: ${list}.`,
    defend: d.pts ? `оборона по линии ${pts.join(" – ")}${look}.` : `оборона, квадрат ${at}, радиус ${d.r} м${look}.`,
    sd: `штурм, квадрат ${at}.`,
    withdraw: `выходите из боя, отход в квадрат ${at}.`,
    regroup: "уходи оттуда, бегом к ближайшей группе, дальше ты с ними.",
    "roe.green": "огонь по готовности.",
    "roe.yellow": "огонь только в ответ.",
    "roe.red": "огонь не открывать.",
    sitrep: "доложите обстановку.",
    checkin: "проверка связи.",
  };
  const key = e.kind === "roe" ? `roe.${d.roe}` : orderName(e.kind, d);
  return head + ((l === "ru" ? RU_ORDER : EN_ORDER)[key] ?? "");
}

/** HQ's artillery fire mission request to Hammer / Молот. */
export function wordStrikeOrder(e: OpforEntry, l: Locale): string {
  const d = e.data;
  const at = d.x !== undefined && d.z !== undefined ? grid(d.x, d.z) : "?";
  const r = d.r ?? 0;
  const n = roundsWord(d.n ?? 1, l);
  const line = !!d.pts;
  const dir = String(d.dir ?? 0).padStart(3, "0");
  if (l === "ru") {
    if (line) {
      return `${BATTERY_NAME.ru}, я ${PL_NAME.ru}. Цель — квадрат ${at}, рубеж ${r}\u00a0м, азимут ${dir}, ОФ, беглым ${n}. Огонь по готовности.`;
    }
    return `${BATTERY_NAME.ru}, я ${PL_NAME.ru}. Цель — квадрат ${at}, радиус ${r}\u00a0м, ОФ, беглым ${n}. Огонь по готовности.`;
  }
  if (line) {
    return `${BATTERY_NAME.en}, this is ${PL_NAME.en}. Fire mission, grid ${at}, linear target ${r} meters, bearing ${dir}, HE, ${n}. Fire for effect.`;
  }
  return `${BATTERY_NAME.en}, this is ${PL_NAME.en}. Fire mission, grid ${at}, radius ${r} meters, HE, ${n}. Fire for effect.`;
}

/** Hammer's / Молота radio replies during a fire mission. */
export function wordStrikeReport(e: OpforEntry, l: Locale): string {
  const d = e.data;
  const ru = l === "ru";
  switch (e.kind) {
    case "strike_ack":
      return ru
        ? `${PL_NAME.ru}, я ${BATTERY_NAME.ru}. Принял, готовлю данные.`
        : `${PL_NAME.en}, this is ${BATTERY_NAME.en}. Fire mission, stand by.`;
    case "strike_shot": {
      const eta = secondsWord(d.eta ?? 45, l);
      return ru
        ? `${PL_NAME.ru}, я ${BATTERY_NAME.ru}. Залп дан, полётное время ${eta}.`
        : `${PL_NAME.en}, this is ${BATTERY_NAME.en}. Shot, rounds complete, time of flight ${eta}.`;
    }
    case "strike_splash":
      if (d.rem === 0) {
        return ru ? "Падение! Боекомплект израсходован." : "Splash, over. Rounds expended.";
      }
      return ru ? "Падение!" : "Splash, over.";
    case "strike_ready": {
      if (d.rem !== undefined && d.rem > 0) {
        const left = roundsWord(d.rem, l);
        return ru
          ? `${PL_NAME.ru}, я ${BATTERY_NAME.ru}. Батарея к огню готова, остаток ${left}.`
          : `${PL_NAME.en}, this is ${BATTERY_NAME.en}. Battery ready, ${left} remaining.`;
      }
      return ru
        ? `${PL_NAME.ru}, я ${BATTERY_NAME.ru}. Батарея к огню готова.`
        : `${PL_NAME.en}, this is ${BATTERY_NAME.en}. Battery ready, over.`;
    }
    default:
      return "";
  }
}
