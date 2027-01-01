# AI testbed

Plays fights between AI squads on a local Arma server without players, gives orders through the Opfor PL page the way a real PL would, and checks what the AI did. Use it after every change to **TS AI** or to **Opfor PL** (the code in TS Ops Planner), before publishing.

It tests the working copies in the Workbench addons folder, so nothing has to be published first.

## Quick start

```powershell
cd D:\VSCode_dev\arma-reforger\ts-ops-planner\tools\ai-testbed
```

```powershell
python testbed.py list
```

```powershell
python testbed.py run push
```

One run takes 5 to 13 minutes, `detour` up to 25. It starts the local website, a proxy and the game server by itself, prints the result of every check, and stops everything again. You can keep working, only **don't change the mods while a batch runs**: every server reads them when it starts.

Several runs go at the same time, up to four:

```powershell
python testbed.py run all
```

```powershell
python testbed.py run dead push --times 3
```

`all` is every scenario plus `orders:stream`. `--times 3` plays each one three times, `--jobs 2` lowers the number of servers at once. A server needs about half a processor core and 4 to 5 GB of memory; with too little memory free the tool starts fewer by itself.

A run ends as
- **PASS** or **FAIL**,
- **UNCLEAR**: the fight went so that the rule was never put to the test, for example nobody was firing when the enemy died. Says nothing about the AI, play it again.
- **BROKEN**: the run could not be finished, see "When something goes wrong".

The exit code is 0 when nothing failed or broke and every scenario passed at least once.

## Scenarios

