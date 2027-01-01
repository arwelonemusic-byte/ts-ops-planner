// Plays the game server's part of Opfor PL against a running planner, so the
// page can be built and tried without Arma. It runs a small fake war with
// its own true state and sends only what the leaders would report, late and
// sometimes wrong, the way the mod is meant to.
//
//   node scripts/opfor-mock-game.mjs [<CODE>] [--url http://localhost:3000] [--fast] [--quiet]
//
// Without a code it opens a new recorder session (local planner only).
//   --fast   everything happens 4 times quicker
//   --quiet  no player attack, groups only answer orders
//
// Commands while it runs: "kill 1'2" wipes a group silently, "lone 1'2" leaves
// one man (he says so; the order "regroup" sends him to the closest squad), "hurt 1'2" and "heal 1'2"
// take a man out and put him back on his feet, "attack 1'2"
// sends players at it, "arty 1'2", "gm 1'2" (Game Master takes it away),
// "truth" prints the real state, "invite" issues a new link, "drop" stops
// and restarts polling, "ride 2'3" lets a group leave its vehicle or get in,
// "car 1'2" makes it see a vehicle of the players, "away" plays a PL who was disconnected for over 5
// minutes and came back (ROE reset, orders kept), "off" is /opforpl off.
// "admin <text>" is a message from an admin in the game, "admins 0" lets them all leave (nobody
// answers the PL's messages then), "admins old" plays a mod that knows no messages.
// "posts 80" sends that many more fortifications and guns.
// "also 1'2" lets it see the player squad closest to it now, whatever the distance: known contacts are
// confirmed, corrected or passed over in silence.
// "reinforce" lets another squad arrive, which checks in on the radio.
// "morale 1'2 20" sets a unit's morale (0-100: >=55 strong, 25-54 shaken, <25 broken).
// "battery off" / "battery on" silences/restores Hammer (destroyed mortar), "battery rounds <n>" sets HE pool.
// Pass --near for a mission whose areas only spawn when players come near: the map starts empty, "area"
// brings the next few groups.
// Pass --no-arty to simulate a mission without enemy artillery.
//
// Credentials: PLANNER_USER / PLANNER_PASS from the environment, else from
// web/.env.local / web/.env (never printed).

import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const urlIdx = args.indexOf("--url");
const baseUrl = (urlIdx >= 0 ? args[urlIdx + 1] : "http://localhost:3000").replace(/\/$/, "");
const speed = args.includes("--fast") ? 4 : 1;
const quiet = args.includes("--quiet");
const noArty = args.includes("--no-arty");
const near = args.includes("--near");
let code = args.find((a, i) => !a.startsWith("--") && (urlIdx < 0 || i !== urlIdx + 1));

function envFromFiles(name) {
  const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const f of [".env.local", ".env"]) {
    try {
      const m = readFileSync(path.join(webDir, f), "utf8").match(new RegExp(`^${name}=(.*)$`, "m"));
      if (m) return m[1].trim().replace(/^["']|["']$/g, "");
    } catch {
      // File absent.
    }
  }
  return "";
}
const user = process.env.PLANNER_USER || envFromFiles("PLANNER_USER");
const pass = process.env.PLANNER_PASS || envFromFiles("PLANNER_PASS");
const headers = { "Content-Type": "application/json" };
if (user && pass) {
  headers.Authorization = "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");
}

