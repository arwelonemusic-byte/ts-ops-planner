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
const POST = [3700, 6700]; // far from everything else, for the crews placed by hand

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
  // Starts next to the nest of `crews` and walks away
  zone(6, POST, [], [
    { kind: "foot-patrol", id: "d1", pos: near(POST, 5, 0), group: "USSR/USSR_Army/SentryTeam", waypoints: [near(POST, 60, 60), near(POST, 10, 90)] },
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
// The way mission makers do it in Workbench (Spray_and_Pray, 2026-12-29): a sentry team in a nest without
// any waypoint, a lone gunner put on a tripod, a rifle squad that only stands near, and two lone soldiers 160 m apart. `crews` looks for them.
// A second gunner gets to his gun only after 90 s (AiTestbed.c), with a sleeping bystander 8 m from it, and a second
// sentry team stands further from the nest than the first.
const slot = (name, base, what, [x, , z], more = "", id = "") => `
    GenericEntity ${name} : "${base === "AI" ? "{8D43830F02C3F114}Prefabs/Systems/ScenarioFramework/Components/SlotAI.et" : "{AA01691FDC4E9167}Prefabs/Systems/ScenarioFramework/Components/Slot.et"}" {
     components {
      ${base === "AI" ? 'SCR_ScenarioFrameworkSlotAI "{5A26B3E02AC77BA0}"' : 'SCR_ScenarioFrameworkSlotBase "{5A22E1D67E712EC8}"'} {${more}
       m_sObjectToSpawn "${what}"${id}
      }
     }
     coords ${x - POST[0]} ${+(y(x, z) - y(...POST)).toFixed(2)} ${z - POST[1]}
    }`;
const mount = (gun, id) => `
       m_aActivationActions {
        SCR_ScenarioFrameworkActionAI "{6B50A1C2D3E4F6${id}1}" {
         m_aAIActions {
          SCR_ScenarioFrameworkAIActionMoveAIIntoVehicle "{6B50A1C2D3E4F6${id}2}" {
           m_VehicleGetter SCR_ScenarioFrameworkGetEntityByName "{6B50A1C2D3E4F6${id}3}" {
            m_sEntityName "${gun}"
           }
          }
         }
        }
       }
       m_aPlugins {
        TS_ScenarioFrameworkPluginStayInVehicle "{6B50A1C2D3E4F6${id}4}" {
        }
       }`;
const ao = Object.keys(files).find((f) => f.endsWith("/AO.layer"));
files[ao] += `\nGenericEntity AreaCrews : "{C72F956E4AC6A6E7}Prefabs/Systems/ScenarioFramework/Components/Area.et" {
 coords ${at(...POST).join(" ")}
 {
  GenericEntity LayerCrews : "{5F9FFF4BF027B3A3}Prefabs/Systems/ScenarioFramework/Components/Layer.et" {
   coords 0 0 0
   {${slot("SlotCrewsNest", "", "{7A40BF128BB47EFD}Prefabs/Compositions/Slotted/SlotFlatSmall/MachineGunNest_S_USSR_01.et", near(POST, 0, 0))}${slot("SlotCrewsGun", "", "{29F0CC704A582154}Prefabs/Weapons/Tripods/6T7/Tripod_6T7_NSV.et", near(POST, 60, 0), "", '\n       m_sID "CrewsGun"')}${slot("SlotAICrewsNest", "AI", "{CB58D90EA14430AD}Prefabs/Groups/OPFOR/Group_USSR_SentryTeam.et", near(POST, 0, -3))}${slot("SlotAICrewsGunner", "AI", "{DCB41B3746FDD1BE}Prefabs/Characters/Factions/OPFOR/USSR_Army/Character_USSR_Rifleman.et", near(POST, 60, -3), mount("CrewsGun", 1))}${slot("SlotCrewsLateGun", "", "{29F0CC704A582154}Prefabs/Weapons/Tripods/6T7/Tripod_6T7_NSV.et", near(POST, 60, -60), "", '\n       m_sID "CrewsLateGun"')}${slot("SlotAICrewsLateGunner", "AI", "{DCB41B3746FDD1BE}Prefabs/Characters/Factions/OPFOR/USSR_Army/Character_USSR_Rifleman.et", near(POST, 60, -62), mount("CrewsLateGun", 2))}${slot("SlotAICrewsBystander", "AI", "{DCB41B3746FDD1BE}Prefabs/Characters/Factions/OPFOR/USSR_Army/Character_USSR_Rifleman.et", near(POST, 68, -60), mount("CrewsAsleep", 3))}${slot("SlotAICrewsSecond", "AI", "{CB58D90EA14430AD}Prefabs/Groups/OPFOR/Group_USSR_SentryTeam.et", near(POST, -8, 0))}${slot("SlotAICrewsSquad", "AI", "{E552DABF3636C2AD}Prefabs/Groups/OPFOR/Group_USSR_RifleSquad.et", near(POST, 0, -18))}${[-300, -460].map((dz, i) => slot(`SlotAICrewsPost${i}`, "AI", "{DCB41B3746FDD1BE}Prefabs/Characters/Factions/OPFOR/USSR_Army/Character_USSR_Rifleman.et", near(POST, 0, dz))).join("")}
   }
  }
 }
}
`;
// `nearmission`: the checkbox of the toolkit's component switched off, as a mission maker does it
if (process.env.TESTBED_NEAR) {
  const layer = Object.keys(files).find((f) => /GameModeSF\.et" \{\s+components \{/.test(files[f]));
  files[layer] = files[layer].replace(/(GameModeSF\.et" \{\s+components \{\n)/, `$1  TS_OpforPlSettingsComponent "{6BD9A4CF1127BBC3}" {\n   m_bSpawnAllAreas 0\n  }\n`);
}
if (existsSync(target)) rmSync(target, { recursive: true });
for (const [rel, text] of Object.entries(files)) {
  const abs = join(target, ...rel.split("/"));
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(abs, text, "utf8");
}
console.log(`mission built: ${Object.keys(files).length} files`);