| Name | What it checks | Run it after changing |
|---|---|---|
| `orders` | Orders over 250 to 420 m are accepted and end at the right place | movement, waypoints |
| `push` | Covering fire lasts until the bounding half is on the position, even when the enemy is out of sight | fire and maneuver, suppression |
| `dead` | Suppressive fire ends about 30 s after everybody there is dead | suppression |
| `gone` | Suppressive fire ends about 90 s after the last sign of a living enemy (watches the US squad, which loses its enemy in the middle of a push) | suppression |
| `holdfire` | A squad told to hold fire stops shooting once it has confirmed | ROE, suppression |
| `withdraw` | A withdrawing squad sprints, a moving one doesn't | movement |
| `defend` | A squad told to defend takes posts and cover instead of standing around, and mans a machine gun next to it | defend, voices, guns |
| `straggler` | One man of each squad is stuck far behind, the others defend all the same: all round with a machine gun, and along a line | defend, a game update |
| `runin` | At the end of a move every man runs to his first place: area, line and plain move. Later they walk, and also after a relaxed move and when they are ordered to defend where they are | defend, hold, a game update |
| `guard`, `guardmortal` | TS AI alone, Opfor PL is closed: a squad on the game's own defend waypoint (30 m, all round), an enemy appears 10 to 30 m from it or in its middle. Whoever sees him has to fight, and nobody may go on watching his sector. In `guard` nobody can be hurt, so the fight lasts. Results of 2026-12-31: with the enemy outside the radius it fails in 11 of 19 fights, with the game's own values (`--set`) in 7 of 11. North of the place (330 to 45 degrees) neither side sees the other for a long time. Not in `all` | perception, defend, contact |
| `watch` | A defence that watches one side: a squad spread along a treeline and one in an area. Then the line is attacked from the front | defend, waypoints |
| `route` | A move over several points reports each of them. A patrol goes round at a walk and holds at the end of its round after `/opforpl off` | movement, waypoints, reports |
| `stuck` | Patrols keep going through a narrow gap in Provins | movement, waypoints |
| `detour` | The way round a lake leads away from the target for minutes, and nobody is taken for stuck | movement, waypoints |
| `roads` | Two squads walk the same route side by side, one with TS AI's `roadCost`, one with the game's own ground costs: the first takes the shorter way and less road. Also far targets, a squad that comes later, and the setting changed in the running mission | `roadCost`, movement, a game update |
| `roadsfar` | The same two squads on a march of 2.6 km round a lake, further than the engine plans at once: both arrive. About 24 minutes, not in `all` | `roadCost`, a game update |
| `town` | Eight squads walk through Provins, half with `roadCost`, half with the game's costs: no more men may be left behind than with the game's. UNCLEAR lists who got stuck where, that happens with both. Not in `all` | `roadCost`, a game update |
| `nowhere` | From an island there is no way to the target: they report that they can't get there | movement, waypoints |
| `removed` | Men of a squad on "return fire" are deleted, as by a Game Master: no script error, everybody else goes on | ROE, reports |
| `patrol` | A patrol that meets the enemy stops to fight and goes on afterwards | movement, combat |
| `posts` | Crews of fortifications, placed in the builder or by the Fortification plugin, are recognised and take no orders. Garrisons say where their men are | finding and sorting groups |
| `crews` | The closest group at a nest or gun is its crew: a team without a waypoint, a lone gunner on a tripod and one who sits down only after 90 s. A second team, a squad next to them and a patrol that starts there are free, a bystander 8 m from the gun is garrison. Nobody who is there from the start checks in. Garrisons stay small and have names of their own | finding and sorting groups, garrisons |
| `leave` | A crew the PL unlocks ("Leave fortification") says nothing and stays, walks away when ordered, mans the gun again when told to defend there, and is still free after a new `/opforpl`. A garrison can't be unlocked | crews, orders, guns |
| `thirdside` | Squads of a side that fights the PL's (FIA) never come under him, placed before the zones are populated or later, and his own squads report them as contacts. Once both sides are friends he gets them, and as latecomers they check in | finding and sorting groups, factions |
| `defences` | The list of fortifications and guns for the PL's map: everything of the enemy there once, with the right place and bearing, nothing of the players' side, and the same list after guns were lost and after a second `/opforpl` | finding fortifications, new props |
| `vehicles` | Crews and contacts have the name of their vehicle in the reports. A crew that gets out for good says so without being asked, and takes orders for a squad on foot from then on | reports, vehicles |
| `near` | With the mission's setting off (`TS_OpforPlSettingsComponent`, toolkit) an area only spawns when players come near it and then stays. Its groups check in, like reinforcements | zones, first reports |
| `lobby` | The same while all players wait in the pre-game lobby: the PL gets the areas near the place where they will deploy, in silence, and no others | zones, the toolkit's lobby |
| `nearmission` | The same with the checkbox switched off in the mission itself, and the area's fortifications on the PL's map only then. Runs alone (the mission is built for it), not in `all` | the toolkit's component, prepared positions |
| `underfire`, `underfiremortal` | A US squad opens fire from 65 m on a squad that is on its way: to a defence, on a plain move, on a relaxed one. They have to shoot back, and go on once it is over. Past an enemy who doesn't shoot they just walk on. Fails with `--set opfor.moveFightQuietSec=0`. Not in `all` | movement, `WatchFire` |
| `messages` | Messages between the PL and the admins arrive letter by letter in both directions, only admins get them, a later admin gets the history. Every player learns once that a PL is there. With made-up players, so the dialog and the hints are not seen | messages, the poll's JSON, who is told what |
| `lone` | The last man of a squad takes orders like any squad. Told to flee and regroup he runs to the closest one and joins it, another order calls him back; that squad keeps its order and counts its losses right. One who dies on the way is never heard of, one with nobody to join says that he can't | `TS_OpforRegroup.c`, reports, losses |
| `lonehunt` | The same man follows a squad that is on the move, and picks another one when his is wiped out | `TS_OpforRegroup.c`, movement |
| `lonecut` | When he finds no way to two squads he says so, once, and stays under command | `TS_OpforRegroup.c`, movement |
| `loneoff` | After `/opforpl off` no last man runs any more, and one who has joined a squad goes away with its zone | `/opforpl off`, zones |
| `losses` | Reports name the role of everybody who is down, and only then: dead, knocked out and up again, moved to another group, wiped out before anybody could say so | reports, losses |
| `samecontact` | Three squads see the same enemy: one calls it out, the others confirm or correct it, and a second enemy squad 200 m away is a contact of its own. Fails with `--set opfor.contactMergeRadius=0` | contacts, `TS_OpforContactNet.c`, morale |
| `contactrules` | Every rule by which squads share a contact, with made-up squads and fixed numbers (`AiTestbedContacts.c`). No fight, 3 minutes | `TS_OpforContactNet.c` |
| `flank`, `flankround` | The treeline of `watch` attacked from its open end, and the same attack on the game's own all-round defence, to compare with. Not in `all` | defend |
| `guns` | The same as `defend`, but only the game itself may man the gun. PASS means Opfor PL's own code for it (`ManGuns`) is not needed. Not in `all` | a game update |

