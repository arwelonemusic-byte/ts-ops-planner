# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Read first

**`ARCHITECTURE.md`** is the authoritative architecture reference. Read it before making non-trivial changes. It covers: the two independent marker channels (initial markers from Workbench vs. plan markers from the web tool), the tech stack, marker vocabulary, data model, MVP scope, and what is explicitly deferred.

`Project Kick-off.md` is a historical handoff doc — do not rely on it for current decisions; `ARCHITECTURE.md` supersedes it.

## Project shape

The web app (`./web/`) is the shared frontend + HTTP backend for **two complementary Enfusion mods**, both authored in Workbench so they live outside this repo:

1. **`./web/`** — Next.js 16 + React 19 + TypeScript + Tailwind 4 + PostgreSQL (self-hosted). Planning UI **and** replay viewer **and** HTTP backend (`/api/plans/*` and `/api/replays/*`). Production runs at **https://planner.tacticalshift.ru** on the Selectel box (`91.206.15.125`, also the game server) — systemd unit `ts-ops-planner` on `127.0.0.1:3003` behind Caddy, DB `ops_planner` in the box-local PostgreSQL 14. Migrated off Vercel + Neon 2026-07-18 (RU TSPU throttling).
2. **`C:\Users\djdav\Documents\My Games\ArmaReforgerWorkbench\addons\TS Ops Planner\`** — the Enfusion mod that consumes **plans** from the backend. Mod ID `TSOpsPlanner`, GUID `691C96B596D0E373`. Scripts at `Scripts/Game/TS_OpsPlanner/`. Depends on `TS Better Markers` (GUID `686B4A229ED16D71`) for the extended custom-icon set.
3. **`C:\Users\djdav\Documents\My Games\ArmaReforgerWorkbench\addons\TS Replay\`** — the Enfusion mod that **records** gameplay (positions, shots, vehicles, life-states) and POSTs replay events to the backend. Scripts at `Scripts/Game/TS_Replay/`. Recording starts automatically when the server boots — there's no admin command equivalent to `/syncplan`. The web app's "Replay" mode loads + plays back any code stored in the `replays` table.

The `ts-ops-planner.code-workspace` opens the web app and both mod folders.

### Offline tooling — `./tools/map-gen/`

Python scripts used to prepare maps for the web tool. Run from repo root:

- **`grid_stitch.py`** — stitches in-game map screenshots into one big mosaic using the 1km gridlines as ground truth. **Preferred stitcher.** Expects tiles named `RR-CC.png`.
- **`stitch_maps.py`** — older ORB feature-matching stitcher with bundle adjustment. Kept for ad-hoc stitching of non-grid-named input; abandoned for production pipeline because gridline alignment is more precise.
- **`extract_heightmap.py`** — reads a Reforger world's `.terr` + `.ttile` files and emits a raw uint16 `.bin` + JSON sidecar for the web elevation readout.

Dependencies: `opencv-python`, `numpy`, `Pillow`. All via standard `py -m pip install`.

## Common commands

All `npm` commands run from `./web/`.

```bash
npm run dev        # local dev server at http://localhost:3000
npm run build      # production build + type check — use this to validate code changes before deploy
npm run lint       # eslint (Next.js config)
```

Deploy: push to `master` on `github.com/arwelonemusic-byte/ts-ops-planner` (public repo — `Assets/` and `web/public/dev-fixtures/` stay untracked), then on the box run `/opt/ts-web/deploy-ops-planner.sh` (git pull → npm ci → build → restart). Env lives in `/etc/ts-ops-planner.env` (mode 600), never in the repo. The old Vercel flow (`npx vercel deploy --prod --archive=tgz`) is retired.

Backend tests are curl round-trips — there is no test suite yet. The commander-facing surface (pages, plan POST, all reads) is **fully public** since 2026-07-19; only the replay-recorder POSTs remain behind Basic Auth (`PLANNER_USER`/`PLANNER_PASS` from the env file, used by `ts_replay.json` on the game server). Plan POST is **server-mint only** — a `code` field in the body is ignored (client-supplied upsert was removed because an unauthenticated upsert makes every leaked plan code a write capability).

```bash
# POST mints a fresh code server-side (no auth needed; `code` in the body is ignored):
curl -sS -X POST https://planner.tacticalshift.ru/api/plans \
  -H "Content-Type: application/json" \
  -d '{"schemaVersion":1,"markers":[{"kind":"custom","worldX":2000,"worldY":2000,"text":"Test"}]}'
