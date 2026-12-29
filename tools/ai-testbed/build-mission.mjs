// Builds the test mission (Everon, Soviet zones around Provins) with the
// generator of TS Mission Builder. Called by testbed.py; the result goes to
// work/addons/AiTestbedMission.
//
//   node build-mission.mjs <TS Mission Builder repo> <target folder>

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [builder, target] = process.argv.slice(2);
const { buildMissionFiles, FACTIONS } = await import(pathToFileURL(join(builder, "generator", "lib.mjs")).href);

const base = join(builder, "web", "public", "heightmaps", "everon");
const hm = JSON.parse(readFileSync(base + ".json", "utf8"));
const raw = readFileSync(base + ".bin");
const heights = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
const y = (x, z) =>
  hm.minElevationM +
  heights[Math.round(z / hm.cellSizeM) * hm.widthPx + Math.round(x / hm.cellSizeM)] * hm.heightScale;
const at = (x, z) => [x, +y(x, z).toFixed(2), z];

const PROVINS = [5486, 6087];
const FIGARI = [5251, 5338];
const LEVIE = [7464, 4739];
const LARUNS = [7558, 5541];
const WILD = [6286, 6050]; // far from any town

const plugin = (type, budget, extra = {}) => ({
  type: "TS_ScenarioFrameworkPlugin" + type,
  attrs: { m_iBudget: budget },
  ...extra,
});
const zone = (i, [x, z], plugins, elements) => ({
  name: `Area${i}`,
  pos: at(x, z).join(" "),
  radius: 200,
  plugins,
  ...(elements ? { elements } : {}),
});
const near = ([x, z], dx, dz) => at(x + dx, z + dz);

const zones = [
  zone(1, PROVINS, [{ type: "DefenseGroup" }, plugin("AIPatrol", 2), plugin("SmartGarrison", 3)]),
  zone(2, FIGARI, [
    plugin("SmartGarrison", 2),
    plugin("Fortification", 2),
    plugin("MountedPatrol", 1, { vehicles: ["UAZ469_PKM"] }),
  ]),
  zone(3, LEVIE, [plugin("AIPatrol", 1)], [
    { kind: "foot-patrol", id: "a1", pos: near(LEVIE, 60, 40), group: "USSR/USSR_Army/Team_AT", waypoints: [near(LEVIE, 120, 60), near(LEVIE, 30, -90)] },
    { kind: "static", id: "a2", pos: near(LEVIE, 20, 20), role: "USSR/soviet-army/rifleman" },
    { kind: "static", id: "a3", pos: near(LEVIE, -20, 30), role: "USSR/soviet-army/rifleman" },
    { kind: "defense-group", id: "a4", pos: near(LEVIE, -50, -40), group: "USSR/USSR_Army/SentryTeam", radius: 25 },
  ]),
  zone(4, LARUNS, [plugin("SmartGarrison", 1)], [
    { kind: "mounted-patrol", id: "b1", pos: near(LARUNS, -80, 90), vehicle: "BRDM2", group: "USSR/USSR_Army/SentryTeam", waypoints: [near(LARUNS, -160, 20), near(LARUNS, -60, -100)] },
  ]),
  zone(5, WILD, [plugin("AIPatrol", 1)], [
    { kind: "static", id: "c1", pos: near(WILD, 20, 0), role: "USSR/soviet-army/rifleman" },
  ]),
];

// Fortifications the mission maker placed, each with a crew. `posts` looks for them here.
const NEST = "{047B9C8AAB50CE0F}PrefabsEditable/Auto/Compositions/Slotted/SlotFlatSmall/E_MachineGunNest_S_USSR_01.et";
const CHECKPOINT = "{5AF4E84CA11058F4}PrefabsEditable/Auto/Compositions/Slotted/SlotRoadSmall/E_Checkpoint_S_USSR_01.et";
const US_NEST = "{02C9F8198A7B9897}PrefabsEditable/Auto/Compositions/Slotted/SlotFlatSmall/E_MachineGunNest_S_US_01.et";
const props = [
  { ref: NEST, pos: near(WILD, 150, 60), rotation: 90, defense: { sizes: ["small"] } },
  { ref: CHECKPOINT, pos: near(LEVIE, -160, 60), rotation: 0, defense: { sizes: ["small"] } },
  // A US nest with a Soviet crew: mission makers take what looks right, the name says nothing
  { ref: US_NEST, pos: near(WILD, -150, -60), rotation: 200, defense: { sizes: ["small"] } },
  // The same nest, empty and far from everybody: the players' side
  { ref: US_NEST, pos: near(WILD, 700, 0), rotation: 270 },
];

const mission = {
  addonId: "AiTestbedMission",
  dirName: "AiTestbedMission",
  addonTitle: "AI Testbed Mission",
  name: "AiTestbedMission",
  displayName: "AI Testbed Mission",
  author: "TS",
  terrain: "eden",
  playableFaction: "US",
  playableSubfaction: "US_Army",
  enemyFaction: "USSR",
  enemyGroupSets: ["USSR_Army"],
  loadouts: FACTIONS.US.loadoutSets.US_Army.slice(0, 3),
  guids: { addon: "6B50A1C2D3E4F601", world: "6B50A1C2D3E4F602", missionConf: "6B50A1C2D3E4F603" },
  briefing: { situation: ["Test"], objectives: ["Test"], threats: ["Test"], extra: [] },
  spawn: { pos: "4900 60 11900", yaw: 0, farp: false, vehicles: [] },
  arty: null,
  zones,
  markers: [],
  sectors: [],
  lines: [],
  objectives: [],
  props,
  // The testbed addon pulls in TS Ops Planner and TS AI.
  extraDependencies: ["6B30C9E2FC8B0FD1"],
};

const { files } = buildMissionFiles(mission, { sampleY: y });
// A nest placed by hand in Workbench: a plain part of the world, not the editable kind
const layer = Object.keys(files).find((f) => f.endsWith("/Props.layer"));
files[layer] += `\nGenericEntity HandPlacedNest : "{9D720679B696FEE1}Prefabs/Compositions/Slotted/SlotFlatSmall/MachineGunNest_S_US_01_M2HB.et" {
 coords ${near(WILD, -16, 35).join(" ")}
 angles 0 -40 0
}
`;
if (existsSync(target)) rmSync(target, { recursive: true });
for (const [rel, text] of Object.entries(files)) {
  const abs = join(target, ...rel.split("/"));
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, text, "utf8");
}
console.log(`mission built: ${Object.keys(files).length} files`);