## Options

- `--stream`, or `:stream` behind one name (`orders:stream`): the AI's walking map (navmesh) is loaded piece by piece, as in Workbench and on most servers. Without it everything is loaded at once, as on the TS server (`-disableNavmeshStreaming`). The refused orders of the first playtest only showed up with streaming, so **run `orders` both ways**. With it the toolkit's patrols are missing (they do not spawn where the navmesh isn't loaded yet), so only one squad is near Provins and the other scenarios are of little use.
- `--set key=value`: changes a TS AI setting for this run, for example `--set suppressMaxAge=30` or `--set fixFlank=false`. Repeat it for several.
- `--set opfor.key=value`: the same for a setting of Opfor PL (`TS_Opfor/settings.json`), for example `--set opfor.contactMergeRadius=0`.

The normal settings are in `ai-settings.json`, a copy of the TS server's file (2026-12-27). Refresh it when the server's settings change:

```powershell
ssh slotbot-msk "cat /home/reforger/.config/ServerProfile/profile/TS_AI/settings.json" | Out-File -Encoding utf8 ai-settings.json
```

## Reading the result

**Look at the frame rate line first.** The AI thinks and moves once per frame, so a slow server makes it late. Every report gives the average and the worst 10 seconds, and warns below 50 of 60. Then don't trust the times: use fewer `--jobs`, or close other heavy programs.

Each run gets a folder in `work/runs/` (not in git) with `report.txt`, the full `console.log` and `run.json`. The report counts seconds from the moment that matters, for example when the enemy dropped out of sight:

```
   +57      #1 3 fire at a place | cover 3 (3 firing), 3 bounding, first at 43 m | enemy 7 alive 0 dead, last sign 57 s ago
   +66      #1 0 fire at a place | cover 3 (0 firing), 3 bounding, first at 14 m | enemy 7 alive 0 dead, last sign 66 s ago CEASED HELD
```

- **fire at a place**: suppressive fire at an area, not at a man they see. Aimed fire is not listed.
- **cover / bounding**: the two halves of TS AI's fire and maneuver. "first at 43 m" is the bounding man closest to the enemy.
- **CEASED**: covering fire stopped because their own men are there. **HELD**: a stop rule applies (everybody dead, no sign for too long, friends there, hold fire). The reason is in `console.log`, search for `suppression stopped`; a check gets it with `tb.stop_reason(gid, t)`.

`python testbed.py report` prints the last run again, and applies the checks anew. That is handy while you write a check: no need to play the fight again.

`push`, `dead`, `gone` and `holdfire` can be UNCLEAR: quiet squads only prove something if the rule was what stopped them.

**Fights are never the same twice.** Before you believe one surprising result, run the scenario with `--times 4`.

## Driving it by hand

```powershell
python testbed.py free --minutes 20
```

prints the address of the PL page and the squads with their numbers. Open the page in a browser and command them. From a second terminal you can add to the situation:

```powershell
python testbed.py cmd us 5230 6360 5400 6200
```

| Command | Effect |
|---|---|
| `fia x z [tox toz]` | An FIA rifle squad appears at x z and stays there, or searches around tox toz: a third side, enemy of everybody |
| `btr x z crowd behind` | A crewed BTR-70 with a short move (behind 1 = to a place behind it), and around it nobody (0), a squad that stays (1) or one that walks away (2). `btr` logs what they do |
| `fiafriends` | FIA and the Soviets are friends from now on |
| `sides` | Logs the faction of each of the PL's groups and the places of all FIA men |
| `us x z tox toz` | A US rifle squad (9 men) appears at x z and searches around tox toz |
| `killus` | All US soldiers die at once |
| `hideus` | All US soldiers vanish alive, 5 km away |
| `car x z` | A US Humvee with a driver |
| `shell x z` | One mortar shell |
| `kill gid leader`, `kill gid gunner`, `kill gid all` | Kills those men of a squad |
| `thin gid n`, `thin gid n leader` | Kills men until n are left, the leader last, or first |
| `knock gid`, `revive gid` | Knocks a man out (not the leader), and puts everybody who is unconscious back on his feet |
| `split gid` | A man (not the leader) gets a group of his own, alive, as the toolkit does with the passengers of a QRF |
| `pin gid` | Nobody of the squad can take a step any more |
| `pinone gid` | One man of the squad, not the leader, can't take a step any more |
| `count` | Writes the number of living AI soldiers on foot, on the whole map, to the log |
| `remove gid n` | Deletes n men of a squad alive, as a Game Master does, the leader last |
| `take gid x z` | Puts a squad down at another place, alive |
| `bail gid`, `board gid` | A crew gets out for good, as when its vehicle is stuck, and gets in again |
| `tripod gid` | A machine gun next to the squad, which knows it is theirs |
| `put what x z yaw` | A `nsv`, `m2`, `mortar` or `sandbag` as a mission maker would place it. Counts for the PL's map only while the list is being made (first minute or two), so put it into `early` of the scenario |
| `wreck x z` | Guns within 5 m of the place are gone |
| `survey x z r` | Writes every fortification and gun around a place to the log (`SF`, `SG`, loose parts `SP`), whoever it belongs to |
| `costvars`, `costs gid file`, `path gid` | For squads that follow roads (board #62): prints the field names of the engine's ground cost config, sets a config from the profile on a squad, prints the way it has planned |
| `setting key value` | Changes a TS AI setting in the running mission, as a Game Master does |
| `noguns` | Opfor PL stops seating gunners, to see what the game does by itself |
| `player x z`, `noplayer` | A player stands there as far as Opfor PL and the game's spawning of areas are concerned, or no longer |
| `near 1` | From the next `open` on areas only spawn when players come near, as with the mission's setting off |
| `exclude gid` | What a Game Master's "exclude" does |
| `wake gid` | Wakes a garrison, which sleeps without players |
| `order gid kind x z` | An order straight to the mod, past the website |
| `contactrules` | Tries the rules of shared contacts, one `RULE` line each |
| `join n` | A made-up player number n, an admin when n is even. What his machine would get is in the log as `[TB] TOLD n ...` |
| `msg n text` | That player writes to the PL. `^n` and `^t` become a line break and a tab |
| `close`, `open` | `/opforpl off` and `/opforpl` |

`gid` is the squad's number from the list. Coordinates are metres on Everon; the fights take place around Provins (5486 6087).

## Adding a scenario

Copy a class in `scenarios.py`, change `name`, `about`, `minutes` and `zero`, and add it to `SCENARIOS` at the end.

- `play(tb)` is the story: `tb.nearest(count=2)` picks squads, `tb.order(gid, "defend", x=.., z=.., r=40)` commands them, `tb.cmd("us", ...)` runs a command from the table above, `tb.wait(30)` waits, `tb.wait_for("text", test)` waits until something is true, `tb.mark("name")` remembers a moment.
- `early`, if it has one, is a list of commands carried out as soon as Opfor PL is open, before anybody reports in.
- `check(tb)` returns the expectations: `(what, True or False, measured value)`, or None instead of True or False when the run says nothing about it (UNCLEAR). Several runs share the scenario object, so keep what `check` needs in `tb.data`, never in `self`. `tb.men(gid, since, until)` are the samples of soldiers, `tb.log.groups` those of groups, `tb.log.reports` what the leaders said, `tb.log.down` whom `thin` and `knock` took out.

What a sample holds (one line per soldier every 3 s): `id` (his own number, kept when he changes his squad), place, speed, sprint, stamina, `look` (bearing his head points to), `cover` (1 = in cover), `act` (what he is doing, by class name), `role` (1 bounds, 2 covers), and when he is in a fight for a place: `area`, `rate` of fire, `age` (seconds since the last sign of the enemy), `alive`, `dead`, `toenemy` (metres), `ceased`, `held`, `friends` (men of other squads next to the enemy). New values go into `SampleMan` in `addon/Scripts/Game/AiTestbed.c` and show up by themselves.

**Make sure a new check can fail:** run it once against the old code, or with a setting that breaks it. Look at why it failed: old code that lacks a field the test mod reads only gives a compile error, which proves nothing. Then use a copy of the current code with the fix switched off.

## How it works

1. `testbed.py` starts `next dev` on port 3003 (if it isn't running) and `web/scripts/wb-dev-proxy.mjs` on 3004.
2. `build-mission.mjs` builds a small mission with the generator of TS Mission Builder: Everon, five Soviet zones, no players.
3. One `ArmaReforgerServerDiag.exe` per run, each with its own folder (`work/servers/1` to `4`) and its own port (2901 and up, only reachable from this PC). The port is set with `-addr 127.0.0.1:2901`, an option that is missing in Bohemia's wiki: together with `-server` the engine ignores `-bindPort`, always takes 2001, and a second server closes itself. The mods and the website are shared. The server loads the world with the mods from the Workbench addons folder and the test mod in `addon/`. The test mod opens Opfor PL by itself, reads commands from a file and writes the samples to the log.
4. The script takes the PL's seat on the local website and sends orders to the same address as the page. The whole path is tested: website, proxy, mod, AI, reports.

Everything it creates is in `work/`. The files with the website's password for the game exist only during a run.

**What it can't show:** anything with real players, network lag, the load of a full event, or how it feels. Workbench is not involved either, so Game Master menus and the in-game chat command need a test by hand.

## When something goes wrong

| Message | Meaning |
|---|---|
| `the mods did not load` with script errors | Your change doesn't compile. File and line are in the message. |
| `can't be added` | A mod is missing. All mods are expected as folders in the Workbench addons folder, TS Better Markers in the game's own addons folder. |
| `the testbed is already running in another window` | Only one batch at a time, they share the mods and the website. If a batch was killed instead of stopped with Ctrl+C, close the leftover server windows; the next batch cleans up the rest (password files, link to TS Better Markers). |
| `the server closed by itself` | Usually its port is taken by a leftover server window. Close it. |
| `the local website did not start` | See `work/website.log`. |
| `has a DATABASE_URL` | The local website would write into a real database. Remove it from `web/.env.local`. |
| `waited ... s for: 3 squads on foot` | The mission's zones did not fill. Look for `[TS_Opfor]` in the log the message names. |

It needs: Arma Reforger Server from Steam, Node, Python 3.12 or newer, the `ts-mission-builder` repo next to this one, and `PLANNER_USER` / `PLANNER_PASS` in `web/.env.local`. Other folders can be set with `REFORGER_SERVER`, `REFORGER_WB_ADDONS`, `REFORGER_ADDONS` and `TS_MISSION_BUILDER`, other ports with `TESTBED_SITE_PORT`, `TESTBED_PROXY_PORT` (the next one is used, too) and `TESTBED_GAME_PORT`: a second copy of this repo with its own ports can run its testbed at the same time.

**Never publish the test mod and never put it on a real server:** it switches Opfor PL on by itself and obeys a text file.
