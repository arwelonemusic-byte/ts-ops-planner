# Opfor PL

A human in a browser commands the enemy AI groups through late, incomplete text reports. An admin types `/opforpl` in game and gets a one-time link. **Without it, a mission behaves exactly as if the feature did not exist.** The first version has to answer one question: is it fun to command through late and incomplete reports?

This file is the single source for the feature: decisions, state, what is left, how it is built. Keep it current; `CLAUDE.md` only points here.

## Where things are

| What | Where |
|---|---|
| **Task board** (what is left, who does it) | https://claude.ai/artifact/FebwcBshm4mQVxRc5t7UUV |
| Website | this repo, `web/`: `app/opfor/`, `app/api/opfor/`, `components/opfor/`, `lib/opfor*.ts` |
| Game mod | `C:\Users\djdav\Documents\My Games\ArmaReforgerWorkbench\addons\TS Ops Planner\Scripts\Game\TS_Opfor\` (own local git repo) |
| AI behaviour in fights | the TS AI addon next to it (own git repo, own `CLAUDE.md`: read it before touching TS AI) |
| Session retry | the TS Replay addon, `TS_ReplayRecorder.c` (own local git repo) |
| Automatic AI tests | `tools/ai-testbed/`, guide in its `README.md` |
| Simulated game for the website | `web/scripts/opfor-mock-game.mjs` |
| Raw research, vanilla AI control with file and line references | `C:\Users\djdav\.claude\plans\opfor-pl-research.md` |
| The user's brief and answers | https://claude.ai/artifact/V8wVRrH7HzKVZz6gnUWR32 |
| Design mockups ("Mix 2") | https://claude.ai/artifact/2TC1VgSWNB2YRpPrbtwaRn |
| Vanilla scripts, unpacked | `D:\VSCode_dev\arma-reforger\reference\ReforgerData` |

## The user's decisions

Don't re-propose what was declined here.

- **Markers move only when a report arrives. The page never gets or hints at the truth**; a wiped-out group just goes silent.
- **Morale is parked**: no shaken or broken groups, `mood` stays 0, `tone` is 0 or 1. The design is kept at the end of this file. **Nobody flees by himself.** The last man of a squad fights on and takes orders; "Flee and regroup" is an order the PL may give him (2026-12-29, board #50). An automatic version was built the same day and dropped: many squads are pairs from the start, and a sniper who loses his partner should not run off.
- **No "original task"**: a group stays where the PL ordered it, also after a disconnect and after `/opforpl off`. The mission's routes never come back.
- **ROE goes back to the mission's only when the PL is DISCONNECTED for 5 minutes** (page closed or link lost), never because he is idle with the page open.
- **Crews of fortifications are fixed positions (2026-12-28):** they report like any group but take no orders, only SITREP and check-in, so the PL can concentrate on the groups that manoeuvre and never pulls a crew off its machine gun by mistake.
- **Garrisons are small and named after the place they are at (2026-12-29, board #57):** the closest one has the name of the place, others within 500 m say on which side of it they are ("Morton North"), further out they are "Garrison 1", "Garrison 2". Until then it was one per town. They are formed automatically and take no movement orders, only SITREP and check-in. Soldiers with the Disable Movement plugin count too.
- DEFEND: a group that has to move reports that it is moving, then that it arrived and sets up defence. Already inside the radius: only the second report. Smallest radius 10 m.
- WITHDRAW is a full sprint, after smoke.
- Suppressive fire (TS AI) stops **30 s** after everybody there is dead and **90 s** after the last sign of a living enemy (`suppressMaxAge`). A squad's covering half keeps firing until the bounding half is on the position.
- No limit on the number of groups, no gating of who may be PL, no extra work for mission makers, no group roles, no ACE Captives for now.
- Groups placed by a Game Master can be commanded; he can exclude them.
- **No formations for moving (2026-12-28).** What is wanted instead: a squad that defends along a line, for example a treeline, and watches one direction (board #33).
- On the page "search and destroy" is called **Assault / «Штурм»** (the order kind stays `sd`). The interface is "Mix 2", not the user's own Figma variant with tall tiles.

- **An order goes out only when he gives it (2026-12-27, board #25):** he puts it together on the map, then presses Space or the big button. A move can have several legs, go round and round, and be done at a relaxed, patrol-like pace.

## State on 2026-12-28

Everything of the first version is built. What is live: the table below. A first playtest in Workbench with one player passed: `/opforpl`, link, reports, long orders, withdraw with smoke, ROE end to end, leader takeover. Fixed the same evening:

1. Orders further than about 170 m were refused or cut short while the navmesh streams.
2. Withdraw is a real sprint.
3. Endless suppressive fire (a TS AI bug).
4. Loading message on the empty map.
5. Smallest defence radius 10 m.

| Part | Committed | Live |
|---|---|---|
| Website | all of it | yes (2026-12-29) |
| TS Ops Planner mod | all of it (local git repo) | yes, 1.1.4 (2026-12-29). Boards #55 and #57 are newer: tested on a local server, wait for the next upload |
| TS Replay (session retry) | all of it (local git repo) | yes, 0.2.2 (2026-12-28) |
| TS AI (fix 3, voice mute fix, vehicle relocate) | all of it (local git repo) | yes, 1.0.19 (2026-12-28) |
| `tools/ai-testbed`, this file | all of it | - |

**Six cards at once (2026-12-29, board #15, #39, #49, #50, #51, #52):** built by several agents, merged and tested together. Full testbed set on the merged state: 23 of 25 runs passed; `gone` was unclear (nobody fired), `lone` failed only on a speed limit that was too strict for rough ground. Afterwards #50 became an order, see "Flee and regroup". Not seen in a real client yet: the admins' dialog, the radial entry, the hints.

**First test on the TS server (2026-12-28, the user alone, 50 minutes, session NRKHPT):** all 29 orders answered (5 to 13 s when calm), 1967 requests without a failure, 60 FPS, a vehicle drove to 3 points, "return fire" worked, contacts 3 to 13 m from where he had been. Two bugs found and fixed the same evening (1.1.3):
- Men deleted while their squad was on "return fire only" (a Game Master does that) gave a script error in `WatchHits`.
- A squad on foot that had to walk round something was taken for stuck, see "Stuck squads". Tested with `removed` and `detour` (both fail on the old code) and the full testbed set.

**First event (2026-12-28, 19:55 to 21:26, 7 players, a trusted PL, mission Happy Birthday Wildschwein, session KFFZKG): a success, the PL reported everything working.** From the server log, the session log and the replay:
- 15 free groups, 5 fixed positions and the garrison at the start, 2 foot QRFs later. 98 AI at most, 59 FPS on average, never below 57. No script error of ours, no lost link.
- 346 orders and questions, 277 answered, median 9 s. The other 69 went to squads that were dead or lost their leader for good, or were replaced within seconds. Nothing was refused.
- Reported contacts lay 8 m (median) from the nearest real player, 77 m at worst.
- **Both Tigrs were abandoned before the PL gave them an order** (19:57 and 20:03): they drove into something, and the game makes a crew get out for good when its vehicle is stuck (`SCR_AIProcessFailedMovementResult`). One crew of three then did not walk to its target for 6 minutes (`stuck`), and moved normally once the game had removed the car. Not explained.
- Only `join` and `sitrep` carried `veh`, so the page took both crews for mounted until the next SITREP (18 and 46 minutes) and offered them Move only. Fixed on 2026-12-29, see "Vehicles in reports".
- The Morton QRFs fired after `/opforpl off`, so a mounted QRF under a PL is still unseen.

Seen there and not explained: a man of a two-man squad on defence wandered 110 m off his post and then trailed up to 250 m behind.

**Fixed positions (2026-12-28):** built on the website and in the mod. Testbed `posts` passed (2 prop crews and 2 plugin crews recognised, 7 other groups left free, 60 FPS), page tried in EN and RU.

The uploads of TS Replay 0.2.1 and TS Ops Planner 1.0.9 on 2026-12-27 hung in Bohemia's queue; both mods were published again the next day. The Workshop page is cached: add `?x=<anything>` to its address to see the current version.

**Order builder, treeline defence, chained moves, patrols (2026-12-28):** built on the website and in the mod, see "How it is built". Tested with the simulated game in EN and RU and in the testbed: every old scenario still passes, `watch`, `route` (also with streaming), `patrol` and `flank` pass. Nobody has given these orders in a real session yet.

**AI testbed (2026-12-28, before the order builder):** 19 fights with the voice mute fix, up to four servers at once (see its README). `defend` (new), `dead`, `holdfire`, `withdraw`, `orders` and `orders:stream` pass every time, `gone` passed once and was unclear twice, `push` passed 4 of 5: when the halves of a squad swap roles, men still on their old move cover late and nobody fires for 12 to 15 s (seen 3 times, TS AI, board #35, not fixed). `dead` can fail: with the stop rule switched off the squad fired for 45 s into the dead.

**Bug found and fixed (board #32): TS AI's voice mute switched off the defend order.** `TS_AI_Voices.c` marked a muted line as failed, but `ActivityDefend.bt` starts with a synchronous `SCR_AITalk` and gives up when it fails: no sectors, no cover, no guns, the men idle. On since 2026-11-19, and still so on the production server (default) until TS AI is published. Fixed with one line (`CompleteRequest`) on the evening of 2026-12-27. Tested 2026-12-28: defenders run the defend behaviour in 98 to 100 % of the samples. In 13 recorded runs no soldier ever ran `SCR_AIDefendBehavior`. With `muteVoices` false, or with `CompleteRequest` instead of `FailRequest` in a temporary copy, they defend. From reading only: search and destroy, get in, get out and the low ammo report wait for a voice line too. With the fix the game mans a gun next to a defending squad by itself (`guns`, 2 of 2). `ManGuns` stays for now: from the code the game hands out guns again only every 150 to 180 s, so a killed gunner would be replaced late.

## What is left

**The task board is the current list** (since 2026-12-27; link in the table above). The user edits it in the browser, Claude through the `claude-artifacts` tools: `db_list` / `db_write`, slug `769ffe83-4bdf-4726-9133-1357ab6e0866`, collection `tasks`. Read it before starting work and move the cards as work gets done.

- Fields: `n` (the #number the user quotes; new card = highest + 1), `title`, `note`, `col` (`inbox`, `todo`, `doing`, `check`, `done`, `later`), `pos` (order in the column), `owner` (`user`, `claude` or empty), `area`, `wait` (what it waits for), `high`, `createdAt`, `doneAt` (set it when a card goes to `done`).
- Change a card with `update` and `ifVersion`, never `set`: the user may have edited it.

The list as it was on 2026-12-27, with the background:

1. ~~The testbed runs.~~ Done 2026-12-27.
2. The user publishes TS Replay, then TS Ops Planner, then TS AI. Publishing TS AI also ships the user's own "vehicle relocate" work of 2026-12-16, which is on by default and untested here.
3. ~~Commit and deploy the website changes.~~ Done 2026-12-28.
4. ~~The user removes `TS Opfor Test` from the production server's mod list.~~ Not loaded any more on 2026-12-28.
5. Playtest on the server with 2 to 4 people, the user as PL: frame rate, reply times, the 5-minute disconnect, exclude and include by a Game Master, `/opforpl off` with players near a zone, Remote PL at the same time. Then a first event with a trusted PL.

**Ideas left out of the first version:** reserves (not needed: QRFs come from the toolkit), preparation phase, 3D map, the PL's own lines (markers exist since 2026-12-29), debrief view.

**Known wart:** after the recorder has given up, `/opforpl` still says "try again in a few seconds".

**Risks:** the load of a full event is unmeasured (56-57 FPS with about 200 AI awake and one player). If it drops, keep only groups with an order awake. Delays may feel wrong; all numbers sit in `$profile:TS_Opfor/settings.json` and can be changed between playtests without publishing.

## How to test a change

| Changed | Run |
|---|---|
| Website | `npx tsc --noEmit` and `npm run build` in `web/`, then the page with `opfor-mock-game.mjs`, EN and RU |
| Mod or TS AI | `python tools/ai-testbed/testbed.py run <scenario> ...` or `run all` |
| Chat command, Game Master menu | by hand in Workbench Play with `web/scripts/wb-dev-proxy.mjs`; setup in `CLAUDE.md`, "Platoon Net", "Testing in Workbench Play" |

Ask of every new limit which wanted behaviour it could cut off, and test that too: the first suppression fix passed all its tests and still stopped the covering fire of bounding squads.

Release order: website first (inactive without the mod), then TS Replay, then TS Ops Planner. The user publishes the mods.

## How it is built

- **The website never receives the truth.** The game server decides what a leader noticed, when he reports it and how wrong he is. `cleanData` in `lib/opforNet.ts` keeps a whitelist of fields, so a mod mistake cannot push real positions to the page. An order to a dead group is accepted like any other and gets no answer; nothing on the page may say or hint "group lost" except the length of the silence.
- **Separate from Remote PL** (own tables `opfor_sessions` / `opfor_log` / `opfor_marks`, own routes, own page), so both seats work in one session. It shares only `hashToken`. The page is NOT a mode of `app/page.tsx`: that page loads the players' plan. `/api/opfor/<code>/meta` picks the terrain fields one by one for the same reason (`meta.planCode` must never get out).
- **One append-only log** of orders (`pl`), reports (`net`) and system lines (`sys`). `lib/opforState.ts` `buildPicture()` derives groups, contacts and order states from it (pure; the debrief can reuse it). A mark ("lost", contact taken off) holds only until the next report from that group.
- **Protocol** `POST /api/opfor/<code>/sync` (Basic Auth; **in the `middleware.ts` matcher**, a new game endpoint is public until it is added there): up `{req, ack, outbox:[{id, kind, gid, re, t, data}], invite}`, down `{req, outAck, plOnline, inbox:[{seq, gid, kind, x, z, r, roe, pts, cycle, slow, dir, text, n}]}`; `admins` (how many are on the server) goes up, too. `req` is echoed so the game can drop a late answer; `plOnline` = the PL has the page open; inbox fields are always all present and never floats. Kinds and data fields: `lib/opforTypes.ts`. The first report of a group must be `join` (who, callsign numbers, position); reports from an unknown gid are ignored by the page.
- **Wording lives on the web** (`lib/opforText.ts`, EN + RU, by tone 0 calm / 1 tense / 2 panicked, `v` picks the variant): the game sends type, tone and values, never sentences. Town names arrive as string keys (`#AR-MapLocation_Provins`) and are looked up in `lib/placeNames.json` (generated by `scripts/gen-place-names.mjs` from the unpacked game data; re-run after a game update).
- **DEFEND reports (user rule, 2026-12-27):** the group has to move: `ack` ("moving to the defence point"), then `arrived` with `moved: 1` once inside the defend radius ("reached ..., setting up defence"). Already inside the radius: no `ack`, only `arrived` with `moved: 0` ("in position at ..., setting up defence"). The group list then shows "Defend, in position".
- **Page** `components/opfor/` ("Mix 2" design, built 2026-12-27; mockups: https://claude.ai/artifact/2TC1VgSWNB2YRpPrbtwaRn): everything floats over a full-screen map. `OpforView` (selection, order placing, hotkeys by `e.code`, map buttons, notices), `OpforMap` (`MapClient` + one layer through its `children` prop; 2D only), `OpforBubbles`, `OpforToolbar` (left edge; new features get a button there; `...` = settings, kept per browser by `lib/useOpforPrefs.ts`), `OpforGroupList` (panel of the toolbar, garrisons folded by default), `OpforCommandBar` (orders | ROE | report requests), `OpforLog` (one plate per message, no panel; follows the selected group by itself), `icons.tsx`, `ui.tsx`. Orders: next point. Own troops use the red OPFOR symbols, reported players the blue ones. Desktop only.
- **Order builder (2026-12-28, board #25, #26, #17, #33)**, `lib/opforDraft.ts` (pure; map, bar and keys all read the same draft):
  - M, D, S or W starts a draft for the selected group. Clicks fill in what is missing, the yellow line in the command bar says what that is; once nothing is, the "Give the order" button turns yellow. **Space** sends (without a draft it still jumps to the last report). Right click or Backspace takes the last click back, Esc drops the draft. A failed send gives the draft back.
  - Move: up to 10 points (`ROUTE_MAX`); 1 = Repeat (round and round, at least 2 points), 2 = Relaxed. Repeat makes it a "Patrol" everywhere on the page.
  - Defend: 1 = all round (centre, radius), 2 = one side (plus a direction), 3 = line (two ends 10 to 200 m apart, plus a direction).
  - Assault and withdraw: one point.
  - **Right click without a draft still sends a plain move at once** (Claude's choice, the quick way for a simple order; the user has not confirmed it).
  - Format: a route or the two ends of a line are in `pts` (flat, x z x z), `cycle` and `slow` are 0 or 1, `dir` is a bearing or -1. `x`, `z`, `r` are always filled too: the last point of a route, the middle of a line with a radius that holds it.
- **Line of sight (2026-12-28, board #31):** the eye button or R: click the place to look from, click again for the distance; ground that can't be seen from there gets dark. Same calculation as the Ops Planner's Radial LOS (`lib/radialLos.ts`): hills only, no trees or buildings, eyes and target 1.7 m up. A finished circle or ruler stays on the map while he gives orders, Esc clears it. Over 1.6 km it is drawn coarser.
- **Contact panel (2026-12-28, board #37):** the squad in "Reported by ..." is a link that selects it and pans the map to it.
- **Local dev server:** when web files were edited while `next dev` was off, its old cache can make the page reload without end. Delete `web/.next/dev` and start again (the testbed does that by itself).
- **Reports on a route:** a move over several points reports each of them (`leg` with the point's number), then `arrived`. A patrol says when it starts its round (`leg` 1) and then "round finished" (`lap`) at most every `patrolReportSec` (300). A point they find no way to (across water, inside a closed house) is left out for good and reported once (`skip`), they go on with the next; `stuck` only when nothing is left, or for the last point of a move.
- **Only `OpforMap` and the layers it loads (`OpforBubbles`, `OpforGarrisonArea`, `OpforMarkerLayer`, `OpforPosts`) may import Leaflet.** `OpforMap` is loaded with `ssr: false`; a value imported from it elsewhere pulls Leaflet into the server render and the page answers 500 (types are fine).
- **Empty map at the start (user, 2026-12-27):** groups report in 30-60 s after `/opforpl`. Until the first one does, a card in the middle says that the game is loading the forces, or that there is no contact with the game; for 45 s after the first report a notice says that more are coming. After `/opforpl off` a link that is alive more than 30 s after `closed` means the mode was opened again (the game stops polling after 20 s), so the card replaces the "closed" notice.
- **Bubbles**: one per group, the newest report wins, only for lines that came in after the page opened. The 5 s are the CSS animation itself (`.opfor-bubble` in `globals.css`): its end removes the bubble and hovering pauses it, so it must also run with reduced motion. They live in their own Leaflet pane, which has to stop `click` itself: closing removes the button before the click reaches the map, and the map would then deselect the group.
- **One icon per kind of report (2026-12-28; design: https://claude.ai/artifact/Pq4kyi9ZQvKXdBaGe94Dv2):** `messageLook` in `icons.tsx` decides icon and colours for the log and the bubbles, `troubleColor` the "!" on the map marker. **Under fire is the only red one (user)**, the other trouble stays orange; order done = green icon, refused or stuck = pink, route point left out = yellow. A contact the same leader has reported before (same `cid`) gets a dimmed tile in the log (`repeatedContacts`), its bubble stays orange. "Holding fire" is only in the text. A new report kind needs an entry in `ICON` under its own name, else it shows the plain arrow. The trouble labels in the command bar and the group list still use the orange triangle for everything.
- **What kind of group it is (2026-12-28, board #36):** `join` carries `name` (a game string key like `#AR-Group_MGTeam`, or a mod's plain text) and `kit` (one role per man, `#AR-Role_Medic`; groups only, not garrisons). The page looks the keys up in `lib/groupNames.json` (EN + RU, written by `scripts/gen-place-names.mjs`) and leaves out what it doesn't know. The name shows in the command bar, the group list and the first radio line; the roles on a card beside the marker while the pointer is on it (`groupCard` in `OpforMap`, CSS only). The card shows who is left and, in red and struck through, whom the leader has reported down, see "Who is down".
- **Vehicles in reports (2026-12-29, board #46 and #48):**
  - Every report of a group carries `veh` (one man aboard is enough, the same rule by which the mod refuses orders) and `vn`, the name of the vehicle. Garrisons carry neither. A contact that is a vehicle carries its name in `cv`.
  - **Leaders report by themselves when they got out, or in** (`ride`), once that has lasted 20 s (`WatchRide` in `TS_OpforSenses`). `veh` in every report alone would not have helped: in the first event one abandoned crew had nothing to report for 45 minutes. With `veh` 0, `vn` is the vehicle they left.
  - The name is the one in the prefab (`SCR_EditableVehicleComponent`): a string key, a mod's plain text, or several keys glued together (`#TF-Vehicle-Gaz233114 - #TF-Vehicle-Color-Tan (#TF-Vehicle-Weapons-KORD)`). The page puts it together from `lib/vehicleNames.json`, written by `scripts/gen-vehicle-names.mjs` from the unpacked game and mods (RHS, WCS, Tactical Flava, British Forces ...); run it again after unpacking a mod with new vehicles. Names given by hand (`OURS` there): the Tactical Flava GAZ is "Tigr" (user, 2026-12-29). A key it doesn't know is left out, then the page says "an armoured vehicle" as before.
  - Shown in full in the radio line, on the contact panel and the group's card, short ("BRDM-2", `vehicleShort`) on the map, in the group list and the command bar. A group in a vehicle has a small truck in the corner of its symbol, like the wall of a fixed position (user, 2026-12-29).
  - An enemy vehicle is named exactly from any distance at which it is seen at all; only its place is off.
  - Tested on 2026-12-29: testbed `vehicles` (new), `posts`, `orders` and `removed` pass, page tried in EN and RU. Vehicles of mods only by the names in their files, not in game.
- **ROE on the marker (2026-12-29, board #54):** "return fire" and "hold fire" show as an icon in the top right corner of a group's symbol (`roeSvg`), "fire at will" shows nothing. It is the ROE the leader has confirmed, like in the group list. The "!" for trouble sits at the bottom right since then.
- **Garrison area (2026-12-29, board #47):** pointing at a garrison's symbol shows a red area where its men are, stronger where more of them are (`OpforGarrisonArea.tsx`). The `join` of a garrison carries `area`, flat `[x, z, men, ...]` per square of 20 m (`WriteArea`). **It always shows the first report (user):** losses and SITREPs never change it, so it gives nothing away; it goes only when the PL marks the garrison as lost, and comes back if the garrison reports again. It goes by the distance of the pointer to the symbol, so it also works while an order is being put together.
- **Who is down (user, 2026-12-29, board #51):** every report of a group that states its strength (`join`, `sitrep`, `casualty`, `leader`, `joined`) carries `down`, the roles of all men the leader counts as lost at that moment (`TS_OpforRoster.c`). It is the whole list each time, so a man who gets up again leaves it with the next such report. Unconscious counts as down. `kit` comes again only when somebody joined or left. Men who go to another group alive are no loss. A loss that waits for its delay, or a squad wiped out before it could speak, never shows. Without `down` (older mod) the card says "At the first report" and crosses nobody out. Garrisons have neither.
- **Flee and regroup (user, 2026-12-29, board #50, `TS_OpforRegroup.c`):** order kind `regroup`, no place. The button (F) shows only while a squad on foot has reported one man (`canRegroup`), and it goes out at once, there is nothing to click on the map. He confirms, runs like a withdrawal but without tiring to the closest squad on foot that takes orders, and joins its AI group within `joinRadius` (15 m). That squad reports `joined` (`who` = gid of his squad, `role`), and only then the page takes his marker away. Until that report he doesn't count in its strength; if he falls before it, nobody mentions him.
  - He stays under command on the way: he answers a SITREP, and any other order calls him back.
  - He picks again when his target dies, leaves or another one is much closer. A squad down to one man itself only counts when there is no other. No way to two squads: `stuck`. Nobody to join: refused with `cannot`, the same word as for a place he can't reach, so the PL doesn't learn that everybody is dead. More than one man standing: refused with `notalone`.
  - `/opforpl off` stops him where he is. His old group is deleted by the game, for the mission it counts as wiped out. He belongs to the zone of his new squad.
  - Testbed: `lone` (also with streaming), `lonehunt`, `lonecut`, `loneoff`. **They passed with the automatic version; since it became an order the mod is only compiled and the page tried with the simulated game (user's decision). Run them before relying on it.**
- **Messages with the admins (2026-12-29, board #39):** order and report kind `msg`, gid 0, `text` (300 characters, one line) and, from the game, `from` (the admin's name). **The page calls every admin "GSO", in both languages (user, 2026-12-29)**; in the game admins see each other's names. The messages are in the session log but not on the radio: `OpforView` takes them out before anything else reads the log. `lib/opforMessages.ts` cleans them on the website, `TS_OpforMessages.Clean` in the mod. **A control character left in the text would make every further poll unreadable**, because the outbox is sent again until it is confirmed.
  - "Delivered" = the game's `ack` has reached the message. The poll also carries `admins`; a mod without that field knows no messages, and the page locks the composer.
  - In the game (`TS_OpforMessages.c`, `TS_OpforMessageDialog.c`): the last 20 while the mode is on. `SyncGameMasters` gives each admin's machine what it lacks, together with "the PL is online", which decides whether the radial entry shows. The dialog is the toolkit's message dialog with Platoon Net's feed layout above it, because a layout made outside Workbench does not load.
  - A hint replaces the one on screen, so messages in quick succession are shown together.
- **Players are told that a human commands the enemy (2026-12-29, board #15):** one hint to everybody who is there when the PL first comes online, once per opened mode. No name, nothing when he leaves, nothing for who joins later. Testbed scenario `messages` checks both with made-up players; not seen in a real client yet.
- **Fortifications and static weapons (2026-12-29, board #49):** the map shows the prepared positions of the PL's side (`OpforPosts.tsx`, `lib/opforPosts.ts`, mod `TS_OpforPosts.c`), small and dark under the squads, with a tip on hover. Switch in the settings, on by default.
  - Report `posts`, gid 0, flat `[kind, x, z, bearing, ...]`, 40 per report; kind = fortification * 100 + weapon (tens = kind, ones = model). **The same numbers stand in `TS_OpforPosts.c` and `lib/opforPosts.ts`.** It never shows in the radio log.
  - **Whose it is, the men decide:** one of his men within `postReach` (60 m) when he was first found, nobody of the players' side closer. Never by the faction in the prefab's name: 46 of 260 manned props are named after the players' side.
  - **The list is made once**, in portions while the zones are populated, and kept for the whole mission, like the garrison area: a lost gun changes nothing and a second `/opforpl` sends the same list. Only the crew of a fortification found later can add to it.
  - Recognised by prefab name (`ReadKind`), outermost composition first. Everything else in a `/Slotted/` composition is a camp and its sandbags don't count. Loose sandbags only from `PrefabsEditable`, barricades only from `/Slotted/`: maps like Zarichne are full of both. New weapons go into `FindModel` and `MODEL_NAME`.
  - A look around costs up to about 25 ms, two per second while the list is made.
  - Checked with `defences` and in five real missions: 8 (Happy Birthday Wildschwein), 9, 23, 24 and 36 positions. Weapons of mods only by the names in their files.
- **His own markers (2026-12-29, board #52):** the toolbar button "Markers" opens the Ops Planner's marker panel (`components/MarkerForm.tsx` and `lib/placedMarkers.ts`, used by the planner page too, so a change there changes both). They are his alone: kept in the browser per session (`ts-opfor-markers-<CODE>`, `lib/useOpforMarkers.ts`), never sent to the server or the game, so **another computer or browser won't have them**. A new session starts empty.
  - While the panel is open from its button the marker tool owns clicks on empty ground. Selecting a squad or contact, starting an order or measuring closes it (`endMarking` in `OpforView`); a new tool that takes map clicks has to do the same. Esc and right click go one step back (selected marker, then the tool), so a right click never sends a move from there.
  - With the tool off a click on a marker edits it and a drag only moves it, as in Remote PL. Delete or Backspace removes the selected one. Hotkeys wait while he types, drags or turns a marker.
  - `OpforMarkerLayer` has a pane of its own (590) below squads and contacts, so a click on a squad always gets the squad. While an order or a measurement is under way the pane lets the mouse through (`.opfor-inert`): Leaflet can't make a marker inert once it is on the map.
- **Artillery on request (2026-12-29, board #19):** `TS_OpforArtillery.c` (`modded TS_AiArtilleryComponent` + `TS_OpforArtillery`), `lib/opforArtillery.ts`, `components/opfor/OpforArtilleryPanel.tsx`.
  - Takes over the mission's `TS_AiArtilleryComponent` while `/opforpl` is open and the PL is connected (pauses automated `EvaluateStrike()`, shares its remaining HE round pool, cooldown range, inaccuracy offset, warning red smoke and shell prefabs). Returns to automated strikes on `/opforpl off` or after `artyGraceSec` (25 s) of PL disconnect, syncing updated rounds/cooldown if the PL reconnects.
  - Hidden in the UI when `TS_AiArtilleryComponent` is missing or disabled (`m_bEnabled 0`). **No truth leak when destroyed:** if `TS_ScenarioFrameworkActionStopArtillery` sets `m_bActive 0`, nothing is sent to the web; Hammer simply stops answering requests.
  - HE only; patterns **Circle** (`25–200 m`) and **Line** (`25–400 m`, exact drawn bearing, `25 m` lateral scatter width via `TS_BarrageEffectsModule`), **1–10 rounds** (clamped to remaining pool; `-1` unlimited supported). All bounds/timings live in `TS_Opfor/settings.json`.
  - Protocol (gid 0): order `strike`, hidden snapshot `battery`, radio replies `strike_ack` (~3 s), `strike_shot` (~20 s; deducts rounds, rolls ETA `30–60 s`, starts cooldown immediately, disables toolbar button with circular countdown ring), warning smoke at `ETA - m_fWarningDelay` (20 s before splash), barrage + `strike_splash` at `ETA` (clears faint in-flight map overlay), and `strike_ready` when cooldown finishes. Callsign **Hammer / Молот** in EN/RU radio log.
  - Verified with `tsc --noEmit`, `npm run build`, `opfor-mock-game.mjs` (`battery off/on/rounds/ready`, `--no-arty`), and `tools/ai-testbed` scenario `artillery` (PASS, 58 FPS, zero script errors).
- **NATO symbols** come from `join.gt` (`GROUP_TYPES`: inf, rec, at, mg, sni, med, mor, veh, arm). The mod decides (`FindType`): vehicle, then words in the prefab name, then the prefab's own symbol, then launchers. The game has no hostile picture for machine gun and sniper, and its hostile medical is the same as infantry: those three are drawn by `scripts/gen-opfor-symbols.py`. Without it a group shows as infantry, or motorized when `veh` is 1.
- **Game mod** = `TS Ops Planner/Scripts/Game/TS_Opfor/` in the Workbench addons dir (not in this repo; steps 2 to 5 built 2026-12-27). `TS_OpforComponent` (GameMode: `/opforpl`, poll, once-a-second work loop), `TS_OpforRelayComponent` (PlayerController), `TS_OpforZones` (populates zones one by one, raises the active-AI limit, hands both back), `TS_OpforRegistry` (scans all AI every 10 s, sorts into groups and garrisons, callsigns, `gt`), `TS_OpforUnit`, `TS_OpforSenses` (what the men notice: enemies, losses, fire, shells, leader down), `TS_OpforReports` (a report waits its delay and is written when due; nobody conscious = never sent), `TS_OpforPlaces`, `TS_OpforTuning` (`$profile:TS_Opfor/settings.json`, re-read on every `/opforpl`, whole numbers only). `TS_OpforContextAction` (Game Master menu). Nothing runs before `/opforpl`, and only admins' machines ever learn that the mode is on, apart from the one hint to all players when the PL comes online. A group is only sorted after its size stayed the same for `settleScans` scans (squads spawn man by man, SmartGarrison splits its squad afterwards). Kill-task targets (`SlotKill`) and zones with a despawn range under 300 m (minefields) are left alone.
- **Orders in the mod** (`TS_OpforOrders`): the leader answers and acts 4-10 s after the order; a newer movement order replaces one he hasn't acted on yet. The mission's waypoints are taken off the group with every order and never deleted (it needs them when the group respawns). Own waypoints are named `TS_OPL_<gid>_<n>`. MOVE = priority level 70 (keeps moving past contacts, group activity 120 beats attack 70), WITHDRAW = 1000, everything else 0. Rules bought with engine behaviour:
  - Arrival is the leader's distance to the target; the engine also "completes" a waypoint whose move failed. Failed moves are retried 3 times (not counted during a firefight), then `stuck`.
  - DEFEND with the group outside the radius is a Move first and becomes a Defend waypoint at the edge. Never `Defend_CP`, it teleports soldiers.
  - **Navmesh streaming (2026-12-27, found in the first Workbench playtest):** without `-disableNavmeshStreaming` (Workbench, other people's servers) the navmesh exists only around units. `GetClosestPositionOnNavmesh` then fails for a point about 170 m or more from the group (order refused with `cannot`) or snaps up to 50 m short of it. `IsGroundReady` asks for the tile when the order comes in (`NavmeshWorldComponent.LoadTileIn`) and holds the order up to 15 s; after that the clicked point itself is used. The TS server and `server.ps1` run with the flag, so **test orders without it as well**.
  - WITHDRAW throws smoke first (`SCR_AIActivitySmokeCoverFeature.Execute`, only with known enemies) and moves 5 s later: a move at priority 1000 would cancel the throw.
  - Taking over removes the group's usable vehicles and guns (`RemoveUsableVehicle`), else a tripod crew walks back to its gun from any distance once it holds. The crew gets a gun back when it holds within the hold or defend radius of it, and told to defend the spot it stands on it never loses it. `ManGuns` then seats the man closest to the gun (`SCR_AIMessage_GetIn` with the seat, 5 s after the hold began because a new defend activity cancels what the men do, repeated every 10 s while the seat is empty, so a killed gunner is replaced). The mod has to do this: vanilla `ActivityDefend.bt` has a `SCR_AIFindTurrets` node for it, but it never ran for any defending group (1.9, instrumented 2026-12-27). Probable cause, found later that day: TS AI's voice mute stops that tree at its first node, see "State".
  - **WITHDRAW sprints (user, 2026-12-27):** three settings on the group's `SCR_AIGroupSettingsComponent` (group speed, soldier speed, standing), which hands them to every man; `RemoveOwnWaypoint` takes them off. The setting alone is not enough: with full kit stamina is gone after 15 s / 65 m and the pace falls from 5.4 to 3.8 m/s, a normal move. `CatchBreath` therefore refills it for `withdrawSprintSec` (60) seconds, about 260 m.
  - **Routes (2026-12-28):** one waypoint at a time, `GoOn` sets the next when the leader is within `arriveRadius` of a point. Every point has to be walkable when the order comes, else `cannot`; the navmesh of the next leg is asked for one leg ahead. Relaxed = the game's patrol waypoint (walk, about 1.5 m/s) at priority 0, so they stop for a fight, and a fight never counts as being stuck. After `/opforpl off` nobody could stop a patrol, so it finishes its round and holds.
  - **On the way or stuck (2026-12-28):** progress is getting closer to the target, or on foot the leader reaching ground he has not been to on this leg (`IsNewGround`, 30 m apart). The way round a lake leads away from the target for minutes. Going up and down the same path does not count, so nobody can walk about for good: a squad put on an island gives up (`nowhere`).
  - **Stuck squads (2026-12-28):** patrols through a gap in Provins stood still for good in 3 of 4 runs. The leader counted as "there" 25 m short of the point, turned round inside the gap and met his own men. Now they go to within 8 m of a point on the way (`IsAtPoint`), and any squad that does not get on makes a short halt first (`Unblock`: a defend waypoint for 25 s spreads the men out), twice per leg, before the leader gives up or leaves the point out.
  - **A defence that watches one side** (`TS_OpforDefence.c`): `modded SCR_DefendWaypoint` holds direction and line, `modded SCR_AIDefendActivity` hands out the places. Without a direction the game's own code runs, so nothing changes for the mission's own defenders. How it works: "Defend along a line" below.
  - RETURN_FIRE only counts shots near the leader. A health drop of 5 % within a second on any man is passed on with `AddOrUpdateGunshot(..., true)`.
  - **Vehicles only take MOVE (user, 2026-12-28, board #18):** one or more points and Repeat, no pace; everything else is refused with `mounted`, and the page offers only Move. Driven for the first time on the TS server on 2026-12-28: 3 moves of 150 to 450 m, all arrived. The vehicle they sit in stays theirs (`TakeOver`), the waypoint is the game's normal move at priority 0 (like the mission's mounted patrols, so they may stop to fight), a point counts from 20 m on (`vehicleRadius`), driving anywhere counts as progress because roads also lead away from the target, and at the end they get no waypoint at all: a defend waypoint would make them get out.
  - **Fixed positions (user, 2026-12-28):** the mod never touches these groups, so they keep the mission's waypoint and their gun; every order but SITREP and check-in is refused with `cannot`, and the website doesn't send one (`isKnownGroup` = `static`). `join` carries `fix: 1`; the page lists them folded under "Fixed positions" and marks them with a small wall. Recognised once, when the group is found (`Sort`), by any of:
    - the slot that spawned it is called `SlotAIPropDef<N>`: TS Mission Builder's defence group of a prop (744 of 744 such areas in the mission folders);
    - its own waypoint is `AIWaypoint_Defend_CP`: the toolkit's Fortification plugin, and checkpoints made by hand in older missions.
    - **a crew placed by hand (2026-12-29, board #55, `IsCrew`):** up to 4 men of the mission, one of them within 10 m of a fortification or static weapon, on foot, with no waypoint or only a defend or "get in nearest" one close by. In 39 local missions 82 groups placed by hand stand within 10 m of a fortification, and all but 3 are sentry teams, pairs and other small teams; from 10 m on most are rifle squads. Trenches, barricades and loose sandbags don't count;
    - **a lone soldier at a static weapon (`IsGunner`)**, or with a "get in nearest" waypoint next to one. He has a callsign of his own and the symbol of his weapon (`mg`, `at`, `mor`). All other lone soldiers are garrison.
    Both were wrong in Spray and Pray: the gunners at the KORD and the NSV counted as garrison, the team in the checkpoint as a free group. Tested on 2026-12-29 with `crews` (new), `posts` and `defences`: all pass. Not tested: a gunner who is still on his way to the gun, and Spray and Pray itself.
  - **Garrisons (2026-12-29, board #57, `TS_OpforGarrisons.c`):** lone soldiers wait until the zones are populated and nobody new turned up, then they are sorted all at once: the two closest clusters are put together as long as everybody stays within `garrisonRadius` (100 m) of the common centre and the gap between the two is no wider than that. Late men join a garrison within that distance or form a new one. `join` carries `place`, `side` (1 = north, clockwise to 8 = north-west, missing = at the place) and `no` (2 and up for the same name, from 1 without a place within `garrisonPlaceRadius`, 500 m). Towns go before other places.
    - Before, whoever was found first decided. In Spray and Pray a post 800 m south of Novy Sobor borrowed the town's name because no other place was near, and then the whole town joined that garrison.
    - `townRadius` and `clusterRadius` in an existing `settings.json` are ignored.
    - The page builds the name (`garrisonPlace` in `opforText.ts`), tried with the simulated game in EN and RU. Tested on 2026-12-29 with `crews`: names, sides, and two men 160 m apart stay two garrisons. The first version still put two pairs 200 m apart together, hence the limit for the gap. Numbers ("Garrison 1") only with the simulated game: on Everon everything had a place near.
  - Groups in vehicles take ROE, SITREP and check-in; points in the sea are refused with `cannot`.
- **Combat reports in the mod** (`TS_OpforSenses`, once a second; eyes and suppression every other second):
  - **Enemies come from each man's own `PerceptionComponent`** (`ETargetCategory.ENEMY`, seen within 3 s, exposure > 0), never from the group's target list: that one also holds shots only heard and the contacts TS AI passes between groups. Checked: groups that TS AI had told about 9 enemies reported none.
  - Sightings within 100 m become one contact with its own `cid`; a vehicle is always its own contact, named by `Vehicle.m_eVehicleType` first (the AI's unit type counts a Humvee as armoured). The place is off by up to 15 % of the distance and the number by up to a third, with **one fixed error per contact**: a new one in each report would make a standing enemy jump, and the average would give the truth away.
  - A kill counts only when somebody saw the man within 10 s before; otherwise they still believe he is there.
  - First report 15-30 s after the sighting; again after 60 s when the contact moved 50 m or changed size, else after 180 s. "Under fire" and "artillery" at most every 180 s, casualties whenever fewer men stand than he last said (`m_iToldMen`; men who wake up again cancel it).
  - Under fire = any man's suppression at 20 % within the last 30 s: answers take 15-40 s and orders start just as late. Tense tone and SITREP "fight" = under fire or an enemy in sight within 30 s.
  - Leader down (unconscious counts): nobody answers for 60-120 s (garrison 60-180 s), orders and reports wait, then the successor's `leader` report comes first. Contact, fire and artillery older than 90 s by then are dropped. If the leader is back on his feet by then, he goes on without a word.
  - Shells: `SCR_ExplosionAmmoEffect.GetOnExplosionAmmoEffect()`, prefab chain contains `MortarShell` or `Shell_`, within 100 m of a man.
  - **One-man garrison groups keep having no faction** (`garrisonFaction 0`). The plan was to give them one while the mode is on, but they see and report just as well without it, and with it men left their posts by 62-137 m towards the enemy in two test runs (without it 13 m at most).
  - Garrison soldiers sleep without players nearby and then see nothing; a test without players has to wake them (`TS_AIWakeHelper.KeepAwake`).
- **Disconnect** (`WatchPresence`): `plOnline` 0 or six failed polls in a row for `absenceSec` (300) lifts all ROE and nothing else, once, and only if the PL had set any; the page gets `released`, and `retaken` when he is back. **An idle PL is not gone (user, 2026-12-27):** the open event stream counts, not his activity. The page's notice stays until his next order.
- **Game Master** (`TS_OpforContextAction`): two menu actions, exclude and include, added at runtime through a modded `SCR_ContextActionsEditorComponent` like the toolkit's; a clicked soldier stands for his group. Admins' machines get mode and excluded list through an owner RPC every 3 s when something changed (`TellGameMaster_S`). Exclude takes off our waypoint, ROE, waiting orders and reports and sends `gone`; include lets the next scans find the group as a new one (new number and callsign). Garrisons can't be excluded.
- **`/opforpl off`** (`WindDown`, once a second): the page gets `closed` and reports stop at once, ROE is lifted, running orders are finished in silence and end in a hold; groups that are done may sleep again. A zone is handed back once no living player is inside its own range or within `zoneReleaseRange` (600 m) of one of its men, the AI limit follows the last zone, then the timer stops. `m_Zones` and `m_Registry` outlive the mode, so a second `/opforpl` finds the groups where they are (same callsign, new number, garrisons sorted anew).
- **After `closed`**, the first new report empties the page's picture: the game numbers its groups on, the old ones never answer again.
- **Local server test without players** (2026-12-27): `ArmaReforgerServerDiag.exe` on a small Everon mission plus a throwaway addon that calls `TS_OpforComponent.s_Instance.Open_S()` (returns the link), `ts_replay.json` pointing at `scripts/wb-dev-proxy.mjs`. The Ops Planner mod also needs TS Better Markers (`686B4A229ED16D71`) on an addons path; if a dependency is missing, Workbench silently compiles the base game only, so look for "can't be added" and check that TS Ops Planner is under "Loaded addons" before trusting a clean compile.
- **AI testbed (2026-12-27, `tools/ai-testbed`, guide in its README):** `python tools/ai-testbed/testbed.py run <scenario>` plays a fight on a local server without players, gives orders through the page's API, checks the result (PASS / FAIL) and cleans up. Run it after changes to the Opfor mod or to TS AI; `orders` also with `--stream` (navmesh streaming on).
- **Testing without Arma:** `node web/scripts/opfor-mock-game.mjs --url http://localhost:3003 [--fast] [--quiet]` opens a session by itself on a local planner, prints the link and runs a small war with its own true state. Type `kill 1'2`, `attack 1'2`, `arty 1'2`, `gm 1'2`, `lone 1'2` (leaves one man), `hurt 1'2`, `heal 1'2`, `posts 80`, `admin <text>`, `admins 0`, `away`, `truth`, `drop`, `off`. After changing the shape of the in-memory store restart `next dev` (it survives hot reloads on `globalThis`).
- **Checked 2026-12-27:** 35 API checks (credentials, seat, second user, order validation, repeats, plan leak) against a production build, both in memory and on a real PostgreSQL 17; the page in the browser EN/RU with the simulated game.

## Design choices made while planning

The user has seen them and did not object.

1. ~~Groups in vehicles report but take only ROE, SITREP and check-in.~~ Since 2026-12-28 they also take MOVE.
2. **MOVE outranks normal combat.** The group keeps moving past contacts and shoots back only when fired at. In the February prototype, a plain move stopped at every contact.
3. **The mod gives groups their own callsigns** (Bravo 1'1, 1'2…; groups of one zone share the first number). Lone garrison soldiers would use up the game's own callsigns.
4. **2D map only.**
5. **Zones stay populated** until `/opforpl off`, also while the PL is away. Otherwise a PL who reconnects would find his groups deleted or back at full strength.

Report timing, starting values:

| Situation | Value |
|---|---|
| Reply / SITREP when calm | 4–10 s |
| Reply / SITREP under fire | 15–40 s, and the order starts just as late |
| Radio check-in when calm | 1–3 s |
| Radio check-in under fire | 3–5 s |
| Leader down | Silence for 60–120 s, then the new leader reports |
| First contact report | 15–30 s after the first sighting |
| Next report on the same contact | 60 s at the earliest |

## Directional defence and formations (research and prototype, 2026-12-27, board #27)

Both are possible. The directional defence is built since 2026-12-28 (`TS_OpforDefence.c`), formations are not wanted. It needs the voice mute fix (see "State"), because without it no defend order runs at all.

- **Directional defence.** `SCR_AIDefendActivity.AllocateAgentsToRadialCover` gives every man a sector and spreads them over 360 degrees. Overriding it for our own waypoint is enough: sectors side by side in the wanted arc, sent with `SendDefendSector`. Each man then takes a place in his sector, looks for cover facing that way and watches it. Put the sector's axis point far out (300 m), at the waypoint's own radius the look direction goes wrong near the edge. Set the preset's share of smart actions to 0, guard posts have a direction of their own.
- Measured, 6 men, arc of 90 degrees, no enemy: 88 to 91 % of the time they looked within 60 degrees of the ordered direction (normal defence 34 %, chance is 33 %), all of them on that side of the centre, in cover 25 to 36 % of the time (normal 20 %). They change places every 20 to 180 s; staying put needs an own behaviour tree. Not tested: contact, an attack from behind.
- **Formations.** `SCR_AIGroupFormationSetting.Create(COMMANDING, ...)` on the group's `SCR_AIGroupSettingsComponent`, set before the move, like the withdraw sprint. The game has Wedge (default), Line, Column, StaggeredColumn. Measured with 6 men on the move: column clean (2 m wide or less), staggered column recognisable, **line does not hold** (36 to 46 m deep instead of abreast, two runs, cause unknown).

## Defend along a line (built 2026-12-28, board #33)

What the user wants instead of formations: a squad along a treeline, watching one direction. First tried as a prototype, then built into the mod (`TS_OpforDefence.c`).

- How: override `SCR_AIDefendActivity.AllocateAgentsToRadialCover` for our own waypoint. Sort the men along the line (nobody crosses), give each his own small Defend waypoint (radius 3 m) on the line, spawned but never added to the group, and send him `SCR_AIMessage_Defend.Create(axis, 25, ..., hisWaypoint, activity)` with the axis point 300 m out in the watched direction. `Defend.bt` takes place and radius from the waypoint in the message, looks for cover within 8 m of him and watches that way. The group's own waypoint stays in the middle, its radius has to hold the whole line: it is also the leash in a fight. Smart action share 0. The activity hands out places again every 150 to 180 s and sometimes in a fight, so keep the small waypoints and reuse them, and delete them with the order.
- Prototype, measured on the wood edge west of Provins (6 men, 65 m, two runs): spots kept to 2 to 3 m (median), 96 to 98 % of the time looking within 60 degrees of the ordered direction, 46 % in cover, 0 to 17 m walked in 2.5 minutes. The spots are so small that the restlessness of the normal defence is gone.
- Attacked from the front by 9 men: they stayed on the line (median 1 to 4 m off, single men up to 22 m), kept facing the enemy and lost 0 and 1 man in 3 minutes.
- **As built (2026-12-28, testbed `watch` and `flank`):** 1 to 3 m off the line, men between the ends 90 to 95 % of the time on the ordered side, 45 to 60 % in cover. A one-sided area defence: 82 to 86 %.
- **The men at the ends look 45 degrees outwards** (from 4 men on). Attacked from its open end, a line that only looked ahead fought back in 1 of 3 fights; the game's own all-round defence at the same spot did in 3 of 4 (`flankround`); with the ends turned the line did in 3 of 3.
- Not tested: an attack from the rear, a line longer than 65 m, other squad sizes, buildings and slopes.

## What the game knows about a group (investigated and built 2026-12-28, board #36)

Measured with a throwaway probe on a dedicated server: 11 squads of the test mission and 7 prefabs spawned on purpose.

- **The group prefab has a name:** `m_UIInfo` of its `SCR_EditableGroupComponent`, for example `#AR-Group_MGTeam` ("Machine Gun Team" / «Пулеметный расчет»), `#AR-Group_AntiTankTeam`, `#AR-Group_ReconTeam`, `#AR-Group_PlatoonHQ`. Read it from the prefab: `SCR_EditableEntityComponentClass.GetInfo(SCR_EditableEntityComponentClass.GetEditableEntitySource(Resource.Load(prefabName))).GetName()`.
- **Don't take the name of the living group** (`editable.GetInfo().GetName()`): the game works it out anew from the men, and it gets coarser: a platoon HQ becomes "Infantry Squad", sappers "Light Infantry Team".
- **Groups put together from single men** (prefab `Group_Base.et`, for example the crew of a defence position) have no name of their own. The live name is the fallback there (`#AR-GroupName_dLAND_iINFANTRY_GRENADE_aTEAM_Name`, "Grenadier Team").
- **Every soldier has a role name:** `SCR_EditableCharacterComponent` info, `#AR-Role_MachineGunner`, `#AR-Role_AntiTank`, `#AR-Role_Medic`. That gives "2 anti-tank, 1 machine gunner".
- `SCR_AIInfoComponent.HasRole` also knows machine gunner, AT, sniper and grenadier, but says MEDIC for everybody, and missed the grenadiers.
- As built (`FindName` in `TS_OpforRegistry`): the prefab's name first, the living group's only when there is none. Checked in the real game with 16 squads: all had a name, roles and the right symbol.
- The military symbol has icon flags (`EMilitarySymbolIcon`: MACHINEGUN, SNIPER, ANTITANK, RECON, MEDICAL, GRENADE ...), enough for better map symbols than the seven types of today.
- **Coverage:** the mission addons on this PC use 335 group-like prefabs. 40 could not be looked up (mod not unpacked). Of the rest, every real soldier group has a name: 243 a translated game text (RHS, MEI, ChDKZ and most mods reuse the vanilla ones), 48 plain text from the mod ("Duo - RPG Team"), which stays as it is.
- The texts exist in English and Russian: about 45 `AR-Group_*`, 57 `AR-GroupName_*`, 97 `AR-Role_*`. `gen-place-names.mjs` reads the same files.

## Facts from the research that still matter

- Donor code of the first prototype (February 2026, before 1.9): addon `ClaudeCommander` (`GLX_` classes) and `D:\VSCode_dev\arma-reforger\arma-claude-commander` (`docs/research-waypoint-priority.md`).
- Scenario Framework zones are despawned until a player is near, measured from the zone's origin; a group that was moved away is deleted with its zone. AI sleeps about 1000 m from players, and only awake AI counts towards the active-AI limit of 128. With no players on the server nothing sleeps.
- Server load: 19 log samples with 15 or more players and 200-249 AI never fell below 56 FPS (cap 60).
- **QRFs and Game Master groups (board #20, from the code, 2026-12-28; not watched in a real run):** the mod looks for new enemy groups every `scanIntervalSec` (10 s) as long as the mode is on, and takes one over once its size was the same for `settleScans` (2) more looks, so a new group reports in after about 20 to 45 s. That covers the toolkit's foot QRF (one search waypoint at the spawn, nothing afterwards), a mounted QRF, the men it drops off (they become a group of their own) and groups placed by a Game Master, if they are of an enemy faction players can't join. The first order takes the QRF's waypoint off. Mounted QRF: passengers get out when the vehicle comes within `m_fDropoffDistance` (80 m) of its **original** target, whatever the PL ordered; sent elsewhere, they stay aboard.
- Toolkit: one-man garrison groups never get a faction, so vanilla skips their group perception (seen 48 of 48 on a server). Read in code only: the QRF retrigger budget subtracts killed groups for good, so a wave that was wiped out is not replaced.

## What was tested when, and what was not

Server tests of 2026-12-27:
- **Production** (Zargabad, 1 player, 13 zones): 216 of 216 soldiers asleep, 35 of 35 fixed-roster groups complete. Groups not woken: 0 of 3 moved. Kept awake: 3 of 3 arrived (250 m in 80–100 s) and resumed their route.
- **Local** (Everon, 0 players, 8 zones): 6 of 6 arrived and resumed. At the AI limit of 128, 68 soldiers were held back until it was raised.

Step 2 as built (2026-12-27): code in `TS Ops Planner/Scripts/Game/TS_Opfor/`, facts under "How it is built" above. Pulled forward from later steps because the list is useless without them: garrison grouping with the first report, check-in and SITREP answers with the calm delay, and a basic `/opforpl off` (AI limit and zones handed back at once). Still for later: SITREP always sounds calm, garrison leader deaths, giving one-man garrison groups their faction (step 4); 5-minute absence, keeping a zone while players are near its soldiers when the mode ends, Game Master exclude (step 5).

Local server test (Everon, 5 zones, 0 players): 11 groups and 5 garrisons listed, all matching the true state in number, strength, position and type; kill target and minefield left alone; zones populated in 12 s, all listed about a minute after `/opforpl`; off returned the limit to 128 and emptied the zones within 10 s; reopening worked; link loss and recovery lost no order. Not covered: the chat command and link with a real player, sleeping AI with players on the map, modded maps' place names.

Step 3 as built (2026-12-27): `TS_OpforOrders.c`, new numbers in `settings.json` (movePriority, withdrawPriority, arriveRadius, holdRadius, assaultRadius, assaultQuietSec, stuckSec). One addition to the design: a group under orders forgets its machine gun until it is told to hold next to it (since step 5) (a gun crew kept walking back to its tripod). Tested on a local server with AI squads as the enemy: all orders calm and under fire, replaced orders, refusals (sea, vehicle), failed moves, yellow and red ROE after a hit, original task, off in the middle of orders. **Repeated with TS AI and the production settings (contact sharing 300 m, fix and flank, leash 200 m): moves and defences held, so TS AI needs no change so far.** Still open: orders with players and sleeping AI on the map, mortar crews, and the 15-40 s delay under fire (step 4).

Step 4 as built (2026-12-27): `TS_OpforSenses.c`, 15 new numbers in `settings.json`. Contacts are read from each man's own eyes, so nothing TS AI passes on is ever reported. **Changed against the plan: one-man garrison groups do NOT get a faction** (`garrisonFaction`, 0 by default). They see and report without it; with it, men walked 62 to 137 m from their posts towards the enemy in two runs, without it 13 m at most. Contact, fire and artillery reports held up by a leader's death are dropped once they are older than 90 s. Tested on the local server against AI squads, with TS AI and the production settings and once without TS AI: contacts 1 to 26 m from a real enemy, numbers mostly too low; casualties, silence, new leader, wiped group silent, mortar shells, cars, ROE red ("holding fire"), answers under fire after 19 to 42 s, closing and reopening in a fight. 60 FPS, no script errors of ours. Not covered: real players, ranges over 200 m, tanks and APCs as targets, sleeping garrisons waking up when players come.

Step 5 as built (2026-12-27): "original task" removed everywhere, `TS_OpforContextAction.c`, two new numbers in `settings.json` (`absenceSec` 300, `zoneReleaseRange` 600). **Found while testing: a group told to defend next to a tripod gun never mans it by itself**, the game's own search for guns did not run once. The mod now seats a gunner (`ManGuns`), also when the gunner is killed. Tested on the local server with TS AI and the production settings: ROE reset 25 s after the page was closed (test value) while a move went on, no reset while the page was open and idle, exclude and include, a garrison refused, a running move finished after off, zones kept while a stand-in player was near the zone or near a soldier 350 m away from it, the AI limit back to 128, reopening during and after that; the gun crew in all orders. 58 to 60 FPS, no script errors of ours. The Game Master menu was checked by script in Workbench Play with one local player (shown, swaps, gone after off), not clicked by hand. Not covered: real players near a closing zone, a Game Master on a dedicated server, real loss of the web link for 5 minutes.

Step 6 as built (2026-12-27, only `TS_ReplayRecorder.c` in the TS Replay addon, not published): a failed session start is retried every 15 s, 20 tries (about 5 minutes). Refusals (4xx except 408 and 429) stop at once with a clear error, because a wrong password or address in `ts_replay.json` does not fix itself. Two things a bare retry would have broken: events recorded while waiting now go out in portions of 3000 (one 4 MB request would be over the engine's limit), and after giving up they are thrown away instead of piling up all mission. Tested on the local server: website down for 65 s (opened on try 6, 60,000 of 60,000 numbered events arrived in order, `/opforpl` opened right after), a request that hangs, a normal start, 401, and 20 failed tries.

## Parked: morale

Parked by the user on 2026-12-27. Do not build or re-propose it; this is only the design for later.

Until then: SITREP `mood` stays 0, tone is only calm (0) or tense (1, in contact or under fire), never panicked (2), nobody flees, and the refuse reason `broken` is unused. Report delays, wrong numbers from distance, and silence after a wipe are NOT morale and stay in step 4.

Runs from 0 to 100, checked every 2 s.

| Cause | Effect |
|---|---|
| Casualty | −60 × share of the original strength |
| Leader down | −15 |
| A third or more of the group suppressed for 5 s | −1 per second |
| Shell within 100 m | −8 |
| Outnumbered 2 to 1 by enemies it knows of, no friendly group within 500 m | −0.5 per second |
| No contact for 60 s | +0.25 per second, capped by losses |

- Below 50: shaken.
- Below 10: broken. Soldiers drop their weapons, are marked as disarmed and run 400–600 m away from known enemies. The group stops answering, and the PL is not told.
