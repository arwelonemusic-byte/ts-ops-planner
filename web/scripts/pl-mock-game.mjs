// Plays the game server's part of Platoon Net against a running planner, so
// the web side can be built and tested without Arma. It polls
// POST /api/pl/<code>/sync like the TS Ops Planner mod does.
//
//   node scripts/pl-mock-game.mjs <CODE> [--url http://localhost:3000] [--quiet-sl]
//
// On start it issues an invite (what /remotepl does in game) and prints the
// PL link. Squad leaders then behave by themselves: a message addressed to a
// squad is acknowledged after a few seconds and answered a little later.
// Type a line and press Enter to send it as 1'1's squad leader; "/leader"
// swaps 1'2's leader (system line), "/invite" issues a fresh link.
//
// Credentials: PLANNER_USER / PLANNER_PASS from the environment, else from
// web/.env.local / web/.env (never printed).

import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const code = args.find((a) => !a.startsWith("--"));
if (!code) {
  console.error("usage: node scripts/pl-mock-game.mjs <CODE> [--url URL] [--quiet-sl]");
  process.exit(1);
}
const urlIdx = args.indexOf("--url");
const baseUrl = (urlIdx >= 0 ? args[urlIdx + 1] : "http://localhost:3000").replace(/\/$/, "");
const quietSl = args.includes("--quiet-sl");

function envFromFiles(name) {
  const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const f of [".env.local", ".env"]) {
    try {
      const m = readFileSync(path.join(webDir, f), "utf8").match(
        new RegExp(`^${name}=(.*)$`, "m"),
      );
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

const roster = [
  { id: 1, name: "1'1", leader: "Сокол" },
  { id: 2, name: "1'2", leader: "Kestrel" },
  { id: 3, name: "1'3", leader: "Барс" },
  { id: 4, name: "1'6", leader: "Doc" },
];
const replies = {
  ace: "ACE: боекомплект жёлтый, потерь нет, снаряжение зелёное.",
  sitrep: "SITREP: закрепились, наблюдаем противника до отделения на северной окраине, ждём указаний.",
  locstat: "LOCSTAT: квадрат 0482 0715, движемся на север.",
  text: "Понял, выполняю.",
};

let ack = 0; // highest PL seq received
let nextOutId = 1;
let outbox = []; // unconfirmed lines going up
let acks = []; // PL seqs dismissed by a squad leader
let invite = null;
let rosterDirty = true;

function queue(dir, squad, author, body, kind = "text") {
  outbox.push({ id: nextOutId++, dir, kind, squad, author, body });
}
function newInvite() {
  invite = randomBytes(12).toString("hex");
  console.log(`\nPL link: ${baseUrl}/pl/${code}?k=${invite}\n`);
}

function onPlMessage(m) {
  const to = m.squad || "all";
  console.log(`[PL → ${to}] (${m.kind}) ${m.body}`);
  if (quietSl) return;
  const squads = m.squad ? roster.filter((s) => s.name === m.squad) : roster.slice(0, 2);
  squads.forEach((s, i) => {
    setTimeout(() => acks.push(m.seq), 2500 + i * 800);
    setTimeout(
      () => queue("sl", s.name, s.leader, replies[m.kind] ?? replies.text),
      5000 + i * 1500,
    );
  });
}

let inFlight = false;
let linkUp = null;
async function tick() {
  if (inFlight) return;
  inFlight = true;
  const sentAcks = acks;
  const sentInvite = invite;
  const body = {
    ack,
    outbox,
    acks: sentAcks,
    roster: rosterDirty ? roster : null,
    invite: sentInvite,
  };
  try {
    const res = await fetch(`${baseUrl}/api/pl/${code}/sync`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`);
    const data = await res.json();
    outbox = outbox.filter((m) => m.id > data.outAck);
    acks = acks.filter((s) => !sentAcks.includes(s));
    if (invite === sentInvite) invite = null;
    rosterDirty = false;
    for (const m of data.inbox) {
      if (m.seq <= ack) continue;
      ack = m.seq;
      onPlMessage(m);
    }
    if (linkUp !== true) console.log("link up");
    linkUp = true;
  } catch (e) {
    if (linkUp !== false) console.log("link down:", e.message);
    linkUp = false;
  } finally {
    inFlight = false;
  }
}

newInvite();
setInterval(tick, 1500);
tick();

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const text = line.trim();
  if (!text) return;
  if (text === "/invite") return newInvite();
  if (text === "/leader") {
    roster[1].leader = roster[1].leader === "Kestrel" ? "Вихрь" : "Kestrel";
    rosterDirty = true;
    queue("sys", "1'2", roster[1].leader, `${roster[1].leader} is the new actual of 1'2`, "leader");
    return;
  }
  queue("sl", roster[0].name, roster[0].leader, text.slice(0, 300));
});