if (!code) {
  if (!/\/\/(localhost|127\.0\.0\.1)(:|$)/.test(baseUrl)) {
    console.error("Give a session code when the planner is not local.");
    process.exit(1);
  }
  const res = await fetch(`${baseUrl}/api/replays`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      world: "Eden",
      terrainResource: "{0}worlds/Eden/Eden_supertexture.edds",
      startedAt: Math.floor(Date.now() / 1000),
      schemaVersion: 1,
    }),
  });
  if (!res.ok) {
    console.error(`Could not open a session: HTTP ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  code = (await res.json()).code;
}

// ---------------------------------------------------------------------------
// The fake war. Positions are world metres on Everon.
// ---------------------------------------------------------------------------

const rnd = (a, b) => a + Math.random() * (b - a);
const irnd = (a, b) => Math.floor(rnd(a, b + 1));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const bearing = (from, to) =>
  Math.round(((Math.atan2(to.x - from.x, to.z - from.z) * 180) / Math.PI + 360) % 360);
const later = (sec, fn) => setTimeout(fn, (sec * 1000) / speed);

let nextGid = 1;
function group(s, x, z, men, extra = {}) {
  return {
    gid: nextGid++, garrison: false, c: 2, p: s[0], s: s[1], x, z, home: { x, z }, men, start: men,
    veh: false, roe: "green", task: "patrol", target: null, order: null, morale: 100,
    leaderDownUntil: 0, cid: 0, contactAt: 0, contactPending: false, sdUntil: 0, gone: false,
    name: `${s[0]}'${s[1]}`, fallen: [], ...extra,
  };
}
const role = (n, name) => Array(n).fill(`#AR-Role_${name}`);
const SQUAD = [...role(1, "SquadLeader"), ...role(1, "AutomaticRifleman"), ...role(1, "AntiTank"), ...role(1, "AntiTankAssistant"), ...role(1, "SeniorRifleman"), ...role(1, "LightAT")];
function garrison(place, name, x, z, men, extra = {}) {
  return group([0, 0], x, z, men, { garrison: true, place, name, task: "hold", ...extra });
}
/** Where its men are: pairs in houses around the square, a few further out. */
function posts(g) {
  const out = [];
  for (let left = g.men, i = 0; left > 0; i++) {
    const n = Math.min(left, i % 3 === 0 ? 3 : 2);
    const r = 20 + ((i * 47) % 75);
    out.push(Math.round((g.x + Math.sin(i * 2.1) * r) / 20) * 20 + 10, Math.round((g.z + Math.cos(i * 2.1) * r) / 20) * 20 + 10, n);
    left -= n;
  }
  return out;
}
const groups = [
  group([1, 1], 5150, 6250, 8, { called: "#AR-Group_Squad", kit: [...SQUAD, ...role(2, "Rifleman")] }),
  group([1, 2], 5900, 5950, 5, { called: "#AR-Group_PlatoonHQ", kit: [...role(1, "PlatoonLeader"), ...role(1, "PlatoonSergeant"), ...role(1, "RadioOperator"), ...role(1, "Medic"), ...role(1, "Sharpshooter")] }),
  group([1, 3], 5480, 5600, 6, { type: "mg", called: "#AR-Group_NI_MGTeam", kit: [...role(2, "MachineGunner"), ...role(4, "AssistantMachineGunner")] }),
  group([2, 1], 4500, 7300, 9, { type: "sni", called: "Duo - Sharpshooters", kit: ["Marksman", "Marksman"] }),
  group([2, 2], 5050, 7350, 4, { type: "rec", called: "#AR-Group_ReconTeam", kit: role(4, "Scout") }),
  group([2, 3], 4900, 6800, 7, { veh: true, type: "arm", vn: "#AR-Vehicle_BTR70_Name", called: "#AR-Group_NoSuchName", kit: role(7, "Rifleman") }),
  group([3, 1], 6300, 6700, 6, { type: "med", called: "#AR-Group_MedicalSection", kit: role(6, "Medic") }),
  group([4, 1], 5250, 5900, 3, { type: "mg", fixed: true, task: "defend", called: "#AR-Group_NI_MGTeam", kit: [...role(1, "MachineGunner"), ...role(2, "AssistantMachineGunner")] }),
  group([4, 2], 5700, 6350, 2, { fixed: true, task: "defend", called: "#AR-Group_SentryTeam", kit: role(2, "Rifleman") }),
  garrison("#AR-MapLocation_Provins", "provins", 5450, 6020, 11),
  garrison("#AR-MapLocation_Montignac", "montignac", 4760, 7080, 14),
  garrison("#AR-MapLocation_Provins", "provins ne", 5640, 6190, 5, { side: 2 }),
  garrison("#AR-MapLocation_Provins", "provins ne 2", 5790, 6290, 3, { side: 2, no: 2 }),
  garrison(undefined, "garrison 1", 6050, 7050, 4, { no: 1 }),
];
/** Player squads, unknown to the PL. */
const players = [
  { name: "blue 1", x: 7200, z: 5400, men: 7, target: null },
  { name: "blue 2", x: 7300, z: 5300, men: 6, target: null },
];

