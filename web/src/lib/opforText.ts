import type { Locale } from "@/lib/i18n";
import placeNames from "@/lib/placeNames.json";
import type { OpforData, OpforEntry } from "@/lib/opforTypes";
import type { OpforGroup } from "@/lib/opforState";

// Words the radio traffic. The game sends type, tone and values; the
// sentences live here, so they exist in both languages and can be improved
// without publishing the mod.

const NAMES = placeNames as unknown as Record<string, [string, string]>;

const COMPANY: Record<Locale, string[]> = {
  en: ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"],
  ru: ["Альфа", "Браво", "Чарли", "Дельта", "Эхо", "Фокстрот"],
};

type Who = Pick<OpforGroup, "garrison" | "c" | "p" | "s" | "place" | "pos">;

/** 4-digit reference as in game: metres / 10. */
export function grid(x: number, z: number): string {
  const f = (m: number) => String(Math.max(0, Math.floor(m / 10))).padStart(4, "0");
  return `${f(x)}\u00a0${f(z)}`; // no line break inside a grid reference
}

export function placeName(place: string | null, l: Locale): string | null {
  if (!place) return null;
  if (!place.startsWith("#")) return place;
  const hit = NAMES[place.slice(1).replace(/-UC$/, "")];
  return hit ? hit[l === "ru" ? 1 : 0] : null;
}

/** "Bravo 1'2", "Provins garrison". */
export function groupName(g: Who, l: Locale): string {
  if (g.garrison) {
    const place = placeName(g.place, l) ?? (g.pos ? grid(g.pos.x, g.pos.z) : "?");
    return l === "ru" ? `Гарнизон ${place}` : `${place} garrison`;
  }
  return `${COMPANY[l][(g.c - 1) % COMPANY[l].length]} ${g.p}'${g.s}`;
}

/** Map label: "1'2" is enough while everybody is in Bravo. */
export function groupShort(g: Who, l: Locale): string {
  if (g.garrison) return placeName(g.place, l) ?? "";
  const num = `${g.p}'${g.s}`;
  return g.c === 2 ? num : `${COMPANY[l][(g.c - 1) % COMPANY[l].length][0]} ${num}`;
}

const PL_NAME: Record<Locale, string> = { en: "Bravo-6", ru: "Браво-6" };

const COMPASS: Record<Locale, string[]> = {
  en: ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"],
  ru: ["с севера", "с северо-востока", "с востока", "с юго-востока", "с юга", "с юго-запада", "с запада", "с северо-запада"],
};
const compass = (deg: number, l: Locale) => COMPASS[l][Math.round(deg / 45) % 8];

function menEn(n: number) {
  return n === 1 ? "1 man" : `${n} men`;
}
function menRu(n: number) {
  const d = n % 10;
  const h = n % 100;
  return `${n} ${d >= 2 && d <= 4 && (h < 12 || h > 14) ? "человека" : "человек"}`;
}
export const men = (n: number, l: Locale) => (l === "ru" ? menRu(n) : menEn(n));

/** What was seen: "infantry, fireteam". */
export function contactName(type: string, count: number | null, l: Locale): string {
  const en = l !== "ru";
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
  left: string;
  lost: string;
  task: string;
  mood: string;
  reason: string;
  n: string;
}
/** One list per tone: calm, tense, panicked. A missing tone uses the one before it. */
type Lines = Record<string, Line[][]>;