# GET needs no auth:
curl -sS https://planner.tacticalshift.ru/api/plans/<code>
```

The mod has no test suite either. Acceptance is "load a scenario with `TS_OpsPlannerSyncComponent` attached to the GameMode in Workbench Play mode, observe marker at expected world coords on the in-game map." Console log prefix is `[TS_OpsPlanner]` — grep for it when diagnosing. The Replay mod uses `[TS_Replay]`.

Replay endpoints (GET-only is public; POST is recorder-only and goes through Basic Auth):

```bash
# Inspect events directly (paginated, default chunk size 20000):
curl -sS "https://planner.tacticalshift.ru/api/replays/<CODE>?offset=0&limit=20000" | jq .events
# List N most recent replays for the dropdown:
curl -sS "https://planner.tacticalshift.ru/api/replays?recent=10"
```

---

# Map pipeline — adding a new terrain

We will do this for every world we support. This is the definitive runbook.

Each map needs three artifacts in `web/public/`:

1. `<name>_final.jpg` — the stitched 2D map image
2. `heightmaps/<name>.bin` + `heightmaps/<name>.json` — elevation data
3. An entry in `web/src/lib/maps.ts` registering the map

Typical effort per map: 1-2 hours of capture + ~5 minutes of scripting.

## Step 0 — Locate the world's terrain source files

The heightmap extractor needs the **unpacked** Workbench data for the world, specifically the `<world>.terr` file and its sibling `.Data/*.ttile` files.

- **Arland**: ships with base Reforger. Unpacked location includes `worlds/Arland/Terrain/Terrain.terr` + `worlds/Arland/Terrain/.Data/Terrain_N.ttile` (N = 0..255).
- **Everon** (internal name **Eden**): distributed as a separate workshop addon, not in the base install. Unpacked location is `worlds/Eden/Eden/Eden.terr` + `worlds/Eden/Eden/.Data/Eden_N.ttile` (N = 0..2499). Note the **different subfolder layout** from Arland — `<world>/<world>/` instead of `<world>/Terrain/`. The extractor handles this automatically via recursive `*.terr` search.
- **Kolguyev** (internal name **Cain**): separate workshop addon. Unpacked layout is `worlds/Cain/Terrain/Terrain.terr` (same nesting as Arland, not Eden). 50×50 tiles of 128 cells each at 2 m cellSize = 6401×6401 vertices.
- **Third-party worlds**: inside whatever folder the mod author used. Extractor auto-locates.

If you don't have it locally, Arma Reforger Workbench will pull it when you subscribe to the corresponding workshop mod. Find the unpacked path after that.

## Step 1 — Capture the 2D map tiles

In-game, in any scenario on the target world, open the map widget. **Fix the zoom level** so the 1km grid (thick black lines) is clearly visible, ~1000 px per km is the sweet spot. Do not change zoom for the rest of the session.

Capture each 1km grid cell with the thick-gridline cell **roughly centered** in the viewport:

- Start at the SW corner (world (0,0)) and capture the bottom-left cell
- Pan east by exactly one 1km cell, capture
- Continue the row east to the SE corner
- Move one cell north, repeat left-to-right
- Continue row-by-row until you've captured the entire grid bottom→top

Things that matter:

- **Clean frame**: no HUD, markers, compass, menu, or any UI overlay. The map widget needs to be the only thing visible.
- **Consistent zoom**: the gridline-based stitcher detects tile-local scale, but dramatic zoom changes between tiles will desync. Don't touch the zoom.
- **Rough centering is fine**: the stitcher detects the thick lines and crops to the exact 1km cell. Being 50-100px off-center adds pixel-level content jitter at seams but doesn't break alignment.
- **Per-tile screen crop can vary**: screenshot tool can capture different areas per tile; the stitcher normalizes via thick-line spacing.

Counts: Arland is 4×4 (16 tiles), Everon is 13×13 (169 tiles), Kolguyev is 13×13 (169 tiles). Plan one cell per world-kilometer.

## Step 2 — Rename tiles to `RR-CC.png`

The stitcher uses the filename as the positional prior. Pattern: `<row>-<col>.png`, zero-padded, row `01` = south, col `01` = west.

One-liner (edit `COLS`):

```python
# Run in the tile directory. COLS = number of columns in your grid.
import os
COLS = 13  # e.g. 13 for Everon, 4 for Arland
files = sorted(f for f in os.listdir('.') if f.lower().endswith('.png'))
for idx, old in enumerate(files):
    row = idx // COLS + 1
    col = idx % COLS + 1
    os.rename(old, f'{row:02d}-{col:02d}.png')
```

This assumes files sort alphabetically in capture order (they will if you used a timestamp-based screenshot tool and captured in the SW→NE order above).

## Step 3 — Stitch

```bash
py tools/map-gen/grid_stitch.py Assets/<Name>-map-tiles \
   -o Assets/<Name>-map-tiles/_stitched.png \
   --target 1000
```

Auto-detects the `RR-CC.png` convention, projects each tile's dark pixels to find thick (1km) vs thin (100m) gridlines, crops each tile to its central 1km cell, resizes to `--target` pixels per km, and butt-joins into a canvas of exactly `(target × cols) × (target × rows)` pixels with zero black borders.

- **`--target 1000` is mandatory.** This yields 1 px/m, which is the invariant the tile pyramid assumes (see gotchas below). Shipping at any other scale breaks heightmap lookup, markers, ruler, and pushed plans for that map.
- `--target 500` (2 m/px) was the historical default before the tile-pyramid transition. It worked for single-image `ImageOverlay` rendering but silently drifts with `TileLayer`. Don't use it for any map you plan to tile.
- Runtime: ~30s for Everon's 169 tiles on a modern laptop.

Expected output log: "Detected px/km" values should cluster tightly (e.g. 986.5-988.5 for a good capture). If the spread is wide or tiles are skipped, some captures are off — recapture those specifically.

## Step 4 — Compress to JPG for the web

```python
from PIL import Image
im = Image.open('Assets/<Name>-map-tiles/_stitched.png').convert('RGB')
im.save('web/public/<name>_final.jpg', 'JPEG', quality=85, optimize=True)
```

JPEG at quality 85 is the right knob — near-invisible quality loss, Everon drops from 30 MB PNG to ~5 MB JPG.

## Step 5 — Extract the heightmap

```bash
py tools/map-gen/extract_heightmap.py "<absolute path to world folder>" \
   -o Assets/Heightmaps/<name> \
   --downsample-m 10
```

The script auto-finds the `.terr` file anywhere under the world folder, reads `HEAD` chunk metadata (grid dims, cell size, height scale, min elevation), then parses every `.ttile`'s `HGHT` chunk and assembles a single 2D uint16 grid. 10m downsample gives Arland ~336 KB, Everon ~3.3 MB.

Outputs:
- `<name>.bin` — raw little-endian uint16 heights, row-major, row 0 = south. **This is the authoritative file the web tool samples.**
- `<name>.png` — 16-bit grayscale debug PNG. Don't ship this to the web; browser canvas reads are 8-bit and lose precision.
- `<name>.json` — metadata sidecar (dimensions, `heightScale`, `minElevationM`, world extent).

Elevation formula applied by the web sampler:
```
elev_m = minElevationM + rawU16 * heightScale
```
where both fields come from the JSON sidecar.

Copy both to web:

```bash
cp Assets/Heightmaps/<name>.bin web/public/heightmaps/
cp Assets/Heightmaps/<name>.json web/public/heightmaps/
```

## Step 6 — Register the map in `web/src/lib/maps.ts`

```ts
{
  key: "<name>",                          // lowercase slug
  label: "<Display Label>",
  imagePath: "/<name>_final.jpg",
  worldBL: [0, 0],
  worldUR: [<widthM>, <heightM>],
  heightmapBin: "/heightmaps/<name>.bin",
  heightmapMeta: "/heightmaps/<name>.json",
},
```

### World-bounds calibration

The stitched image covers exactly `cols × 1km` wide and `rows × 1km` tall. Pick `worldUR` to match the in-game terrain extent:

- If terrain is exactly grid-aligned and your capture set spans it cleanly, `worldUR = [cols * 1000, rows * 1000]` is correct.
- If the terrain's actual extent is off a round number (Arland is 4096m, Everon is 12800m), you can pad to a round grid boundary. Arland is configured at `4100` (4km terrain + 100m padding to land on a clean grid line). Everon is configured at `13000` (13×1km).
- Heightmap meta has `worldWidthM`/`worldHeightM` matching the engine-true extent (`(gridW - 1) * cellSize`) — the sampler uses that independently, so the stitched image's bounds can round without affecting the elevation readout.

Validation: place a marker on an in-game landmark via the web tool, push the plan to Reforger, observe the marker in-game. If there's a **uniform** offset across the map, tweak `worldUR` numbers. If the offset **scales with distance from origin**, the image width/height setting is off — re-check Step 5's `worldBL`/`worldUR` vs what you actually placed.

### UI — map selector

The menu-dots dropdown in the tool switcher has a "Map" section that auto-populates from `MAPS`. No additional wiring needed for a new map to appear in the selector.

### Satellite basemap (2026-09-16, ported from ts-mission-builder)

Optional second pyramid per map — `MapConfig.sat = {tilePattern, tileMaxZoom, nativeZoom}` — toggled by the "SAT" HUD button (`MapViewControls`, rendered only when the map has `sat`; preference in localStorage `ts-ops-planner-sat-v1`, not part of the plan). 2D = a second `<TileLayer zIndex={2}>` in MapClient.tsx above the topo layer; 3D = `compositeTerrainTexture(cfg, sat)` (cache keyed per mode) plus an in-place material-map swap effect in MapClient3D.tsx (setup reads `satLayerRef` for the initial texture). **Scale contract**: the topo pyramids are 1 px = 1 m at their deepest level (Leaflet zoom 0), so a sharper satellite pyramid must be an exact power of two px/m — `nativeZoom` = log2(px/m); the layer's `zoomOffset` = tileMaxZoom − nativeZoom, `maxNativeZoom` = nativeZoom. Imagery = EnfusionMapMaker nadir World Editor captures stitched by `tools/map-gen/nadir_mosaic.py` (ortho mode against the Builder heightmap; measure the per-session yaw with `nadir_orient.py` first) → `tile_pyramid.py`; the pyramids are byte-identical copies of the Builder's `web/public/tiles/<key>-sat` (Kolguyev `tileMaxZoom 8`, 317 MB; Novka `tileMaxZoom 6`, 45 MB — both 4 px/m, `nativeZoom 2`). Capture recipe, measurements and the step 100 / 1200 m decision live in the Builder's CLAUDE.md "Satellite basemap" section and the `EnfusionMapMaker/CAPTURE.md` write-up; add a map here by copying its `-sat` folder and the `sat` line from the Builder's terrains.ts.

## Pipeline gotchas worth remembering

- **Tile pyramid assumes 1 source px = 1 world meter.** `tile_pyramid.py` places tiles at their native pixel scale in Leaflet's CRS.Simple, so the stitched image's pixel dimensions directly determine the map's extent in Leaflet world units. If `<name>_final.jpg` is (say) 3411×3411 px but `worldUR = 4100`, the cursor's latlng drifts by ~20% relative to true world meters — heightmap reads wrong rows, markers land off, ruler reports wrong distances, and pushed plans place markers at wrong in-game coords. Every `<name>_final.jpg` must be exactly `worldUR[0] × worldUR[1]` pixels. Verify with `py -c "from PIL import Image; Image.MAX_IMAGE_PIXELS=None; print(Image.open('web/public/<name>_final.jpg').size)"` before tiling, and regenerate the pyramid if you ever resize the jpg. Arland's 3411×3411 stitch was the bug that surfaced this invariant.
- **The in-game map widget cannot be captured via `System.MakeScreenshot*` APIs** — all three screenshot variants skip the map widget layer. That's why this pipeline captures manually instead of automating via a Workbench plugin. Don't re-try this path.
- **Heightmap row 0 = south (worldY=0), not north.** The sampler in `web/src/lib/heightmap.ts` has this baked in. If you read another world whose convention differs, verify by hovering over a known-flat landmark (airfield runway = great) and seeing if elevation matches.
- **Reforger worlds have inconsistent folder layouts.** Arland nests terrain under `Terrain/`, Eden under `Eden/<world>/`. Extractor uses `rglob("*.terr")` to sidestep this.
- **Feature-matching stitchers don't work for worlds with large water regions.** Water tiles have no distinct features; multiple water tiles look identical. Bundle-adjust variants fail to place them. Always use `grid_stitch.py` with `RR-CC.png` naming for production captures.
- **JPEG artifacts can interfere with stitching.** Captures should be saved as PNG during the stitch pipeline; convert to JPEG only at the final Step 4 for web delivery.
- **Eden ≠ Everon, Cain ≠ Kolguyev.** Internal BI codenames leak into terrain files, prefab references, and scenarios (`Cain.terr`, `Eden.terr`, etc.). Don't rename on import; register them under the display name in `maps.ts` (`everon`, `kolguyev`).

---

## Gotchas outside the map pipeline

- **Next.js 16 is new enough that its APIs may differ from your training data.** If a Next.js pattern feels out of date, check `web/node_modules/next/dist/docs/` rather than guessing. (Captured in `web/AGENTS.md`.)
- **CRS.Simple Y-axis semantics.** Leaflet's `CRS.Simple` places `latLng(maxY, 0)` at the upper-left of the display; `lng = worldX`, `lat = worldY`. When an `ImageOverlay` is placed at bounds `[[0,0],[maxY,maxX]]`, the image's top row renders at world `maxY` and the bottom row at `worldY=0`. That works correctly for a north-up image (image row 0 = north = max worldY). If you ever see the map upside-down, the image was rendered with its row 0 at south instead.
- **Memoize Leaflet props, always.** `worldBounds`, `panBounds`, etc. must be `useMemo`-wrapped by `mapConfig`. A fresh array reference on every render causes `FitWorld`'s `useEffect([bounds])` to fire continuously and reset zoom. This is the `scroll-to-zoom doesn't stick` symptom.
- **`MapContainer key={mapConfig.key}`** is required. Leaflet doesn't hot-swap CRS or bounds cleanly. Keying on `mapConfig.key` forces a remount when switching maps.
- **Heightmap precision via PNG is lossy.** Browser `<canvas>` is 8-bit per channel; reading a 16-bit grayscale PNG drops the low byte, giving ~8m vertical resolution. Ship heights as a raw `.bin` (little-endian uint16), fetched via `ArrayBuffer` + `Uint16Array`.
- **Line drawing's double-click-to-finish collides with Leaflet's zoom.** `doubleClickZoom={false}` is set on `MapContainer`. Use `+`/`-` or scroll to zoom.
- **porsager `postgres` double-encodes string params cast to `::jsonb`.** `sql`...${jsonString}::jsonb`` stores a jsonb *string* (double-encoded), not the parsed object — Neon's driver parsed the same pattern as raw JSON. Always pass the raw JS value through `sql.json(value)`. Symptom was NaN:NaN replay duration: every recorder flush landed as one opaque chunk-string in `events`, and fresh plans stored as strings the mod couldn't parse. Invisible to `next build` and to a POST smoke test unless you check the GET's JSON *type*. Repair pattern for hit rows: `(col #>> '{}')::jsonb` (+ flatten chunk-strings via nested `jsonb_array_elements` for `events`).
- **Coordinate axes in the plan schema.** `worldX, worldY` map to Reforger's engine `(x, z)`, both horizontal. Vertical `y` (height) is not in the schema — the marker system is 2D. Mirrors vanilla `SCR_ScenarioFrameworkSlotMarker.c:108-109`.
- **`SCR_MapMarkerBase` spawn path.** Use `mgr.InsertStaticMarker(marker, false, true)` (server-authoritative, replicates). Not `InsertStaticMarkerByType` — that's client-side only.
- **`RestCallback` lifetime.** Callback must be held by a strong ref for the duration of the async request or it's GC'd mid-flight. The fetcher class in `TS_OpsPlannerSyncComponent.c` owns the callback; the GameMode component owns the fetcher.
- **Static callback signatures.** Reforger's `RestCallback.SetOnSuccess` / `SetOnError` take **static** functions, not instance methods. Data flows back through `cb.GetData()` inside the static function.
- **`MarkerIcon` CSS-mask loses thin-stroke precision at small sizes.** At 24px, a thin DESC-style marker becomes near-invisible because sub-pixel mask anti-aliasing drops opacity. Use `AtlasPreview` (direct background-image) for panel previews where `color` is always white. Map markers can use the mask since they're displayed large enough.
- **Lines are not `SCR_MapMarkerBase`.** They render as `LineDrawCommand`s on a `CanvasWidget` owned by `TS_OpsPlannerDrawingSystem` (client-only `GameSystem` at `ESystemPoint.PostFrame`). The canvas widget is created fresh inside the map frame on every `SCR_MapEntity.GetOnMapOpen()` and destroyed on close. Each frame, if the map panned/zoomed, the system re-projects every line's world points to screen coords via `WorldToScreen`.
- **Line distribution is custom replication.** Markers replicate through `SCR_MapMarkerManagerComponent`; lines don't have an engine path, so `TS_OpsPlannerSyncComponent` owns an RPC + `RplSave`/`RplLoad` pair (single-batch struct-of-arrays payload: `colors[]`, `widths[]`, `pointCounts[]`, `flatPoints[]`). JIPs replay the cached arrays through the same `RpcDo_ReplaceLines` handler the live RPC uses — one reconstruction code path, not two.
- **GameSystem registration requires Workbench-authored conf.** `TS_OpsPlannerDrawingSystem` is registered via `Configs/Systems/ChimeraSystemsConfig.conf` extending the engine's `SystemsConfig.conf` (GUID `{45C53F06BA17238D}`). The conf MUST be created inside Workbench — externally-authored conf files don't commit to `resourceDatabase.rdb`, so the system silently never instantiates. If `World.FindSystem(TS_OpsPlannerDrawingSystem)` returns null at `OnGameModeStart`, the conf wasn't registered; recreate it via Workbench and paste the content.
- **Layouts in `CreateWidgets` need the GUID-prefix form** (`"{GUID}UI/Map/Foo.layout"`, not `"UI/Map/Foo.layout"`). Plain-path still creates the widget but logs `Wrong GUID for resource @{0000...}` every load. Grab the GUID from the `.layout.meta` file.
- **`JsonApiStruct.RegV` does NOT parse `float` scalar fields.** Integer JSON values (like `"widthM":4`) silently leave a `float` field at its default 0 — no error, just zero. Use `int` for scalar numerics and cast to float mod-side if needed. Arrays are different: `ref array<float>` appears to parse integer JSON just fine, so the bug is scalar-specific. Symptoms were: JSON payload correct, cached server-side arrays correct, but the downstream field on each line read 0.
- **Client→server RPCs on GameMode-attached components silently drop.** OnPostInit runs on the server, RplSave/RplLoad work, but a client's `Rpc(Fn, ...)` call to a handler on a GameMode component never fires. Cause: GameMode is server-owned; non-owning client proxies aren't a reliable source for `RplRcver.Server` calls. **Fix:** put the RPC entry point on a PlayerController-attached component (client-owned ⇒ routes cleanly). The server handler gets authoritative caller identity via `PlayerController.Cast(GetOwner()).GetPlayerId()` — unforgeable. Our `TS_OpsPlannerSyncClientComponent` is the relay; it calls into `TS_OpsPlannerSyncComponent.s_Instance.SyncPlan(code)` after the admin check. Precedent: Mission Toolkit's `TS_AdminMessageSenderComponent`.
- **Admin role check for `/syncplan`-style gates must include `GAME_MASTER`.** `SCR_Global.IsAdmin(playerId)` only covers `ADMINISTRATOR` + `SESSION_ADMINISTRATOR`. Game Master mode logins use `EPlayerRole.GAME_MASTER` and get silently rejected otherwise. Check all three via `PlayerManager.HasPlayerRole(pid, role)`.
- **Enfusion's `.layer` serializer omits default values.** A missing field ≠ zero — it's the class-level `[Attribute("<default>", ...)]` from the owning class. Hit this twice on military markers: missing faction = `BLUFOR` (not `UNKNOWN`), missing type modifier = `INFANTRY` (not 0). Any `.layer` parser must map "field absent" to the attribute-declared default, not an enum-zero fallback.
- **Prefab override cascade works via GUID.** Author a mod-side `.et` with the same GUID + path as a vanilla prefab (through Workbench — otherwise it won't commit to `resourceDatabase.rdb`) and every prefab that inherits from that GUID picks up the injected components. Used twice here: `Prefabs/MP/Modes/GameMode_Base.et` (GUID `0F307326459A1395`) for the GameMode component, and `Prefabs/Characters/Core/DefaultPlayerController.et` (GUID `6E2BB64764E3BE9B`) for the PlayerController component. Override the base — not the MP variant — so it cascades to every game mode (SF, Game Master's `DefaultPlayerControllerMP_Factions.et`, etc.).
- **`.layer` files have solo *and* grouped variants for every entity type.** `GenericEntity Name : "{GUID}path"` (solo) vs `$grp GenericEntity : "{GUID}path" { NamedChild1 { ... } NamedChild2 { ... } }` (grouped where multiple named blocks share one prefab ref). Both forms appear for Area / Layer / SlotMarker / PolylineShapeEntity. `PolylineShapeEntity` has a third form — standalone with no prefab ref (`PolylineShapeEntity { ... }`) — which inherits *class* attribute defaults (from `TS_MapOverlayComponent.c`), not prefab overrides. The parser in `web/src/lib/layerImport.ts` handles all variants via independent scans.
- **Open polylines are lines, not zones (2026-11-16).** `IsClosed` defaults to 0 on the `PolylineShapeEntity` class (Workbench writes `IsClosed 1` on every hand-placed zone; `TS_MapOverlay.et` sets 1), so a standalone shape without it is an OPEN stroke — the mission builder's Lines tool emits exactly that (2+ points, `m_OutlineWidthMeters`, no fill). The importer used to treat every shape as a polygon: 2-point lines were dropped ("only 2 vertices") and 3+-point ones would have drawn as closed red-filled zones. Now `ImportedPolygon` carries `closed` + `strokeWidthMeters` (both optional — absent on shapes persisted by older builds = closed / pixel width); open shapes need 2 points, render stroke-only with no closing segment in 2D and 3D, and `m_OutlineWidthMeters > 0` wins over the pixel width (`max(1.5 px, metres × px/m)`, the mod's formula). They still travel in the polygon channel (localStorage, replay overlay, embed, hub load) — only the import summary and clear-all confirm count them as lines.
- **Two mod-side components, different concerns.** `TS_OpsPlannerSyncComponent` (on GameMode) owns shared state, HTTP fetch, server→all broadcast, JIP replication, and the `s_Instance` singleton. `TS_OpsPlannerSyncClientComponent` (on PlayerController) is a thin client→server RPC relay with the authoritative admin check — calls into `s_Instance.SyncPlan()` once it's past the gate. Both overrides are required for the mod to work.
- **Replay: life-state, NOT damage-state, drives the grey marker.** Subscribing to `SCR_DamageManagerComponent.GetOnDamageStateChanged()` fires DESTROYED on transient hitzone destructions (limb hits, intermediate states during the death sequence) — would grey the marker for non-fatal hits. `SCR_CharacterControllerComponent.m_OnLifeStateChanged` is the authoritative ALIVE / INCAPACITATED / DEAD signal. Emit `UNDAMAGED` on transition→ALIVE (revive) and `DESTROYED` on any non-ALIVE; the web indexer is latest-wins per char, so `ALIVE→INCAP→ALIVE→DEAD` renders correctly without lock-on-DESTROYED special-casing.
- **Replay: position polling must keep running after death.** Earlier code stopped the loop on non-ALIVE; this silently broke incap→revive flows because the marker stayed grey forever (polling never resumed). Now the loop runs until `~SCR_ChimeraCharacter` fires `char_delete`; emit-gating on `isAlive` is internal to each tick.
- **Replay: warhead submunitions inherit `Ammo_Bullet_Base` overrides and emit a phantom shot.** `Warhead_HEAT.et` (rocket) and `Warhead_Grenade_HEDP_M433.et` (HEDP UGL) spawn `SubmunitionEffect` whose prefab traces back through `Ammo_Penetrator_Base.et` → `Ammo_Bullet_Base.et`. Without filtering, that submunition emits a second shot ~30ms after the shell hit at identical coords, visible as a solid line ghost behind the dashed explosion trail. Solution: extend the spall filter in `TS_ReplayProjectileHit.OnEffect` to also drop projectiles whose prefab name `Contains("Penetrator")`. Other vanilla naming conventions worth knowing: `"Spall"` (frag scatter, was the original filter target).
- **Replay: per-prefab attributes ARE per-prefab.** Each prefab override gets its own `TS_ReplayProjectileHit` component instance with its own attribute values, even though they share the class. Verified by inspecting two override files (`Ammo_Bullet_Base.et` and `Warhead_Grenade.et`) — distinct GUIDs for the component instances. So a checkbox attribute like `m_bIsExplosion` is settable independently per ammo prefab via the Workbench Inspector.
- **Replay: per-projectile entity dedup catches ricochets, not cross-prefab dual-emit.** `EmitShot` keeps a recent-projectiles `array<IEntity>` (TTL 2s) and skips events whose `damageSource` was already seen — fixes the M249 belt fanning where each round's `OnEffect` fires multiple times (initial impact + ricochet). Does NOT catch the shell+warhead dual-emit problem (different `IEntity`s); that's the prefab-name filter's job.
- **Replay: bool emission via `BoolToJson` helper.** Enforcement Script has no ternary, so the recorder uses an `if` to branch between `"true"`/`"false"` strings (see `EmitCharRegister.isPlayerControlled` and `EmitShot.isExplosion`). Don't try `condition ? "true" : "false"` — won't compile.
- **Replay: `Faction.GetFactionColor()` returns `Color` floats.** `c.R()` / `.G()` / `.B()` are `[0,1]` floats — multiply by 255 and bit-shift into `0xRRGGBB`. Fallback to 0 when the faction or color is missing; the web side treats 0 as "no color, use heuristic" (tier 3).
- **Tailwind v4 / Lightning CSS strips vendor-prefixed pseudos from unlayered CSS.** `::-webkit-slider-runnable-track`, `::-webkit-slider-thumb`, `::-moz-range-*`, custom `@keyframes`, and broad preflight overrides (e.g. `button:not(:disabled) { cursor: pointer }`) silently disappear because the optimizer thinks they're redundant vendor prefixes. Wrap them in `@layer base` to keep them.
- **Lightning CSS folds `var(--x, fallback)` when the fallback statically resolves the rule.** A slider track `linear-gradient(... var(--pct, 0%) ...)` collapses to a single color because `0%` makes the gradient one-tone. Drop the fallback so the optimizer can't resolve at parse time — runtime always provides the value.
- **React 19 strict mode runs `useState` updaters twice in dev.** Updaters must be pure — calling `setOther(...)` inside `setX((v) => ...)` fires the side-effect setter twice and trips "Maximum update depth exceeded". Compute next state purely; react to it in a separate `useEffect`.
- **`useEffect` dep arrays must not include raw JSX values** (e.g. `currentPanelBody`). JSX nodes are fresh references each render, so the effect re-runs every render and any state-setting inside cascades into a render storm. Use a derived boolean (`!!currentPanelBody`) when only mount state matters.
- **react-leaflet `<Tooltip>` doesn't survive per-frame `setIcon` swaps.** Replay chars/vehicles update their DivIcon every RAF tick (yaw + position); `marker.setIcon(newIcon)` destroys + recreates the DOM element and Leaflet's tooltip close logic loses track, leaving hover labels stuck. Inline the hover label into the DivIcon HTML and gate via CSS `:hover` instead (see `.ts-replay-name-hover` / `.ts-replay-veh-hover` in `globals.css`). CSS re-evaluates against whichever element is mounted now — stale state is impossible by construction.
- **`vercel env pull` defaults to development scope** (historical — app is off Vercel since 2026-07-18). Sensitive-flagged vars pull back empty in *any* scope; the old Neon `DATABASE_URL` was only retrievable from the Neon console.
- **Git Bash mangles `/PID`-style flags** into absolute paths (`/PID` → `C:/Program Files/Git/PID`). Use double-slash (`taskkill //F //PID <n>`) or prefix the command with `MSYS_NO_PATHCONV=1`.
- **Orphaned `next dev` symptom**: `GET /api/replays?recent=N` returns 200 but `GET /api/replays/[code]` returns 500 with `Jest worker encountered N child process exceptions` in the log. The orphan process is alive but its API-route worker pool is dead — kill the PID Next.js reports in its "Another next dev server is already running" message, then restart.
- **`web/public/dev-fixtures/<CODE>.json` are served by `lib/replayFixtures.ts` when `DATABASE_URL` is empty.** Drop a payload from prod `/api/replays/<code>?offset=0&limit=N` (merged across chunks) to add a new fixture; recent-list and detail endpoints both fall back to fixtures automatically.
- **`MaskIcon` (in `components/MarkerIcon.tsx`) recolors an SVG via CSS `mask-image`.** The SVG's own `fill` values are ignored — the rendered color is whatever you pass to the `color` prop. Source SVGs can ship with any fill color; only the alpha matters.

## 3D view — plan + replay (2026-08-02)

Both modes have a 3D viewport (`web/src/components/MapClient3D.tsx`, raw three.js + CSS2DRenderer — no OrbitControls/fiber). Toggle = "3D" button in the shared top-right HUD cluster (`MapViewControls.tsx`, rendered by both viewports; replaces the old Leaflet ZoomControl and the old replay-only 2D/3D pill). Desktop-only — mobile force-drops to 2D via matchMedia. Lineage note: ts-mission-builder's `MissionMap3D` was forked FROM this file, grew the editing core, and that core was ported back here — keep the two in sync when fixing drape/pick bugs.

- **Swap strategy (page.tsx)**: the 2D Leaflet map stays MOUNTED inside a `hidden` wrapper (its pan/zoom survives the round-trip); 3D mounts on demand. Per-view `mapApi2d`/`mapApi3d` refs + `view3DRef` for non-React event paths; entering 3D hands the viewport over via `MapApi.getView()` → `initialView` (consumed once per setup, bounds-checked against the world). Hidden-map guards in `MapClient`: `FitWorld` skips fitting at size 0 (and completes the deferred fit on reveal via its ResizeObserver), `MapFocusEffect` ignores focus requests while hidden, `getView()` returns null at size 0 — a 0-size Leaflet map reports a garbage max-zoom view that would otherwise poison the handoff.
- **Terrain** = one BufferGeometry (segment cap 256×256) sampled from the heightmap, UNLIT `MeshBasicMaterial` — the map tiles carry baked hillshading; scene lights would double-shade slopes. Texture = the XYZ tile pyramid stitched at runtime into a ≤6144px canvas (`lib/tileComposite.ts`, LRU cache of 3); single-JPG fallback exists only for maps without tiles. Don't regress to loading `<name>_final.jpg` in 3D — Zimnitrita's decodes to ~1 GB RGBA.
- **Drape/pick core**: `MeshGrid` records the exact rendered vertex grid; `meshY()` interpolates it triangle-exact; every draped overlay (lines, fills, ruler) rides `meshY + lift` (LINE_LIFT 1.5 / FILL_LIFT 0.75 / ICON_LIFT 2) so nothing pokes through the decimated mesh. `pickTerrain()` = analytic ray-march over that grid with bisection — cheap enough for pointermove; used for clicks, drags, MMB/wheel pivots, and the hover grid+elevation readout.
- **Plan content in 3D**: markers = CSS2DObjects reusing the exact 2D DivIcon HTML (`markerDivIconHtml`/`militaryDivIconHtml`); lines = `Line2`/`LineMaterial` with `worldUnits: true` → widths in real world meters (truer to `widthM` than the 2D px approximation), resampled at half the terrain cell so they follow ridges; polygons = ear-clip triangulation + midpoint subdivision down to cell size; `fillOutside` zones render outline-only (an exterior mask doesn't drape).
- **Editing works in 3D**: click-to-place markers, line drafting (click vertices / dblclick commit / RMB-or-Escape cancel; the rubber-band lives in a separate `syncDraft` group so mousemove never rebuilds the plan layer), marker select/drag (`makeDraggable` captures pointer events on the CSS2D element, so camera pan is suppressed structurally), duplicate/delete chips, line select (screen-space pick, 14px threshold — 2D hit-polyline parity), ruler line mode incl. the LOS profile panel. Still 2D-only: radial LOS (arming it force-switches to 2D, same pattern as mission-builder's sector draw), the on-map rotation handle (the panel's numeric field works in 3D), polygon `fillOutside` shading.
- **Directional markers** (`lib/directionalMarkers.ts` — hand-maintained because `markerLibrary.ts` is generated): SBF/ABF/AOA-* treat `rotation` as a WORLD bearing; `render()` re-projects each one's bearing vector to a screen angle every frame and rewrites the icon's CSS rotation. Every other icon and all military markers stay screen-upright with rotation baked, exactly like 2D.
- **3D gotchas**: (1) the shared marker HTML self-centers via `translate(-50%,-50%)` (built for Leaflet's iconAnchor `[0,0]`) and CSS2DRenderer ALSO centers its host element — force the host to 0×0 (`planCss2dNode`) so the two don't stack; (2) an in-flow div inside that 0×0 host computes width 0, so label pills need `display:inline-block` (or an explicit width) or their text overflows the box; (3) `LineMaterial` needs `resolution` set at creation AND refreshed on resize; (4) the setup effect is keyed on `mapConfig` only, so interaction callbacks flow through a per-render-refreshed `cbRef` — raw props inside the listeners would go stale.

## Replay (TS Replay mod)

Recording is **automatic at server boot** — no admin command. The recorder lives on the GameMode component as `TS_ReplayRecorder.s_Instance`, batches events in memory, and POSTs them every `flushIntervalSec` (default 5s), at most 3000 events per request. **The session start is retried** (2026-12-27, needs the next TS Replay publish): every 15 s, 20 tries; HTTP 4xx except 408/429 stops at once (wrong `contextURL` / `authBasic`). `startedAt` stays the mission's start, events recorded meanwhile are kept and sent in portions once it opens, and thrown away after giving up (then neither the replay nor `/remotepl` / `/opforpl` work until the next mission start).

### Components

- **`TS_ReplayRecorder`** (server-only singleton on GameMode) — owns the pending-events buffer, HTTP fetcher, and shot-dedup state. All emitter methods (`EmitMove`, `EmitShot`, `EmitVehicleRegister` etc.) flow through here. Configuration is loaded once at boot from `$profile:ts_replay.json` via the `TS_ReplayConfig` `JsonApiStruct`.
- **`SCR_ChimeraCharacter` modded** (`TS_ReplayChimeraCharacter.c`) — `EOnInit` auto-registers every char (player + AI) with one frame of deferral and a bounded retry for late-assigned factions. Installs hooks for `m_OnLifeStateChanged` (NOT damage-state — see gotcha) and a self-rescheduling position log loop that emits at `pollIntervalMs` for players, `aiPollIntervalMs` for AI.
- **`TS_ReplayProjectileHit`** (`BaseProjectileEffect` subclass) — added to projectile prefab override `ProjectileEffects` arrays. Two per-prefab attribute checkboxes: `m_bIsExplosion` (frag/UGL/rocket → renders as line+circle) and `m_bIsHeavyExplosion` (rocket → thicker dashed line). Filters spall and penetrator submunitions by name match on the projectile's prefab path.
- **`TS_ReplayVehicleComponent`** (modded `SCR_EditableVehicleComponent`) — auto-registers every vehicle, polls position+occupants, hooks vehicle damage state for the destroyed-grey marker.
- **`TS_ReplayPlayerController`** + **`TS_ReplayPossessHook`** — emit `player_join` and `possess` events.

### Schema

Events are an unordered append-only stream tagged by `type`:

| type | shape (relevant fields) |
|---|---|
| `player_join` | `{playerId, playerGuid, name}` — `playerGuid` = the Bohemia account ID, readable only after the backend verifies the player, so a dedicated server sends the join twice: at connect (empty ID) and at `OnPlayerAuditSuccess` (with it). Readers key by `playerId`, latest wins. Every recording before the 2026-10-09 mod fix has empty IDs |
| `char_register` | `{charId, factionKey, isPlayerControlled, factionColor}` — `factionColor` is `0xRRGGBB`, sourced from `Faction.GetFactionColor()` |
| `possess` | `{playerId, charId}` |
| `move` | `{charId, x, z, yaw}` — 2D, `y` (height) dropped |
| `damage_state` | `{charId, state}` — `EDamageState`: `UNDAMAGED=0`, `DESTROYED=2` |
| `char_delete` | `{charId}` |
| `shot` | `{shooterCharId, originX, originZ, hitX, hitZ, isExplosion, isHeavy}` |
| `vehicle_register` / `vehicle_move` / `vehicle_occupants` / `vehicle_destroyed` / `vehicle_delete` | analogous |

### Friend/foe color resolution (`web/src/lib/replay.ts:resolveCharHex`)

Three tiers, in order:
1. **Destroyed** → grey (overrides everything).
2. **`factionColor` from `char_register`** → use directly. This is the modern path; every fresh recording resolves here for every char.
3. **Identity heuristic** → blue if the char was ever possessed by a known player, red otherwise. `friendlyFactionKey` (config) biases this for PvP. Tier 3 only fires for legacy replays predating the factionColor field, or for mod factions whose `Faction.GetFactionColor()` returns null.

### Web-side trim

The recorder runs from server boot, so a typical session has 10–20 minutes of empty-server activity before any human appears. `loadReplay()` (`web/src/lib/replay.ts`) trims this **at load time** — pure web-side, retroactively applies to every replay in the DB:

- T0 = first `char_register` event with `isPlayerControlled === true` (the moment a player first spawns into a body, NOT first connection — there's a slot-pick gap).
- Pre-T0 events are dropped, except: latest registration / move / damage_state / vehicle_occupants / vehicle_destroyed per still-alive entity is **rebased to `t = t0`** so the indexer sees the world snapshot at T0. Stationary AI sentries and vehicles parked at boot would otherwise have no position post-trim.
- Pre-T0 `player_join` events are also rebased to t=t0 so player-name lookups still resolve for the friend/foe heuristic.
- Returns events unchanged if no player ever spawned (AI-only test session).

### Explosion rendering

Two-flag system on `TS_ReplayProjectileHit`, set per prefab override in Workbench:

| Prefab | `m_bIsExplosion` | `m_bIsHeavyExplosion` | Visual |
|---|---|---|---|
| `Ammo_Bullet_Base.et` | ☐ | ☐ | solid line |
| `Warhead_Grenade.et` (frag) | ☑ | ☐ | thin dashed line + blast circle |
| `Ammo_GrenadeLauncher_Base.et` (UGL) | ☑ | ☐ | thin dashed + circle |
| `Ammo_Rocket_Base.et` | ☑ | ☑ | thicker dashed (3px, "8 8" gap) + circle |
| smoke / no override | n/a | n/a | nothing emitted |

Frag overrides are at the **warhead level** because hand-thrown frags detonate by fuse, not collision. UGL and rocket overrides are at the **shell level** (the ProjectileEffects on `ShellMoveComponent` / `MissileMoveComponent`).

### Configuration

`$profile:ts_replay.json` (loaded by `TS_ReplayConfig`):

| key | default | purpose |
|---|---|---|
| `flushIntervalSec` | 5 | batch POST cadence |
| `pollIntervalMs` | 1000 | player char position-sample period |
| `aiPollIntervalMs` | 0 | AI char period; 0 → fall back to `pollIntervalMs` |
| `moveDeltaM` | 0 | stationary dedup distance threshold (m); 0 disables |
| `moveYawDeltaDeg` | 0 | stationary dedup yaw threshold (deg); 0 disables. Both must be > 0 for suppression to engage |
| `friendlyFactionKey` | "" | PvP override for tier-3 friend/foe; empty is fine for any modern recording |
| `pollRadiusM` | 500 | reserved (proximity AI filter not wired) |

For long ops with lots of AI: `aiPollIntervalMs: 3000`, `moveDeltaM: 1`, `moveYawDeltaDeg: 5`.

### Pagination

The Vercel Hobby tier caps serverless response bodies at ~4.5 MB; long ops easily exceed that. `GET /api/replays/[code]?offset=N&limit=M` slices via SQL-side `jsonb_array_elements WITH ORDINALITY` so the function memory stays bounded. `loadReplay()` requests the first chunk (returns `totalEvents`), then pulls remaining chunks in parallel batches of 4. Pre-pagination behaviour (entire payload in one shot) is still supported for small replays / legacy clients.

## Localization

User-facing strings go through `useT()` from `src/components/LanguageProvider.tsx`; translations live in `src/lib/i18n.ts` (EN/RU, flat key-based dictionary). Don't hardcode new UI strings — add a key and both-language entries. Brand names ("TS Markers") and data labels that originate outside the UI (faction keys, map names, color names from `markerLibrary.ts`) stay English regardless of locale. Locale persists to `localStorage` under `ts-ops-planner-locale-v1` and updates `<html lang>`; Cyrillic subset is loaded via `next/font/google` in `app/layout.tsx`.

## Web UI conventions (Figma-sourced)

The panel UI is designed to match Figma file `hHh1bKwcTXbhuwOVnoP1ZL`. Key tokens:

- Container bg: `#202427`; deeper-inset bg (inputs, tab track): `#14181a`; inactive button bg: `#2e3439`
- Primary yellow accent: `#f4db50`; destructive red: `#f26f63`
- Text: white / white60 / white30 hierarchy
- Fonts: Roboto Slab 500 @ 24px for H1s; Roboto 400 @ 14px for body; Roboto 500 @ 13px for buttons/tabs. Loaded via `next/font/google` in `layout.tsx`, exposed as `--font-roboto` and `--font-roboto-slab` and mapped to Tailwind's `font-sans` / `font-slab`.
- Panel corner 12px; inset elements 4-6-8px. Panel internal padding 24px, between-panel gap 16px.
- Color palette (14 swatches, 7×2 grid) is Figma-defined — keep `markerLibrary.ts` COLORS aligned with `scripts/extract-markers.mjs` or both drift.
- Icons downloaded from Figma live in `web/public/icons/figma/`; render single-color ones via the `MaskIcon` helper so we can recolor them by CSS.

## Data model at a glance

Two tables in the box-local PostgreSQL (database `ops_planner`), one row per saved artefact each:

```
plans(   code TEXT PRIMARY KEY, data JSONB NOT NULL, lineage TEXT, created_at TIMESTAMPTZ DEFAULT NOW())
replays( code TEXT PRIMARY KEY, world TEXT, meta JSONB, events JSONB, created_at TIMESTAMPTZ DEFAULT NOW())
```

`plans.lineage` (added 2026-10-09 for the TS Hub hand-off, below) must exist in prod before deploying that code — run once on the box:
```sql
ALTER TABLE plans ADD COLUMN IF NOT EXISTS lineage TEXT;
CREATE INDEX IF NOT EXISTS plans_lineage_idx ON plans (lineage, created_at DESC);
```
Untagged pushes still use the old INSERT, so only hub-tagged pushes would fail without it. With no `DATABASE_URL` in dev, plans go to `web/.dev-plans.json` (`lib/devPlans.ts`, gitignored) so pushes work locally.

`plans.data` stores the full plan JSON as posted. `replays.events` is the unordered append-only event stream; `replays.meta` carries `startedAt`, `terrainResource`, `friendlyFactionKey` etc. (see `ReplayMeta` in `web/src/lib/replay.ts`). The recorder keeps appending to the same row throughout the session (`UPDATE replays SET events = events || $1`). Short codes are 6 chars from a curated alphabet (`src/lib/code.ts`). **The server mints a fresh code per POST** and the client reads the returned `{ code }` to show the commander. Client-specified codes are NOT accepted (removed 2026-07-19 along with page auth — with an unauthenticated endpoint, upsert-by-code would make every leaked plan code a write capability).

The web tool POSTs plans with:
```json
{
  "schemaVersion": 1,
  "markers": [ /* see TS_OpsPlanMarker */ ],
  "lines":   [ /* { colorHex: "#rrggbb", widthM: <meters>, points: [x0,y0,x1,y1,...] } */ ]
}
```

The mod's `TS_OpsPlan`, `TS_OpsPlanMarker`, and `TS_OpsPlanLine` `JsonApiStruct` classes must stay in sync with the fields the web tool emits. Unregistered JSON keys are silently ignored — convenient, but means a renamed field fails silently on the mod side.

**Line schema is deliberately engine-unit-native.** `widthM` is world meters (not the web UI's 1-5 slider index) and `colorHex` is an sRGB hex string (not a palette name like `RED`). That keeps the mod out of the business of replicating UI mappings. `points` is flat `[x0, y0, x1, y1, ...]` because Enfusion's `JsonApiStruct` handles `ref array<float>` cleanly; nested tuples (`[[x,y],...]`) would force a side struct.

## TS Hub hand-off (2026-10-09)

The hub (`../ts-hub`) opens the planner with `?mission=<id>[&plan=<code>][&key=<secret>][&event=<id>]` (`lib/hubLink.ts`). On load (after localStorage hydration) the page fetches `<hub>/api/missions/<id>/planner` → `{ id, name, mapKey, layer }`, switches to that map, replaces the imported `.layer` channel with the mission's Markers.layer, and loads `plan` if given. `key` makes later pushes versions of that hub plan: it's stripped from the URL, kept in `ts-ops-planner-hub-v1`, and sent as `planKey`; `POST /api/plans` stores only `sha256(planKey)` in `plans.lineage` (never in `data`, which GET returns publicly — a leaked code mustn't let anyone push a fake "new version"). The hub lists versions with `GET /api/plans?lineage=<hash>,…`. Pushes also carry `mapKey` and `mission` (ignored by the mod).

- Same key as the canvas already holds → drawn work is kept; a newer pushed version only replaces it if there's nothing unpushed (else confirm). Any other link replaces the canvas, confirming first when there's unpushed work. "Unpushed" = `savedCode` is null, persisted as `ts-ops-planner-saved-code-v1` (every edit clears it).
- Leaflet isn't mounted while the link resolves (`hubHold`): a map swap mid opening zoom animation throws `_leaflet_pos`.
- The sidebar card above Push names the hub plan (✕ detaches: later pushes stay out of the hub); the pushed dialog links back.
- **Read-only embed** (`app/embed/page.tsx`): `/embed?plan=<code>[&map=<key>][&mission=<id>]` shows a plan over the mission's Markers.layer, pan and zoom only. TS Hub frames it under a game's attached plan. It never touches the saved canvas (localStorage), so an open planner tab is unaffected. Map = `map`, else the plan's `mapKey`, else the hub mission's. The view opens on the plan's markers and lines (at least 600 m across). Marker/polygon rendering is shared with the page through `lib/planRender.ts`; `MapClient`'s `showControls` gives the zoom HUD without the 3D button, on narrow screens too.
- `NEXT_PUBLIC_HUB_URL` defaults to `http://localhost:3010` in dev; the production default `https://hub.tacticalshift.ru` is a placeholder until the hub is deployed.
- **Replay overlay is its own state** (`replayOverlay`): the Plan toggle in replay mode shows the session's plan plus its mission's Markers.layer, never the planning canvas (which it used to reuse — so a layer only showed if one happened to be imported for planning, and loading a replay's plan overwrote the canvas). Plan = the `/syncplan` stamp, else the hub link's `&plan=` (hub replay links are `?replay=CODE&mission=<id>&plan=<code>`; both params apply to that replay only and are dropped from the URL when another one is loaded). Layer = the link's `&mission=`, else the plan's own `mission` field.

## The two marker channels — do not conflate them

| | Initial markers | Plan markers |
|---|---|---|
| Authored | Mission maker in Workbench `Markers.layer` | Op commander in the web tool |
| Enters game via | Scenario framework at mission start (vanilla) — the mod never touches these | `/syncplan <code>` admin command → `InsertStaticMarker` |
| Backend involved | No | Yes |

Changes to one should not affect the other. In particular, the mod never spawns "initial" markers; they're already in the game because the scenario framework placed them.

## Currently supported worlds

| World | `worldUR` | Status |
|---|---|---|
| Arland | `[4100, 4100]` | Image ✓ · Heightmap ✓ |
| Everon (Eden) | `[13000, 13000]` | Image ✓ · Heightmap ✓ |
| Kolguyev (Cain) | `[13000, 13000]` | Image ✓ · Heightmap ✓ |

Adding another is the whole reason the pipeline above is documented.

## Deferred, not forgotten

- **Multi-world support on the mod side.** Plan schema has no `world` discriminator yet. Web tool persists map selection but doesn't send it. When the mod renders plans for multiple worlds, add a `world` field to the POST body and verify match before spawning.
- **Hot-edit / live resync / polling.** Currently the mod only pulls on `/syncplan`.
- **Clear-and-replace marker tagging survives scenario restart.** Today the "plan-origin markers" list is an in-memory registry on `TS_OpsPlannerSyncComponent`; a scenario restart mid-plan loses it, so stale markers from a prior `/syncplan` can linger. Needs a durable tag (e.g. marker text prefix or a custom attribute) so re-sync can wipe-by-tag.
- **Rate limiting** on the web API. Basic Auth covers POST; GET code-brute-force is a ~500M-combo keyspace and economically infeasible, but serverless-friendly rate limiting (Upstash Redis / Vercel KV) is still worth adding if abuse appears.
- **Paste-fallback UI** for when the backend is down.
- **Polygon sync to in-game.** Polygons are import-only today (read-only display of `TS_MapOverlay` zones parsed from the mission maker's `.layer`). Commander-drawn polygons that replicate to game aren't implemented.
- **Per-tile pyramids for large maps.** Everon / Kolguyev at 13MP are served as single ~5 MB JPGs. Leaflet's tile pyramid would smooth high-zoom pan/zoom.
- **Replay: Discord auth replacing Basic Auth.** Confirmed scoped out for now; revisit if the user base grows.
- **Replay: heavy-ordnance coverage for mortars / artillery.** `Ammo_MortarShell_Base.et` is overridden but mortars haven't been smoke-tested. `Warhead_HEAT_*` variants beyond `Warhead_HEAT_PG7VM` are also untested for exotic launchers.
- **Replay: live in-game review.** Today the replay viewer is web-only post-game. Streaming a live session to the web tool while a match is in progress would let an observer follow along, but isn't on the roadmap.
- **Replay: storage size cleanup.** Long ops (90+ min, 30+ AI) approach the Neon free-tier quota. Trimming dead air is web-side only — the underlying rows still carry the full event stream. A periodic compaction job that rewrites `replays.events` to drop pre-T0 entries would reclaim space.

Don't build these preemptively.

## Debrief Voice Room & Replay Syncing (Stage 1 + Stage 2)

Self-hosted voice room + admin-driven replay syncing inside `planner.tacticalshift.ru`.

- **Media server on Selectel (`slotbot-msk`):** `livekit-server` systemd unit (`livekit.service`, CPU/RAM capped) configured via `/etc/livekit.yaml` (`port: 7880` loopback signaling, `rtc.udp_port: 7882`, `rtc.tcp_port: 7881`, embedded `turn.udp_port: 3478`). UFW allows `7882/udp`, `7881/tcp`, `3478/udp` (keeps `7880/tcp` closed).
- **Caddy proxy:** `planner.tacticalshift.ru` routes `/rtc*` to `127.0.0.1:7880` before the `:3003` Next.js fallback.
- **Auth & Env (`/etc/ts-ops-planner.env`):** Reads TS Hub's shared `ts_auth` HS256 cookie (`TS_AUTH_SECRET`, `HUB_ADMIN_IDS`/`HUB_ADMIN_ROLES`, `HUB_EVENT_ADMIN_IDS`/`HUB_EVENT_ADMIN_ROLES`, optional `DEBRIEF_HOST_IDS`/`DEBRIEF_HOST_ROLES`) via `web/src/lib/auth.ts`. Everyone sees **Debrief mode** in the `•••` menu when LiveKit is configured; permanent URL **`/debrief`** opens the single `debrief-main` LiveKit room (and auto-loads the newest replay if recorded within 6 h). Any signed-in TS Discord member can open/join `/debrief`; logged-out guests can join with a nickname (`ts_debrief_guest` cookie tracks mutes/kicks) only while at least one Discord member is in the room (auto-disconnects 60 s after the last member leaves). Full admins + Event Admins (`canHost`) get moderation + Sync replay controls. LiveKit keys live in `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_HTTP_URL`, `LIVEKIT_PUBLIC_URL`.
- **API routes (`web/src/app/api/debrief/`):**
  - `GET /api/debrief/me` — returns `{ configured, viewer }`.
  - `GET /api/debrief` — inspects `debrief-main` (`{ active, participantCount, memberCount, hostNames, guestAllowed, viewer }`).
  - `POST /api/debrief/join` — Discord members create/join `debrief-main`; logged-out guests require `memberCount > 0` (`403 members_required`). Checks `kickedIds`/`mutedIds`, returns `{ code: "MAIN", url, token, identity, isHost, hardMuted, hasOtherHost }`.
  - `POST /api/debrief/moderate` — `canHost` only; `{ action: "mute" | "unmute" | "kick" | "end" | "present" | "unpresent", targetIdentity }`. Cannot moderate other hosts; hard-mute revokes `canPublish` and persists in room metadata; `end` deletes `debrief-main`.
- **Data-channel sync (`topic: "debrief-sync"`, Stage 2):** Hosts (`canHost`) toggle **Sync replay** in the sync card above the left control panel (Replay mode only; defaults ON when entering Replay mode as sole host, switching to Plan automatically turns sync off so followers aren't pulled onto empty local Plan canvases). When another host is already driving (`debriefSyncDriverId`), other hosts see the `Synced to {host}` card with an inline 2-click **Take control** confirmation button instead of an ambiguous toggle; taking control broadcasts a takeover toast to the room. When ON, the driving host broadcasts `sync-state` (mode, replayCode, playing, speed, playbackTime + 2 s heartbeat, view3D, satLayer, showNames, showPlan, planOpacity, planCode, mapOverride, camera), `sync-camera` (2D center+radius and 3D `target`+`position`), and `sync-pointer` (holding `Ctrl` over the map switches host cursor to crosshair and immediately shows/broadcasts the pulsing pointer dot). Followers validate sender `role === "host"` from participant metadata, force Replay mode, lock map/timeline/view controls (full-opacity panels with per-control disabled states, a sync banner above the left control panel, and a scrollable/filterable read-only Event Log), auto-request a snapshot on join (`sync-request`), and auto-unlock after 5 s if the driving host drops. Local dev mock preview syncs live across same-origin tabs via `BroadcastChannel` (`?replay=PLM8FC&debrief=MOCK` host and `?replay=PLM8FC&debrief=MOCK&role=guest` follower).
- **Presenter role (2026-12-22, debrief room only):** a host makes one participant (guests included) the presenter from their expanded card. The presenter drives the sync like a host but has no mute / kick / end / replay unlock (those stay on `canHost`, checked by the server). Stored as `presenterId` in room metadata (survives a rejoin) and `presenter: true` in participant metadata, which followers check before accepting sync packets. In `page.tsx` use `canDriveSync` for driving and `isHost` for moderation.
  - Control moves on the false→true metadata change only, never on a rejoin: the driving host stops first (`yieldSyncTo`), then the presenter's tab takes control once its replay is loaded and the tab is visible. Removing the role gives control to the host who removed it, if the presenter was driving. The packet that takes control carries `takeover: true`.
  - Role changes and data packets can arrive in either order, so every client sends the new presenter a `sync-request` when it learns of the role.
  - Mock: the two tabs below share the room, so assign `MockGuest` from the host tab. Mock mode skips LiveKit and the server role checks.
- **Local speaking indicator, Voice/Chat tabs & Push-to-Talk (`DebriefPanel.tsx`):**
  - Participant list order is identical for everyone (`compareParticipants` in `lib/debrief.ts`: hosts first, then name by code point, then identity; Latin before Cyrillic; speaking or presenting does not reorder cards). People take turns down this list, so never sort it with `localeCompare`/`Intl`: those follow the browser language, and a Russian browser puts Cyrillic first. The local user's card uses client-side Web Audio RMS detection (`AnalyserNode` on the local mic `MediaStreamTrack`, 40 ms polling with hysteresis and a 250 ms hold, falling back automatically to LiveKit's `ActiveSpeakersChanged`) so it lights up immediately without SFU round-trip delay.
  - **Voice / Chat tabs (`topic: "debrief-chat"`):** Available in both Debrief and Plan Together rooms; sends reliable text messages (`500` char cap, auto-linked URLs, unread badge on tab and mobile pill) with deterministic peer-synced last-50 history on join.
  - **Push-to-Talk (PTT):** Optional input mode in Audio Settings (Open Mic default; saved per user in `localStorage` as `ts-ops-planner-debrief-ptt-v1:*`). Defaults to physical `KeyV` (rebindable via `e.code`), shows a one-time tab-focus warning when first enabled, ignores typing in inputs (except non-typing keys like modifiers/`CapsLock`/F-keys), keeps a `200 ms` release tail, auto-releases on `blur`/`visibilitychange`, and turns the footer Mute button into Hold-to-Talk.

## Plan Together (Collaborative Planning Voice Rooms)

Per-session voice + live plan-editing rooms on the Plan tab reusing the same LiveKit server (`plan-<CODE>` rooms, `emptyTimeout: 180`, `maxParticipants: 20`).

- **Menu & routes:** Plan tab `•••` menu shows **Plan together** (Replay tab keeps **Debrief mode**). Creating a room navigates to `/plan/<CODE>` (6-char code via `lib/code.ts`) and copies the link. API routes under `web/src/app/api/plan-room/`: `POST /create`, `GET /[code]`, `POST /[code]/join`, `POST /[code]/moderate`.
- **Access & roles:** Any signed-in TS Discord member can create a room (`creatorId` stored in LiveKit room metadata). Guests with the link can join with a nickname while at least one Discord member is present (60 s auto-disconnect grace window, reuses `ts_debrief_guest`). The creator plus Hub admins/event admins get Host voice moderation controls; all participants can edit the plan and click **Push to Reforger**.
- **Canvas isolation & Hub key safety:** The creator's canvas seeds the room and continues saving to their `localStorage` (preserving `hubCtx.key` privately so creator pushes update the linked Hub plan). Joiners work in an isolated in-memory canvas (`suppressLocalStorageRef`) with public `hubMeta` (`key: null`) and get their personal `localStorage` canvas restored on leave.
- **Sync & multi-user Ctrl pointers (`topic: "plan-sync"`, `lib/planRoom.ts`):** Camera, 2D/3D, SAT, label color, and active tool stay unsynced per user. Map, markers, lines, and imported `.layer` markers/polygons sync via commit-based per-item ops (`marker-upsert`/`delete`, `line-upsert`/`delete`) and chunked snapshots (`plan-snapshot` / `plan-replace` with toast notifications for map/import/load/clear). Holding `Ctrl` over the map suppresses editing clicks and broadcasts each participant's colored pulsing pointer + name pill (matching their avatar ring in `DebriefPanel`, rendered in both `MapClient` and `MapClient3D`); the old `Ctrl` quick-line shortcut was removed. Local dev mock preview supports `?planroom=MOCK` and `?planroom=MOCK&role=guest`.

## Opfor PL (web side + game link built 2026-12-27, EXPERIMENTAL, website deployed 2026-12-27, mods not published)

A human commands the enemy AI groups from the browser through late, incomplete reports. Plan and decisions: `C:\Users\djdav\.claude\plans\opfor-pl-plan.md`. Branch `feature/opfor-pl`. Steps 1 (website + simulated game), 2 (game mod: link, zones, group list), 3 (orders), 4 (combat reports) and 5 (Game Master exclude, disconnect, closing near players) are built, step 6 (TS Replay session retry, in the TS Replay addon) too; next is the playtest. **There is no "original task" order (user, 2026-12-27): a group stays where the PL ordered it, also after he disconnects and after `/opforpl off`; the mission's route never comes back.** Morale and fleeing are parked by the user: `mood` stays 0, `tone` is 0 or 1.

- **The website never receives the truth.** The game server decides what a leader noticed, when he reports it and how wrong he is. `cleanData` in `lib/opforNet.ts` keeps a whitelist of fields, so a mod mistake cannot push real positions to the page. An order to a dead group is accepted like any other and gets no answer; nothing on the page may say or hint "group lost" except the length of the silence.
- **Separate from Remote PL** (own tables `opfor_sessions` / `opfor_log` / `opfor_marks`, own routes, own page), so both seats work in one session. It shares only `hashToken`. The page is NOT a mode of `app/page.tsx`: that page loads the players' plan. `/api/opfor/<code>/meta` picks the terrain fields one by one for the same reason (`meta.planCode` must never get out).
- **One append-only log** of orders (`pl`), reports (`net`) and system lines (`sys`). `lib/opforState.ts` `buildPicture()` derives groups, contacts and order states from it (pure; the debrief can reuse it). A mark ("lost", contact taken off) holds only until the next report from that group.
- **Protocol** `POST /api/opfor/<code>/sync` (Basic Auth; **in the `middleware.ts` matcher**, a new game endpoint is public until it is added there): up `{req, ack, outbox:[{id, kind, gid, re, t, data}], invite}`, down `{req, outAck, plOnline, inbox:[{seq, gid, kind, x, z, r, roe}]}`. `req` is echoed so the game can drop a late answer; `plOnline` = the PL has the page open; inbox fields are always all present and never floats. Kinds and data fields: `lib/opforTypes.ts`. The first report of a group must be `join` (who, callsign numbers, position); reports from an unknown gid are ignored by the page.
- **Wording lives on the web** (`lib/opforText.ts`, EN + RU, by tone 0 calm / 1 tense / 2 panicked, `v` picks the variant): the game sends type, tone and values, never sentences. Town names arrive as string keys (`#AR-MapLocation_Provins`) and are looked up in `lib/placeNames.json` (generated by `scripts/gen-place-names.mjs` from the unpacked game data; re-run after a game update).
- **DEFEND reports (user rule, 2026-12-27):** the group has to move: `ack` ("moving to the defence point"), then `arrived` with `moved: 1` once inside the defend radius ("reached ..., setting up defence"). Already inside the radius: no `ack`, only `arrived` with `moved: 0` ("in position at ..., setting up defence"). The group list then shows "Defend, in position".
- **Page** `components/opfor/` ("Mix 2" design, built 2026-12-27; mockups: https://claude.ai/artifact/2TC1VgSWNB2YRpPrbtwaRn): everything floats over a full-screen map. `OpforView` (selection, order placing, hotkeys by `e.code`, map buttons, notices), `OpforMap` (`MapClient` + one layer through its `children` prop; 2D only), `OpforBubbles`, `OpforToolbar` (left edge; new features get a button there; `...` = settings, kept per browser by `lib/useOpforPrefs.ts`), `OpforGroupList` (panel of the toolbar, garrisons folded by default), `OpforCommandBar` (orders | ROE | report requests), `OpforLog` (one plate per message, no panel; follows the selected group by itself), `icons.tsx`, `ui.tsx`. Right click = move. DEFEND takes two clicks (centre, radius 20-150 m). Own troops use the red OPFOR symbols, reported players the blue ones. Desktop only.
- **Only `OpforMap` and `OpforBubbles` may import Leaflet.** `OpforMap` is loaded with `ssr: false`; a value imported from it elsewhere pulls Leaflet into the server render and the page answers 500 (types are fine).
- **Bubbles**: one per group, the newest report wins, only for lines that came in after the page opened. The 5 s are the CSS animation itself (`.opfor-bubble` in `globals.css`): its end removes the bubble and hovering pauses it, so it must also run with reduced motion. They live in their own Leaflet pane, which has to stop `click` itself: closing removes the button before the click reaches the map, and the map would then deselect the group.
- **NATO symbols** come from `join.gt` (`GROUP_TYPES`: inf, rec, at, mor, veh, arm). Without it a group shows as infantry, or motorized when `veh` is 1.
- **Game mod** = `TS Ops Planner/Scripts/Game/TS_Opfor/` in the Workbench addons dir (not in this repo; steps 2 to 5 built 2026-12-27). `TS_OpforComponent` (GameMode: `/opforpl`, poll, once-a-second work loop), `TS_OpforRelayComponent` (PlayerController), `TS_OpforZones` (populates zones one by one, raises the active-AI limit, hands both back), `TS_OpforRegistry` (scans all AI every 10 s, sorts into groups and garrisons, callsigns, `gt`), `TS_OpforUnit`, `TS_OpforSenses` (what the men notice: enemies, losses, fire, shells, leader down), `TS_OpforReports` (a report waits its delay and is written when due; nobody conscious = never sent), `TS_OpforPlaces`, `TS_OpforTuning` (`$profile:TS_Opfor/settings.json`, re-read on every `/opforpl`, whole numbers only). `TS_OpforContextAction` (Game Master menu). Nothing runs before `/opforpl`, and only admins' machines ever learn that the mode is on. A group is only sorted after its size stayed the same for `settleScans` scans (squads spawn man by man, SmartGarrison splits its squad afterwards). Kill-task targets (`SlotKill`) and zones with a despawn range under 300 m (minefields) are left alone.
- **Orders in the mod** (`TS_OpforOrders`): the leader answers and acts 4-10 s after the order; a newer movement order replaces one he hasn't acted on yet. The mission's waypoints are taken off the group with every order and never deleted (it needs them when the group respawns). Own waypoints are named `TS_OPL_<gid>_<n>`. MOVE = priority level 70 (keeps moving past contacts, group activity 120 beats attack 70), WITHDRAW = 1000, everything else 0. Rules bought with engine behaviour:
  - Arrival is the leader's distance to the target; the engine also "completes" a waypoint whose move failed. Failed moves are retried 3 times (not counted during a firefight), then `stuck`.
  - DEFEND with the group outside the radius is a Move first and becomes a Defend waypoint at the edge. Never `Defend_CP`, it teleports soldiers.
  - WITHDRAW throws smoke first (`SCR_AIActivitySmokeCoverFeature.Execute`, only with known enemies) and moves 5 s later: a move at priority 1000 would cancel the throw.
  - Taking over removes the group's usable vehicles and guns (`RemoveUsableVehicle`), else a tripod crew walks back to its gun from any distance once it holds. The crew gets a gun back when it holds within the hold or defend radius of it, and told to defend the spot it stands on it never loses it. `ManGuns` then seats the man closest to the gun (`SCR_AIMessage_GetIn` with the seat, 5 s after the hold began because a new defend activity cancels what the men do, repeated every 10 s while the seat is empty, so a killed gunner is replaced). The mod has to do this: vanilla `ActivityDefend.bt` has a `SCR_AIFindTurrets` node for it, but it never ran for any defending group (1.9, instrumented 2026-12-27).
  - RETURN_FIRE only counts shots near the leader. A health drop of 5 % within a second on any man is passed on with `AddOrUpdateGunshot(..., true)`.
  - Groups in vehicles refuse movement orders with `mounted`, take ROE, SITREP and check-in; points in the sea are refused with `cannot`.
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
- **Testing without Arma:** `node web/scripts/opfor-mock-game.mjs --url http://localhost:3003 [--fast] [--quiet]` opens a session by itself on a local planner, prints the link and runs a small war with its own true state. Type `kill 1'2`, `attack 1'2`, `arty 1'2`, `gm 1'2`, `away`, `truth`, `drop`, `off`. After changing the shape of the in-memory store restart `next dev` (it survives hot reloads on `globalThis`).
- **Checked 2026-12-27:** 35 API checks (credentials, seat, second user, order validation, repeats, plan leak) against a production build, both in memory and on a real PostgreSQL 17; the page in the browser EN/RU with the simulated game.

## Platoon Net / Remote PL (stage 1 built 2026-12-18, EXPERIMENTAL, deployed 2026-12-18, Workbench Play tested, not yet on a dedicated server)

A platoon leader who is not on the game server commands from the web: text messages with the in-game squad leaders, his own hand-kept map picture, never live unit positions. Source note: Obsidian `Inbox/Remote Platoon Leader Feature.md`. Branch `feature/platoon-net`.

**Rule (user, 2026-12-18): a session where no admin ran `/remotepl` must behave exactly as if the feature did not exist.** The mod then runs no timer, no HTTP request, no event subscription, creates no HUD and shows no radial entry; the only trace is the `/remotepl` chat command. `/remotepl off` returns to that state (`Shutdown_S`). Keep every new piece behind `TS_PlatoonNetComponent.IsNetEnabled()`.

- **Link.** The engine has HTTP only, so the game server polls `POST /api/pl/<code>/sync` every 1.5 s (Basic Auth, same matcher as the recorder). One request carries both ways: `{ack, outbox[], acks[], roster, invite}` up, `{outAck, inbox[]}` down. `<code>` is the session's replay code; URL and credentials come from the recorder's `$profile:ts_replay.json` (the mod reads them through a `modded class TS_ReplayRecorder`, so TS Replay needs no change). The browser gets Server-Sent Events from `GET /api/pl/<code>/stream`.
- **Seat.** `/remotepl` (admin) mints a one-time token, copies `…/pl/<code>?k=<token>` to the admin's clipboard and prints it in chat. `POST /api/pl/<code>/claim` binds the seat to the signed-in Discord user (`ts_auth`); the holder re-enters without a token; a new `/remotepl` frees the seat. Only the seat holder can read or send.
- **Web files.** `lib/plNet.ts` (store: PostgreSQL tables `pl_sessions` / `pl_messages`, or in-memory without `DATABASE_URL`; in-process fan-out to streams), `lib/plTypes.ts` (client-safe shapes: never import `plNet.ts` from a client component, it pulls `node:crypto` and the DB), `lib/plAuth.ts`, `lib/usePlatoonNet.ts`, `components/PlatoonNetPanel.tsx`, `app/api/pl/[code]/{sync,claim,stream,send,meta}`, `app/pl/[code]/page.tsx`.
- **PL view** = the planner page in plan mode with `plSession` set (`app/page.tsx`): slim tool rail on the left (marker / line / ruler, artillery placeholder, plan + mission-marker toggles, options), floating Platoon Net card on the right, the PL's own markers under `ts-ops-planner-pl-<code>` (the planning canvas is neither loaded nor written, Push is hidden). The session's synced plan and its mission's Markers.layer ride along read-only through `replayOverlay`; `GET /api/pl/<code>/meta` gives terrain + plan code and **never events**. `?map=<key>` pins the map (dev, or when detection fails). The rail is the one place where no tool can be active (`tool === null`, `plIdle`): the PL's own markers still drag then (a drag does not select), and a click on one of his markers or lines opens its edit panel, which closes on deselect. Plan and mission overlay items are never hit-tested (`readOnly` on `RenderableMarker` and `RenderableLine`, honoured by both viewports), so only what the PL placed can be moved, edited or deleted.
- **Live replay lock** (`lib/replayLock.ts`) — **applies to EVERY running session, with or without a PL (user decision 2026-12-18; the one deliberate exception to the rule above)**: a replay whose recorder flushed in the last 5 min is refused to the public (403 `live`, left out of `?recent=`, which then returns `liveHidden: true` so `/debrief` does not auto-load the game before it). Debrief hosts (`canHost`: Hub admins, event admins, the debrief-host role) and the recorder's Basic Auth still read it. It opens by itself 5 min after the recorder goes quiet (there is no "session ended" signal: players or AI still moving on the server keep it locked), or when a host calls `POST /api/replays/<code>/unlock`, which the Debrief host's page does automatically for the replay it is syncing (permanent for that replay, also mid-game; followers retry twice). No manual unlock button exists. Columns `replays.last_flush_at` / `unlocked_at` are added on first use.
- **Mod** (`TS Ops Planner/Scripts/Game/TS_PlatoonNet/`, compiles, config merge verified headlessly): `TS_PlatoonNetComponent` (GameMode: poll, routing, `/remotepl`), `TS_PlatoonNetClientComponent` (PlayerController relay), `TS_PlatoonNetDisplay` (HUD: a card for messages addressed to the squad, fading lines for other traffic; `UI/TS_PlatoonNet/TS_PlatoonNetFeed.layout`). **Card rule (user, 2026-12-18):** a PL message that ends with «приём» (any case, е or ё, trailing spaces and punctuation ignored; `ExpectsReply`, checked headlessly on 27 samples) expects an answer: its card stays, with the reply hint, until the leader answers or dismisses it. Any other message is information: its card has no hint and goes 15 s after it reaches the front of the queue (`CARD_INFO_MS`), with no acknowledgement sent, so the PL sees only ✓ unless the leader answers anyway. Every leader on the net still gets every PL message, the others as a feed line, four radial commands in a "Взводная сеть" category (leaders only), `TS_PlatoonNetComposeDialog` (subclass of the toolkit's message-admin dialog). The radial entries and the dialog preset come from the mod's own overrides of `Configs/Commanding/Commands.conf`, the toolkit's `TS_CommandingMenu.conf` and `Configs/System/chimeraMenus.conf` (deltas on top of the toolkit's; `TS_PlatoonNetConfigCheckPlugin` prints the merged result headlessly). The mod now lists the toolkit as a direct dependency.
- **Testing without Arma:** `node web/scripts/pl-mock-game.mjs <CODE> --url http://localhost:3003` plays the game server (issues the link, acknowledges and answers by itself; type a line to speak as 1'1, `/leader`, `/invite`).
- **Testing in Workbench Play against `npm run dev`** (done 2026-12-18, one player, user at the keyboard): `/remotepl` and `/remotepl off`, the link, PL messages to All and to one squad, the card, both quick replies, typed Cyrillic text, dismiss, the web's delivered / acknowledged marks, link-lost pill, a second `/remotepl` freeing the seat, all eight toolkit radial entries still present; no script errors in the log. Setup: (1) without `DATABASE_URL` the dev server keeps recorder sessions in memory (`lib/devReplays.ts`: `POST /api/replays` mints a code, event flushes are counted and dropped, `/api/pl/<code>/meta` reads the header); (2) the engine's `RestContext` cannot resolve `localhost` and sends `Upgrade: h2c` on every request, which `next dev` answers by dropping the socket (Caddy ignores it in production) → run `node web/scripts/wb-dev-proxy.mjs` (3004 → 3003, strips the header) and set the Workbench profile's `ts_replay.json` `contextURL` to `http://127.0.0.1:3004/` (local `.env.local` credentials already match its `authBasic`; restore the file afterwards); (3) the link `/remotepl` copies then points at the proxy, where the page never hydrates (`/_next/hmr` 403): open it on `http://localhost:3003/pl/<code>?k=<token>` instead; (4) a direct `-gproj` launch needs the temporary Better Markers junction (`audit.mjs junction 686B4A229ED16D71`, remove after). In the World Editor's Play mode Esc ends Play, and game time stops while the Workbench window is minimised.
- **Seen in that test:** the squad label was `1` (the test world uses vanilla callsigns and the label is the squad part); a TS mission with `1'1` style names is unchecked. The compose dialog logs `EditBoxFilterComponent used on invalid widget type` (warning, from the reused toolkit dialog layout).
- **Production smoke test (2026-12-18, after the deploy):** the app's own DB user created `pl_sessions` / `pl_messages` and the two `replays` lock columns on first use; a throwaway recorder session through the public URL flushed, was refused to anonymous readers (403 `live`, left out of `?recent=`) and served to the recorder's credentials; `scripts/pl-mock-game.mjs` run on the box against `https://planner.tacticalshift.ru` plus a signed-in browser covered claim, the event stream through Caddy, send, delivered / acknowledged marks and replies. All test rows were deleted afterwards.
- **Dedicated server (2026-12-18, one player):** the user reported it working end to end. Still unchecked: anything needing a second leader (other squads' feed lines, leader-change line, JIP).
- **Not done / not verified:** dedicated server with several leaders (two squads, other-squad feed lines, JIP, leader-change line, link loss and recovery, latency). Stage 2: artillery (needs a toolkit entry point without a requesting player), Platoon Net history tab on the in-game map, "Принять командование", plan-overlay opacity in the PL view, a dedicated acknowledge key.