/** A random man of it goes down. The page hears who with the next report that has an n. */
function fall(g) {
  g.men--;
  const up = [...(g.kit ?? [])];
  for (const role of g.fallen) up.splice(up.indexOf(role), 1);
  if (up.length) g.fallen.push(up[irnd(0, up.length - 1)]);
}
const inContact = (g) => players.some((p) => p.men > 0 && dist(p, g) < 350);
const moraleLevel = (g) => (g.morale < 25 ? 2 : g.morale < 55 ? 1 : 0);
const tone = (g) => moraleLevel(g);

// ---- prepared positions --------------------------------------------------

/** Fortifications and guns of the enemy side: fortification * 100 + weapon, x, z, bearing (lib/opforPosts.ts). */
const POSITIONS = [
  [111, 5258, 5904, 95], // nest with a PKM, crew 4'1
  [421, 5700, 6358, 10], // checkpoint with an NSV, crew 4'2
  [200, 5380, 6120, 330],
  [61, 5470, 5985, -1], // mortar in the open, Provins garrison
  [300, 4790, 7120, -1],
];
function somePositions(n) {
  const kinds = [111, 121, 121, 200, 300, 411, 421, 500, 600, 600, 600, 700, 861, 21, 31, 41, 52, 61, 71, 81];
  return Array.from({ length: n }, () => {
    const at = groups[irnd(0, groups.length - 1)].home;
    const kind = kinds[irnd(0, kinds.length - 1)];
    const turns = [300, 500, 700, 861, 61, 71].includes(kind);
    return [kind, Math.round(at.x + rnd(-350, 350)), Math.round(at.z + rnd(-350, 350)), turns ? -1 : irnd(0, 359)];
  });
}
function sendPositions(list) {
  for (let i = 0; i < list.length; i += 40) send("posts", null, { posts: list.slice(i, i + 40).flat() });
}

// ---- reports -------------------------------------------------------------

let nextOutId = 1;
let outbox = [];
const t0 = Date.now();
function send(kind, g, data = {}, re = null) {
  outbox.push({
    id: nextOutId++, kind, gid: g ? g.gid : 0, re, t: Date.now() - t0,
    data: g ? { tone: tone(g), v: irnd(0, 99), ...(g.garrison ? {} : ride(g)), ...(data.n !== undefined && !g.garrison ? { down: [...g.fallen] } : {}), ...data } : data,
  });
}
/** In every report, as in the mod. */
const ride = (g) => (g.veh ? { veh: 1, vn: g.vn } : { veh: 0 });
const here = (g) => ({ px: Math.round(g.x), pz: Math.round(g.z) });

/** Waits like a leader would, and says nothing if nobody is left to say it. */
function report(g, kind, make, re = null, wait = null) {
  let sec = wait ?? (inContact(g) ? rnd(8, 20) : rnd(2, 5));
  const lvl = moraleLevel(g);
  if (lvl === 1) sec *= 1.4;
  else if (lvl >= 2) sec *= 2.0;
  sec += Math.max(0, (g.leaderDownUntil - Date.now()) / 1000) * speed;
  later(sec, () => {
    if (g.men <= 0 || g.gone || g.host) return;
    const data = make();
    if (data) send(kind, g, data, re);
  });
}

/** What stands on the net about each player squad, as in TS_OpforContactNet.c but simpler: he knows which is which. */
const net = new Map();
let nextNid = 1;
const size = (n) => (n <= 2 ? 0 : n <= 5 ? 1 : n <= 12 ? 2 : 3);
/** What he adds to it: null = nothing the others haven't said. */
function tell(g, foe, said) {
  const now = Date.now();
  const known = net.get(foe);
  if (!known || now - known.at > 600_000 / speed) {
    const fresh = { nid: nextNid++, said, by: g, spoke: new Set([g]), at: now };
    net.set(foe, fresh);
    return { ...said, nid: fresh.nid };
  }
  const mine = known.by === g;
  const held = !mine && known.by.men > 0 && dist(known.by, foe) < 350;
  const better = !held || said.err <= known.said.err;
  const moved = dist(said, known.said) > Math.max(50, mine ? 0 : known.said.err);
  const more = !held && size(said.cn) !== size(known.said.cn);
  const rep = better && (moved || more) ? 2 : !known.spoke.has(g) ? 1 : now - known.at >= 180_000 / speed ? 3 : 0;
  if (!rep) return null;
  if (rep === 2) known.said = said;
  if (rep === 2 || !held) known.by = g;
  known.spoke.add(g);
  known.at = now;
  return { ...known.said, act: said.act, cid: said.cid, nid: known.nid, rep };
}