const EN: Lines = {
  join: [[(a) => `${a.pl}, this is ${a.me}, on the net. Position ${a.here}, ${a.n}.`]],
  ack: [
    [(a) => `${a.pl}, this is ${a.me}, ${a.task}.`, (a) => `${a.me}, copy, ${a.task}.`],
    [(a) => `${a.short}, copy, ${a.task}.`, (a) => `${a.short}, roger. ${a.task}.`],
    [(a) => `${a.short}! Copy, ${a.task}!`],
  ],
  refuse: [
    [(a) => `${a.pl}, this is ${a.me}, negative, ${a.reason}.`],
    [(a) => `${a.short}, negative! ${a.reason}!`],
  ],
  // DEFEND: he reports moving (ack), then this once inside the radius. Already
  // inside it when the order comes: no ack, only the second line.
  defending: [
    [(a) => `${a.pl}, this is ${a.me}, reached ${a.at}, setting up defence.`, (a) => `${a.me}, we've reached ${a.at}. Setting up defence.`],
    [(a) => `${a.short}, we're at ${a.at}, digging in!`],
  ],
  defendingHere: [
    [(a) => `${a.pl}, this is ${a.me}, in position at ${a.at}, setting up defence.`, (a) => `${a.me}, we're already at ${a.at}. Setting up defence.`],
    [(a) => `${a.short}, already at ${a.at}, digging in!`],
  ],
  arrived: [
    [(a) => `${a.pl}, this is ${a.me}, reached ${a.at}.`, (a) => `${a.me}, in position at ${a.at}.`],
    [(a) => `${a.short}, we're at ${a.at}.`],
  ],
  stuck: [
    [(a) => `${a.pl}, this is ${a.me}, can't get to ${a.at}. Stopped at ${a.here}.`],
    [(a) => `${a.short}, no way through to ${a.at}!`],
  ],
  clear: [[(a) => `${a.pl}, this is ${a.me}, searched ${a.at}, nobody here.`]],
  contact: [
    [
      (a) => `${a.pl}, this is ${a.me}, enemy spotted, ${a.what}, grid ${a.at}. ${a.act}.`,
      (a) => `${a.me}, contact. ${a.what}, grid ${a.at}. ${a.act}.`,
    ],
    [(a) => `${a.short}, contact! ${a.what}, around ${a.at}! ${a.act}!`],
    [(a) => `${a.short}! They're all over us! ${a.what}, somewhere near ${a.at}!`],
  ],
  casualty: [
    [(a) => `${a.pl}, this is ${a.me}, ${a.lost} down, ${a.left} left.`],
    [(a) => `${a.short}, taking casualties! ${a.lost} down, ${a.left} left!`],
    [(a) => `${a.short}! We're losing people! ${a.left} left, maybe less!`],
  ],
  fire: [
    [(a) => `${a.pl}, this is ${a.me}, taking fire${a.from}.`],
    [(a) => `${a.short}, under fire${a.from}!`],
    [(a) => `${a.short}! We're pinned${a.from}, can't move!`],
  ],
  arty: [
    [(a) => `${a.pl}, this is ${a.me}, artillery landing on us at ${a.here}.`],
    [(a) => `${a.short}! Incoming artillery at ${a.here}!`],
  ],
  sitrep: [
    [(a) => `${a.pl}, this is ${a.me}, at ${a.here}, ${a.task}. ${a.n}${a.mood}.`],
    [(a) => `${a.short}, at ${a.here}, ${a.task}! ${a.n}${a.mood}!`],
  ],
  checkin: [
    [(a) => `${a.pl}, this is ${a.me}, read you loud and clear.`, (a) => `${a.me}, here. All quiet.`],
    [(a) => `${a.short}, still here!`],
  ],
  leader: [
    [(a) => `${a.pl}, this is ${a.me}. Our leader is down, I'm taking over. ${a.n}.`],
    [(a) => `${a.short}, the leader is dead! I've got it now! ${a.n}!`],
  ],
};

