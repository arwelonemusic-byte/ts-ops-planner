# Opfor PL: his own briefing and the area of operation (MVP)

> **Status, 1 January 2027: saved for later, nothing built.** The next event runs on the current versions. Start only when the user says so. Board card #78.

## Context

The Opfor PL (a human commanding the enemy AI from the browser) gets nothing from the mission maker today: no briefing, no area of operation. Goal: the mission maker writes a second briefing that players never see, and the PL reads it on his page. Mission makers can do it in the Mission Builder or by hand in Workbench.

**Decided by the user (1 Jan 2027)**
- **No special markers for the PL.** Of the mission's map content he sees only the area of operation (AO) rectangle, in every mission, old ones too. Players' markers, objective zones and lines stay hidden from him.
- Briefing: own button in the left toolbar, opens a panel with the sections. A yellow dot on it until he has opened it. No button when the mission has no briefing for him.

## How it works

- **AO:** the zone that is filled on the outside (`TS_MapOverlayComponent` with `m_FillOutside`, closed). Nothing to set up, mission makers draw it as today.
- **Briefing:** new file `Configs/Journal/Briefing_Opfor.conf` in the mission addon. When an admin runs `/opforpl`, the game server reads both once and sends them to the page.
- **The briefing gets its own config class, not the game's journal class.** TS Hub imports the first journal config it finds in an addon folder, so a second one could be published to the players. This way the Hub needs no change.
- Limit: the text is inside the addon every player downloads. Somebody who unpacks it can read it. Nothing in game shows it.

## Step 1: Toolkit (`addons\TS Mission Toolkit`)

- New `scripts/Game/Components/TS_OpforPlBriefing.c`: config root class `TS_OpforPlBriefing` with a list of `TS_OpforPlBriefingSection` (title, text).
- New `Configs/Journal/Briefing_Opfor.conf`, no sections. A mission overrides it exactly like `Briefing.conf` today (same path, same GUID). Hand-written `.meta`, registered with one headless Workbench start (worked for `TS_RoadCost_3.conf`).
- `TS_OpforPlSettingsComponent.c`: new attribute for the briefing config, default = that file.
- Short guide for mission makers as a new file, RU and EN. **The user's uncommitted files there (README, CLAUDE.md and others) are not touched.**

## Step 2: Mod (`addons\TS Ops Planner\Scripts\Game\TS_Opfor\`)

- New `TS_OpforMission.c`, called from `Open_S()`, also after `/opforpl off` and on, because the page starts empty then. Nothing runs without `/opforpl`.
- The AO is found through a small `modded class TS_MapOverlayComponent` that registers itself in `OnPostInit`, before the toolkit's early exit for machines without a map (dedicated server).
- New report kinds, gid 0, sent with `QueueOut`:
  - `ao`: the corner points in world coordinates.
  - `brief`: section number, number of sections, title, piece of text. Long texts in pieces of about 1500 bytes, never cut inside a character.
- `TS_PlatoonNetComponent.JsonEscape` turns line breaks into spaces. The briefing needs them, so it gets its own escape function that also handles other control characters (one left in would block every further poll).
- `QueueOut` must not drop these two kinds when the website is unreachable for long (today only `join` is protected).
- One log line with the number of sections and whether an AO was found.

## Step 3: Opfor PL page (`ts-ops-planner\web\src`)

- `lib/opforTypes.ts`, `lib/opforNet.ts`: the two kinds and a whitelist for their fields, with limits (20 sections, 8000 characters each). Line breaks allowed only in the briefing text.
- `lib/opforState.ts`: `picture.briefing` and `picture.ao`, cleared with the rest when the mode is opened anew.
- `OpforView.tsx`: both kinds into the `talk` filter (no radio line, no bubble, no jump). The AO goes to `MapClient` as `polygons` through `polygonRenderable` (`lib/planRender.ts`): same look as in the Ops Planner, never in the way of a click.
- New `components/opfor/OpforBriefing.tsx`: a `ToolPanel`, wider than the others, sections one below the other, scrolls. Plain text, line breaks kept.
- `OpforToolbar.tsx`: button "Briefing", with the yellow dot until opened (remembered per session in the browser).
- `lib/useOpforPrefs.ts` + settings under "•••": switch "Area of operation", on by default.
- `lib/i18n.ts` EN and RU. `scripts/opfor-mock-game.mjs` sends a briefing and an AO.

## Step 4: Mission Builder (`ts-mission-builder`)

- **Mission tab:** toggle "Opfor PL mission" with a short explanation. When on, also the existing mission setting "Spawn all areas" (default on).
- **Briefing tab**, only when the toggle is on: two tabs **Players / Opfor PL**, the same three standard sections plus own ones. Start time and date stay above both.
- **Markers tab: no change.**
- Toggle off: the PL's text stays in the saved mission but is not exported.
- Data (`lib/mission.ts`): `opforPl {enabled, spawnAllAreas}`, `opforBriefing`. `migrate()` only adds.
- `lib/export.ts` + `generator/lib.mjs`: write `Briefing_Opfor.conf` and the settings component on the game mode. **Toggle off = output byte-identical to today.**
- `BriefingPanel.tsx`: the section fields become a component used for both tabs. `lib/buildRoom.ts`: the new fields sync in Build Together rooms. Texts EN and RU.

## Not in this version

- Markers for the PL, and marker sets (common / players / Opfor PL).
- Reading the briefing before `/opforpl` has been run, for example on the Hub.

## Order of work and release

Toolkit first (it fixes class names and the GUID), then mod and page together, then the Builder, then a joint test with a mission exported from the Builder.

Release: page first (does nothing without the mod), then toolkit, then TS Ops Planner, **Builder last**, once both mods are live on the Workshop. Commit, push, deploy and uploads only when the user asks.

## Verification

- **Toolkit and mod:** headless compile, config registered, no "Wrong GUID" lines.
- **New testbed scenario `briefing`** (`tools/ai-testbed`, mission extended in `build-mission.mjs`):
  - a briefing with Cyrillic, quotes, backslashes, line breaks and a 6000-character section arrives unchanged
  - the AO arrives with the right corners, also when it is rotated
  - no players' marker, objective zone or line reaches the website
  - a mission without a PL briefing: AO only
  - the same again after `/opforpl off` and on
  - then `posts`, `orders` and `messages` again, they share the code
- **Page:** `npx tsc --noEmit`, `npm run build`, then the simulated game in EN and RU: dot, panel, long text, switch, reload, orders inside and outside the AO.
- **Builder:** `npm run build`; export with the toggle off compared with today's output file by file; export with it on, opened headless in Workbench without errors; fill the text, toggle off, export: no trace of it in the addon; an old save loads; room sync with two tabs.
- **Hub import:** run its folder reader on the exported addon, it must return the players' briefing.

Afterwards: update `docs/opfor-pl.md` and the Builder's `CLAUDE.md`, and add a card to the board.