function seeEnemy(g) {
  if (g.contactPending || Date.now() - g.contactAt < 60_000 / speed) return;
  const lvl = moraleLevel(g);
  if (lvl >= 2 && Math.random() < 0.4) {
    g.contactAt = Date.now(); // broken unit forgot to report
    console.log(`  (truth) ${g.name} is broken, missed contact report`);
    return;
  }
  g.contactPending = true;
  const foe = players.filter((p) => p.men > 0).sort((a, b) => dist(a, g) - dist(b, g))[0];
  const fresh = Date.now() - g.contactAt > 180_000 / speed;
  if (fresh) g.cid++;
  report(g, "contact", () => {
    g.contactPending = false;
    g.contactAt = Date.now();
    const curLvl = moraleLevel(g);
    const err = curLvl >= 2 ? 220 : curLvl === 1 ? 110 : 40;
    const count =
      curLvl >= 2
        ? Math.max(foe.men + 2, Math.round(foe.men * rnd(1.8, 3.2)))
        : curLvl === 1
          ? Math.max(foe.men + 1, Math.round(foe.men * rnd(1.3, 2.0)))
          : Math.max(1, Math.round(foe.men * rnd(0.7, 1.15)));
    const line = tell(g, foe, {
      cid: g.cid, ct: "inf", cn: count, err,
      x: Math.round(foe.x + rnd(-err, err)), z: Math.round(foe.z + rnd(-err, err)),
      act: g.roe === "red" ? "hold" : "engage",
    });
    return line && { ...here(g), ...line };
  }, null, rnd(8, 15));
  later(120, () => { g.contactPending = false; });
}

function hit(g, n) {
  const lost = Math.min(g.men, n);
  if (lost <= 0) return;
  for (let i = 0; i < lost; i++) fall(g);
  const drop = Math.min(g.start <= 2 ? 30 : 200, (60 * lost) / g.start);
  g.morale = Math.max(0, g.morale - drop);
  if (g.men <= 0) {
    console.log(`  (truth) ${g.name} wiped out`);
    return;
  }
  g.lostSince = (g.lostSince ?? 0) + lost;
  if (Math.random() < 0.25) {
    g.morale = Math.max(0, g.morale - 15);
    g.leaderDownUntil = Date.now() + (rnd(30, 60) * 1000) / speed;
    console.log(`  (truth) ${g.name} lost its leader`);
    report(g, "leader", () => ({ n: g.men }), null, 2);
  }
  if (!g.casualtyPending) {
    g.casualtyPending = true;
    report(g, "casualty", () => {
      const said = g.lostSince;
      g.lostSince = 0;
      g.casualtyPending = false;
      return { lost: said, n: g.men };
    });
  }
}

// ---- orders --------------------------------------------------------------

/** Admins on the server, null = a mod from before the messages. */
let admins = 1;
const adminSays = (text, from = "GSO") =>
  outbox.push({ id: nextOutId++, kind: "msg", gid: 0, re: null, t: Date.now() - t0, data: { from, text } });

/** Off-map artillery battery ("Hammer"). */
const battery = {
  enabled: !noArty,
  active: true,
  rem: 30,
  max: 10,
  cdMin: Math.round(400 / speed),
  cdMax: Math.round(400 / speed),
  cdUntil: 0,
  pending: false,
};
function sendBattery() {
  if (!battery.enabled) return;
  const cd = Math.max(0, Math.ceil((battery.cdUntil - Date.now()) / 1000));
  send("battery", null, {
    rem: battery.rem,
    max: battery.max,
    cd,
    cdMin: battery.cdMin,
    cdMax: battery.cdMax,
    cMin: 25,
    cMax: 200,
    lMin: 25,
    lMax: 400,
  });
}
function onStrike(o) {
  const shape = o.pts?.length ? `line ${o.r}m dir ${o.dir}` : `circle r${o.r}m`;
  console.log(`[strike ${o.seq}] ${shape} at ${o.x},${o.z}, ${o.n} rounds`);
  if (!battery.enabled || !battery.active || battery.pending || Date.now() < battery.cdUntil) return;
  const rounds = Math.min(Math.max(1, o.n || 1), battery.max, battery.rem >= 0 ? battery.rem : battery.max);
  if (battery.rem === 0) return;
  battery.pending = true;
  later(3, () => {
    if (!battery.active) {
      battery.pending = false;
      return;
    }
    send("strike_ack", null, { v: irnd(0, 99) }, o.seq);
    later(20, () => {
      battery.pending = false;
      if (!battery.active) return;
      if (battery.rem > 0) battery.rem = Math.max(0, battery.rem - rounds);
      const etaWall = Math.max(8, Math.round(irnd(30, 60) / speed));
      const cdWall = irnd(battery.cdMin, battery.cdMax);
      battery.cdUntil = Date.now() + cdWall * 1000;
      send("strike_shot", null, { eta: etaWall, rem: battery.rem, cd: cdWall, v: irnd(0, 99) }, o.seq);
      setTimeout(() => {
        if (battery.active) send("strike_splash", null, { rem: battery.rem, v: irnd(0, 99) }, o.seq);
      }, etaWall * 1000);
      if (battery.rem !== 0) {
        setTimeout(() => {
          if (battery.active && battery.rem !== 0) send("strike_ready", null, { rem: battery.rem, v: irnd(0, 99) });
        }, cdWall * 1000);
      }
    });
  });
}