const RU: Lines = {
  join: [[(a) => `${a.pl}, я ${a.me}, на связи. Нахожусь в ${a.here}, ${a.n}.`]],
  ack: [
    [(a) => `${a.pl}, я ${a.me}, ${a.task}.`, (a) => `${a.me}, принял, ${a.task}.`],
    [(a) => `${a.short}, принял, ${a.task}.`, (a) => `${a.short}, понял. ${a.task}.`],
    [(a) => `${a.short}! Понял, ${a.task}!`],
  ],
  refuse: [
    [(a) => `${a.pl}, я ${a.me}, не могу, ${a.reason}.`],
    [(a) => `${a.short}, не можем! ${a.reason}!`],
  ],
  defending: [
    [(a) => `${a.pl}, я ${a.me}, вышли в ${a.at}, занимаем оборону.`, (a) => `${a.me}, мы в ${a.at}. Занимаем оборону.`],
    [(a) => `${a.short}, дошли до ${a.at}, закрепляемся!`],
  ],
  defendingHere: [
    [(a) => `${a.pl}, я ${a.me}, мы на месте, ${a.at}, занимаем оборону.`, (a) => `${a.me}, уже в ${a.at}. Занимаем оборону.`],
    [(a) => `${a.short}, уже в ${a.at}, закрепляемся!`],
  ],
  arrived: [
    [(a) => `${a.pl}, я ${a.me}, вышли в ${a.at}.`, (a) => `${a.me}, на месте, ${a.at}.`],
    [(a) => `${a.short}, мы в ${a.at}.`],
  ],
  stuck: [
    [(a) => `${a.pl}, я ${a.me}, к ${a.at} не пройти. Встали в ${a.here}.`],
    [(a) => `${a.short}, к ${a.at} не пробиться!`],
  ],
  clear: [[(a) => `${a.pl}, я ${a.me}, осмотрели ${a.at}, никого.`]],
  contact: [
    [
      (a) => `${a.pl}, я ${a.me}, вижу противника: ${a.what}, квадрат ${a.at}. ${a.act}.`,
      (a) => `${a.me}, контакт. ${a.what}, квадрат ${a.at}. ${a.act}.`,
    ],
    [(a) => `${a.short}, контакт! ${a.what}, район ${a.at}! ${a.act}!`],
    [(a) => `${a.short}! Они повсюду! ${a.what}, где-то у ${a.at}!`],
  ],
  casualty: [
    [(a) => `${a.pl}, я ${a.me}, потери: ${a.lost}. В строю ${a.left}.`],
    [(a) => `${a.short}, несём потери! Минус ${a.lost}, осталось ${a.left}!`],
    [(a) => `${a.short}! Теряем людей! Осталось ${a.left}, может, меньше!`],
  ],
  fire: [
    [(a) => `${a.pl}, я ${a.me}, по нам ведут огонь${a.from}.`],
    [(a) => `${a.short}, под огнём${a.from}!`],
    [(a) => `${a.short}! Нас прижали${a.from}, головы не поднять!`],
  ],
  arty: [
    [(a) => `${a.pl}, я ${a.me}, нас накрывает артиллерия, ${a.here}.`],
    [(a) => `${a.short}! Артиллерия по нам, ${a.here}!`],
  ],
  sitrep: [
    [(a) => `${a.pl}, я ${a.me}, нахожусь в ${a.here}, ${a.task}. ${a.n}${a.mood}.`],
    [(a) => `${a.short}, ${a.here}, ${a.task}! ${a.n}${a.mood}!`],
  ],
  checkin: [
    [(a) => `${a.pl}, я ${a.me}, слышу вас хорошо.`, (a) => `${a.me}, на связи. Всё тихо.`],
    [(a) => `${a.short}, ещё держимся!`],
  ],
  leader: [
    [(a) => `${a.pl}, я ${a.me}. Командир выбыл, принял командование. ${a.n}.`],
    [(a) => `${a.short}, командир убит! Теперь я за него! ${a.n}!`],
  ],
};

const ACK: Record<Locale, Record<string, string>> = {
  en: {
    move: "moving",
    defend: "moving to the defence point",
    sd: "going in",
    withdraw: "pulling back",
    resume: "returning to our task",
    "roe.green": "free to engage",
    "roe.yellow": "returning fire only",
    "roe.red": "holding fire",
    "": "will do",
  },
  ru: {
    move: "выдвигаемся",
    defend: "выдвигаемся на рубеж обороны",
    sd: "идём на штурм",
    withdraw: "отходим",
    resume: "возвращаемся к своей задаче",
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
  },
  ru: {
    pinned: "нас прижали огнём",
    mounted: "остаёмся с машиной",
    broken: "с нас хватит",
    cannot: "это невозможно",
  },
};