function onOrder(o) {
  if (o.kind === "msg" && admins !== null) {
    console.log(`[message ${o.seq}] ${o.text}`);
    if (admins) later(3, () => adminSays(`Принял: ${o.text}`));
    return;
  }
  if (o.kind === "strike") return onStrike(o);
  const g = groups.find((it) => it.gid === o.gid);
  const how = `${o.r ? ` r${o.r}` : ""}${o.pts?.length ? ` pts ${o.pts}` : ""}${o.cycle ? " cycle" : ""}${o.slow ? " slow" : ""}${o.dir >= 0 ? ` dir ${o.dir}` : ""}`;
  const at = o.x || o.z ? ` ${o.x},${o.z}${how}` : "";
  console.log(`[order ${o.seq}] ${g?.name ?? o.gid}: ${o.kind}${at}${o.roe ? ` ${o.roe}` : ""}`);
  if (!g || g.men <= 0 || g.gone) return; // silence
  if (o.kind === "unlock") return void (g.fixed = false); // nobody says anything
  if (o.kind === "checkin") return report(g, "checkin", () => ({}), o.seq, inContact(g) ? rnd(2, 3) : rnd(1, 2));
  if (o.kind === "sitrep") {
    g.sitrepOwed = null;
    return report(g, "sitrep", () => {
      const lvl = moraleLevel(g);
      if (lvl >= 2 && inContact(g)) {
        g.sitrepOwed = { re: o.seq, until: Date.now() + 120_000 / speed };
        return { busy: 1 };
      }
      return {
        ...here(g), n: g.men, mood: lvl,
        task: inContact(g) ? "fight" : g.task,
      };
    }, o.seq, moraleLevel(g) >= 2 && inContact(g) ? rnd(2, 5) : null);
  }
  if (g.fixed) return report(g, "refuse", () => ({ reason: "cannot" }), o.seq);
  if (o.kind === "roe") {
    return report(g, "ack", () => {
      g.roe = o.roe;
      return { roe: o.roe };
    }, o.seq);
  }
  if (g.veh && o.kind !== "move") return report(g, "refuse", () => ({ reason: "mounted" }), o.seq);
  if (o.kind === "defend" && dist(g, o) <= o.r) {
    // Already there: no "moving", only "setting up defence".
    return report(g, "arrived", () => {
      Object.assign(g, { order: null, target: null, route: [], sdUntil: 0, task: "defend" });
      return { ...here(g), moved: 0 };
    }, o.seq);
  }
  if (o.kind === "regroup") {
    const near = groups.filter((it) => it !== g && !it.garrison && !it.fixed && !it.veh && !it.host && !it.gone && it.men > 1);
    if (g.men !== 1 || !near.length) return report(g, "refuse", () => ({ reason: g.men > 1 ? "notalone" : "cannot" }), o.seq);
    return report(g, "ack", () => {
      g.host = near.sort((a, b) => dist(a, g) - dist(b, g))[0];
      console.log(`  (truth) ${g.name} runs to ${g.host.name}`);
      return {};
    }, o.seq);
  }
  g.host = null; // called back
  report(g, "ack", () => {
    g.order = o;
    g.sdUntil = 0;
    // A route is walked point by point; for a line x and z are its middle.
    g.route = o.kind === "move" && o.pts?.length ? o.pts.flatMap((x, i) => (i % 2 ? [] : [{ x, z: o.pts[i + 1] }])) : [];
    g.leg = 0;
    g.lap = 0;
    g.target = g.route[0] ?? { x: o.x, z: o.z };
    g.task = o.cycle ? "patrol" : { move: "move", withdraw: "move", defend: "move", sd: "search" }[o.kind];
    return {};
  }, o.seq);
}

// ---- time ----------------------------------------------------------------

const STEP = 1; // simulated seconds per step
/** The last man of a squad, on his way to another one. */
function run(g) {
  const h = g.host;
  const d = dist(g, h);
  if (d > 6) {
    g.x += ((h.x - g.x) / d) * Math.min(d, 5.4 * STEP);
    g.z += ((h.z - g.z) / d) * Math.min(d, 5.4 * STEP);
    return;
  }
  g.men = 0;
  h.men++;
  const left = [...(g.kit ?? [])];
  for (const role of g.fallen) left.splice(left.indexOf(role), 1);
  if (left[0]) h.kit = [...(h.kit ?? []), left[0]];
  console.log(`  (truth) the last man of ${g.name} is with ${h.name}`);
  report(h, "joined", () => ({ ...here(h), n: h.men, who: g.gid, role: left[0] }));
}
function step() {
  for (const g of groups) {
    if (g.men <= 0 || g.garrison) continue;
    if (g.host) {
      run(g);
      continue;
    }
    const goal = g.target ?? (g.task === "patrol" ? g.wander : null);
    if (!g.target && g.task === "patrol" && (!g.wander || dist(g, g.wander) < 10)) {
      g.wander = { x: g.home.x + rnd(-200, 200), z: g.home.z + rnd(-200, 200) };
    }
    if (goal) {
      const d = dist(g, goal);
      const v = (g.veh && g.target ? 9 : g.target && !g.order?.slow ? 2.7 : 1.4) * STEP;
      // DEFEND counts as reached at the edge of its radius, not at the centre.
      const reach = g.order?.kind === "defend" ? g.order.r : v;
      if (d > reach) {
        g.x += ((goal.x - g.x) / d) * v;
        g.z += ((goal.z - g.z) / d) * v;
      } else if (g.target && g.order) {
        const o = g.order;
        if (o.kind === "sd") {
          g.sdUntil ||= Date.now() + 60_000 / speed;
          if (Date.now() > g.sdUntil && !inContact(g)) {
            report(g, "clear", () => here(g), o.seq);
            g.target = g.order = null;
            g.task = "hold";
          }
        } else if (o.cycle || g.leg < g.route.length - 1) {
          // On a route: every point is reported, going round only the first one, once a round.
          if (!o.cycle) report(g, "leg", ((leg) => () => ({ ...here(g), leg }))(g.leg + 1), o.seq);
          else if (g.leg === 0) report(g, "leg", ((lap) => () => ({ ...here(g), leg: 1, ...(lap ? { lap } : {}) }))(g.lap++), o.seq);
          g.leg = (g.leg + 1) % g.route.length;
          g.target = g.route[g.leg];
        } else {
          report(g, "arrived", () => ({ ...here(g), ...(o.kind === "defend" ? { moved: 1 } : {}) }), o.seq);
          g.target = g.order = null;
          g.task = o.kind === "defend" ? "defend" : "hold";
        }
      }
    }
  }
  for (const p of players) {
    if (p.men <= 0) continue;
    if (!p.target || p.target.men <= 0) {
      p.target = quiet && !p.sent
        ? null
        : groups.filter((g) => g.men > 0).sort((a, b) => dist(a, p) - dist(b, p))[0];
    }
    if (!p.target) continue;
    const d = dist(p, p.target);
    if (d > 150) {
      p.x += ((p.target.x - p.x) / d) * 2.2 * STEP;
      p.z += ((p.target.z - p.z) / d) * 2.2 * STEP;
    }
  }
  for (const g of groups) {
    if (g.men <= 0) continue;
    if (g.sitrepOwed) {
      if (Date.now() > g.sitrepOwed.until) {
        g.sitrepOwed = null;
      } else if (!inContact(g) || moraleLevel(g) < 2) {
        const re = g.sitrepOwed.re;
        g.sitrepOwed = null;
        report(g, "sitrep", () => ({
          ...here(g), n: g.men, mood: moraleLevel(g),
          task: inContact(g) ? "fight" : g.task,
        }), re);
      }
    }
    const foes = players.filter((p) => p.men > 0 && dist(p, g) < 350);
    if (foes.length === 0) {
      const cap = 40 + 60 * (g.men / g.start);
      g.morale = Math.min(cap, g.morale + 0.5 * STEP);
      continue;
    }
    g.morale = Math.max(0, g.morale - 0.8 * STEP);
    seeEnemy(g);
    if (!g.fireAt || Date.now() - g.fireAt > 180_000 / speed) {
      g.fireAt = Date.now();
      report(g, "fire", () => {
        const dir = bearing(g, foes[0]);
        if (moraleLevel(g) >= 2) {
          if (Math.random() < 0.25) return { ...here(g), dir: -1 };
          const wdir = (dir + (Math.random() < 0.5 ? 90 : 270)) % 360;
          return { ...here(g), dir, wdir };
        }
        return { ...here(g), dir };
      });
    }
    if (Math.random() < 0.02 * STEP) hit(g, irnd(1, 2));
    if (g.roe !== "red" && Math.random() < 0.004 * STEP) foes[0].men--;
  }
}