const cap = (s: string) => {
  // First letter of every sentence, so fragments can be reused anywhere.
  return s.replace(/(^|[.!?]\s+)(\p{Ll})/gu, (_, a: string, b: string) => a + b.toUpperCase());
};

/** The sentence a leader says. `order` is what he answers, when he answers something. */
export function wordReport(
  e: OpforEntry,
  g: Who,
  order: OpforEntry | undefined,
  l: Locale,
): string {
  const d: OpforData = e.data;
  const kind =
    e.kind === "arrived" && order?.kind === "defend"
      ? d.moved === 0 ? "defendingHere" : "defending"
      : e.kind;
  const table = (l === "ru" ? RU : EN)[kind];
  if (!table) return "";
  const tone = Math.min(d.tone ?? 0, table.length - 1);
  const lines = table[tone];
  const ru = l === "ru";

  const target =
    d.x !== undefined && d.z !== undefined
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
  const ackKey = order?.kind === "roe" ? `roe.${order.data.roe}` : (order?.kind ?? "");
  const n = d.n;
  const args: Args = {
    me: groupName(g, l),
    short: g.garrison ? groupName(g, l) : `${g.p}'${g.s}`,
    pl: PL_NAME[l],
    at: target || here,
    here,
    what: contactName(d.ct ?? "inf", d.cn ?? null, l),
    act:
      d.act === "hold"
        ? ru ? "огонь не открываем" : "holding fire"
        : ru ? "ведём бой" : "engaging",
    from: d.dir !== undefined && d.dir >= 0 ? (ru ? ` ${compass(d.dir, l)}` : ` from the ${compass(d.dir, l)}`) : "",
    left: n === undefined ? "?" : String(n),
    lost: d.lost === undefined ? "?" : String(d.lost),
    task:
      e.kind === "ack"
        ? (ACK[l][ackKey] ?? ACK[l][""])
        : (TASK[l][d.task ?? "hold"] ?? TASK[l].hold),
    mood: d.mood === 1 ? (ru ? ", люди на пределе" : ", the men are shaken") : "",
    reason: REASON[l][d.reason ?? "cannot"] ?? REASON[l].cannot,
    n: n === undefined ? (ru ? "численность неизвестна" : "strength unknown") : men(n, l),
  };
  return cap(lines[(d.v ?? e.seq) % lines.length](args));
}

/** The PL's own order as he would say it. */
export function wordOrder(e: OpforEntry, g: Who, l: Locale): string {
  const d = e.data;
  const at = d.x !== undefined && d.z !== undefined ? grid(d.x, d.z) : "";
  const head = l === "ru" ? `${groupName(g, l)}, я ${PL_NAME.ru}, ` : `${groupName(g, l)}, this is ${PL_NAME.en}, `;
  const EN_ORDER: Record<string, string> = {
    move: `move to grid ${at}.`,
    defend: `defend grid ${at}, radius ${d.r} m.`,
    sd: `assault grid ${at}.`,
    withdraw: `break contact, withdraw to grid ${at}.`,
    resume: "return to your original task.",
    "roe.green": "fire at will.",
    "roe.yellow": "return fire only.",
    "roe.red": "hold your fire.",
    sitrep: "send SITREP.",
    checkin: "radio check.",
  };
  const RU_ORDER: Record<string, string> = {
    move: `выдвигайтесь в квадрат ${at}.`,
    defend: `оборона, квадрат ${at}, радиус ${d.r} м.`,
    sd: `штурм, квадрат ${at}.`,
    withdraw: `выходите из боя, отход в квадрат ${at}.`,
    resume: "возвращайтесь к своей задаче.",
    "roe.green": "огонь по готовности.",
    "roe.yellow": "огонь только в ответ.",
    "roe.red": "огонь не открывать.",
    sitrep: "доложите обстановку.",
    checkin: "проверка связи.",
  };
  const key = e.kind === "roe" ? `roe.${d.roe}` : e.kind;
  return head + ((l === "ru" ? RU_ORDER : EN_ORDER)[key] ?? "");
}