// ---------------------------------------------------------------------------
// Link
// ---------------------------------------------------------------------------

let ack = 0;
let req = 0;
let invite = null;
let polling = true;
let inFlight = false;
let linkUp = null;
let online = null;

function newInvite() {
  invite = randomBytes(12).toString("hex");
  console.log(`\nOpfor PL link: ${baseUrl}/opfor/${code}?k=${invite}\n`);
}

async function tick() {
  if (inFlight || !polling) return;
  inFlight = true;
  const sentInvite = invite;
  try {
    const res = await fetch(`${baseUrl}/api/opfor/${code}/sync`, {
      method: "POST",
      headers,
      body: JSON.stringify({ req: ++req, ack, outbox, invite: sentInvite, ...(admins === null ? {} : { admins }) }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
    const data = await res.json();
    outbox = outbox.filter((m) => m.id > data.outAck);
    if (invite === sentInvite) invite = null;
    for (const o of data.inbox) {
      if (o.seq <= ack) continue;
      ack = o.seq;
      onOrder(o);
    }
    if (linkUp !== true) console.log("link up");
    linkUp = true;
    if (online !== data.plOnline) console.log(data.plOnline ? "PL is online" : "PL is away");
    online = data.plOnline;
  } catch (e) {
    if (linkUp !== false) console.log("link down:", e.message);
    linkUp = false;
  } finally {
    inFlight = false;
  }
}

/** Only groups that come later check in on the radio, the others just appear on the map. */
function join(g, fromStart) {
  send("join", g, {
    gk: g.garrison ? "garrison" : "group", c: g.c, ...(g.garrison ? {} : { p: g.p, s: g.s }),
    gt: g.type ?? (g.veh ? "veh" : "inf"), name: g.called, kit: g.kit, place: g.place, side: g.side, no: g.no, ...(g.garrison ? { area: posts(g) } : {}), ...(g.fixed ? { fix: 1 } : {}), ...(fromStart ? { start: 1 } : {}), n: g.men, ...here(g),
  });
}

newInvite();
const asleep = near ? groups.splice(0) : [];
if (near) send("areas", null, { near: 1 });
for (const g of groups) join(g, true);
sendBattery();
later(8, () => sendPositions(POSITIONS));
setInterval(tick, 1500);
setInterval(step, 1000 / speed);
tick();

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const [cmd, who] = line.trim().split(/\s+/);
  const g = groups.find((it) => it.name === who);
  if (cmd === "invite") return newInvite();
  if (cmd === "admin") return adminSays(line.trim().slice(6));
  if (cmd === "admins") {
    admins = who === "old" ? null : Number(who) || 0;
    return console.log(`admins: ${admins ?? "old mod"}`);
  }
  if (cmd === "truth") {
    console.table(groups.map((it) => ({
      name: it.name, men: it.men, x: Math.round(it.x), z: Math.round(it.z), task: it.task,
      morale: Math.round(it.morale), tier: ["strong", "shaken", "broken"][moraleLevel(it)], roe: it.roe,
    })));
    console.table(players.map((p) => ({ name: p.name, men: p.men, x: Math.round(p.x), z: Math.round(p.z), target: p.target?.name })));
    return;
  }
  if (cmd === "drop") {
    polling = !polling;
    return console.log(polling ? "polling again" : "polling stopped");
  }
  if (cmd === "away") {
    for (const it of groups) it.roe = "green";
    send("released", null);
    return void setTimeout(() => send("retaken", null), 4000);
  }
  if (cmd === "off") return send("closed", null);
  if (cmd === "reinforce") {
    const n = groups.filter((it) => !it.garrison && it.p === 5).length + 1;
    groups.push(group([5, n], 6600, 7200 + n * 60, 6, { called: "#AR-Group_Squad", kit: SQUAD }));
    join(groups.at(-1), false);
    return console.log(`  ${groups.at(-1).name} has arrived`);
  }
  if (cmd === "area") {
    const woken = asleep.splice(0, 5);
    groups.push(...woken);
    for (const it of woken) join(it, false);
    return console.log(`  ${woken.length} groups more, ${asleep.length} still asleep`);
  }
  if (cmd === "posts") return sendPositions(somePositions(Number(who) || 5));
  if (cmd === "battery") {
    const [, sub, val] = line.trim().split(/\s+/);
    if (sub === "off") {
      battery.active = false;
      return console.log("  (truth) Hammer destroyed/silenced (PL is not told)");
    }
    if (sub === "on") {
      battery.active = true;
      return console.log("  (truth) Hammer restored");
    }
    if (sub === "rounds") {
      battery.rem = Number(val);
      sendBattery();
      return console.log(`  battery rounds: ${battery.rem}`);
    }
    if (sub === "ready") {
      battery.cdUntil = 0;
      if (battery.active) send("strike_ready", null, { rem: battery.rem, v: irnd(0, 99) });
      return console.log("  battery ready");
    }
    return console.log(`  battery: active=${battery.active} rem=${battery.rem} cd=${Math.max(0, Math.ceil((battery.cdUntil - Date.now()) / 1000))}s`);
  }
  if (!g) return console.log(cmd ? `unknown: ${line}` : "");
  if (cmd === "kill") {
    g.men = 0;
    console.log(`  (truth) ${g.name} is gone, nobody was told`);
  } else if (cmd === "lone") {
    if (g.men > 1) hit(g, g.men - 1);
  } else if (cmd === "hurt") {
    if (g.men > 1) hit(g, 1);
  } else if (cmd === "heal") {
    if (g.fallen.pop()) g.men++;
  } else if (cmd === "attack") {
    players[0].men = Math.max(players[0].men, 7);
    Object.assign(players[0], { target: g, sent: true, x: g.x + 300, z: g.z - 200 });
  } else if (cmd === "ride") {
    g.vn ??= "#TF-Vehicle-Gaz233114 - #TF-Vehicle-Color-Tan (#TF-Vehicle-Weapons-KORD)";
    g.veh = !g.veh;
    report(g, "ride", () => ({ ...here(g), vn: g.vn }));
  } else if (cmd === "car") {
    const [ct, cv] = [["car", "#AR-Vehicle_M1025_M2_Name"], ["apc", "#AR-Vehicle_LAV25_Name"], ["tank", "#WCS-Vehicle_M1A1_TUSK_Name"], ["apc", undefined]][g.cars = ((g.cars ?? -1) + 1) % 4];
    report(g, "contact", () => ({ ...here(g), cid: ++g.cid, nid: nextNid++, ct, cv, err: 30, x: Math.round(g.x + 250), z: Math.round(g.z + 60 * g.cars), act: "engage" }));
  } else if (cmd === "also") {
    Object.assign(g, { contactPending: false, contactAt: 0 });
    seeEnemy(g);
  } else if (cmd === "arty") {
    g.morale = Math.max(0, g.morale - 8);
    report(g, "arty", () => here(g));
    hit(g, 1);
  } else if (cmd === "morale") {
    const val = Number(line.trim().split(/\s+/)[2]);
    if (Number.isFinite(val)) {
      g.morale = Math.max(0, Math.min(100, val));
      console.log(`  (truth) ${g.name} morale -> ${g.morale} (${["strong", "shaken", "broken"][moraleLevel(g)]})`);
    }
  } else if (cmd === "gm") {
    g.gone = true;
    send("gone", g);
  }
});
