# Architecture

[← docs index](README.md)

How the code is organized. Game rules live in `spec/`; rules for writing code live in
[conventions.md](conventions.md). Script names refer to `testapia/scripts/`.

## Module map (`scripts/`)

| File | Responsibility |
|---|---|
| `main.js` | Entry point: event registration, action-bar HUD (0.5s interval), a short-lived city-yield cache keyed off `getStateVersion()` |
| `state.js` | All persistence: wraps `world` Dynamic Properties with an in-memory cache layer |
| `mapGen.js` | Map generation (terrain/resource placement), chunked `tickingarea` management for maps larger than the assumed simulation range |
| `tileShape.js` | Builds the blocks of one tile during map generation: ground, hills, trees, plants, beaches. Looks only (§2) |
| `civs.js` | Identity resolution for real players vs. virtual test civs, and "which civ am I acting as" switching |
| `turns.js` | Turn advancement, per-city yield calculation, victory condition checks, missile impact resolution |
| `production.js` | Production-queue building/unit definitions (`PRODUCTION_DEFS`) and progress |
| `facilities.js` | Facilities: instant-build structures placed on owned tiles (consume worker action points, not the production queue) |
| `districts.js` | Districts: multi-turn structures built on a separate owned tile using city production, plus district-only buildings |
| `religion.js` | Religion founding, religious pressure/followers/majority religion, missionary units |
| `adjacency.js` | Generic adjacency-bonus engine shared by buildings/facilities/districts |
| `combat.js` | Melee/ranged combat-strength selection, damage formula, counterattack rules |
| `citySpacing.js` | Minimum distance between cities, shared by `cmdSettle`, the menu, and Bots |
| `airbase.js` | Air units based at cities (`city.airbase.units`, not `tile.combatUnit`): slot capacity, patrol interception, per-turn healing |
| `diplomacy.js` | Non-aggression pacts and alliances |
| `progression.js` | Technology and civic tree progress |
| `commands.js` | Slash command (custom commands + `/scriptevent`) parsing and the action handlers behind both commands and the UI |
| `ui.js` | All `ActionFormData`-based menus, paginated where lists can get long |
| `gridFormData.js` | Shared base class for the custom-screen forms below (title marker + slot grid) |
| `chestForms.js` / `monitorForm.js` / `treeForm.js` | Thin `GridFormData` wrappers: chest menu, map monitor, tech/civic tree (see "Files for one custom screen") |
| `mapMonitor.js` | Map monitor screen: whole-map overview of owners, cities, and terrain |
| `homeMenu.js` | The default main menu, pick lists and short action bar; which menu style a player uses (§18) |
| `cityView.js` | City map screen: lights up tiles where a facility/district fits, previews the real yield gain, and builds there or claims land from afar (§18) |
| `battleView.js` | Combat forecast screen: HP ranges, kill chance and counterattack before you commit to an attack (§18) |
| `raceView.js` | Victory race screen: how close each civ is to each kind of win, one row per civ (§18) |
| `unitBaton.js` | Unit baton item: hold on a unit to light up reachable tiles, release on a tile to move there (§18) |
| `progressTree.js` | Tech/civic tree screen: tier layout, connector lines, item details |
| `typeIds.js` | Data table: vanilla typeId → numeric ID for item icons (from Chest-UI, CC BY 4.0). Large; search it rather than reading it |
| `unitModels.js` | Places and syncs the 3D unit model entities, including move animation and airbase orbiting |
| `unitLabels.js` | World-space `TextPrimitive` labels over tiles with combat units (experimental API; silently no-ops if unavailable) |
| `i18n.js` | Per-player display language (Japanese/English): `tr(ja, en)` pair strings, and language resolution when messages are sent or forms are shown (see `conventions.md`) |
| `bots.js` | Autonomous "Bot" civs: replays existing command functions (`cmdClaim`/`cmdSettle`/...) via a synthetic player-like object to take a Bot's turn, then advances play until a human's turn |

## State & persistence model

Everything lives in `world` Dynamic Properties (there is no external DB):

- `civ:mapConfig` — map origin/size/tile size (JSON).
- `civ:turn` — `{ turnNumber, playerOrder, currentIndex, started, ... }`. Also holds `foundedCapitals` and `progressCounts` (tech + civic count per civ), so victory checks and scores work for offline players (§16).
- `civ:tiles_row_<z>` — one Dynamic Property **per map row**, holding a JSON object of `{ [tx]: tileData }` for that row. Tiles are addressed elsewhere as a flat map keyed by `"tx,tz"` strings.
- `civ:matchSettings` — `{ yieldMultiplier, diplomacyEnabled, botTurnDelayTicks, peaceEnabled, logsEnabled, turnLimit }` (`state.js`'s `getMatchSettings`/`setMatchSettings`), OP-editable match rules. Unlike the keys above, **this one is intentionally NOT cleared by `resetAll()`** — it's meant to survive a game reset so an OP doesn't have to re-configure it for every test match. `state.js` also exports `broadcast(message)`, a `world.sendMessage()` wrapper gated on `logsEnabled` — nearly every action-log broadcast across the codebase goes through it (`commands.js`, `bots.js`, `ui.js`, `main.js`, and the non-victory announcements in `turns.js`) so an OP can silence chat spam during unattended all-Bot matches. Victory announcements (solo/religious/alliance, and the debug instant-victory) call `world.sendMessage()` directly in `turns.js` and are intentionally exempt — they always show regardless of `logsEnabled`.
- Per-civ data (research, diplomacy, capital flags, etc.) is namespaced by civ ID so virtual test civs — which have no in-world entity — can persist state too.

`state.js` is the only module that touches the map, turn, and settings properties directly (per-civ data is read and written through the civ handles from `civs.js`); everything else goes through its `getTiles/setTile/setTiles/getMapConfig/getTurnState/...` accessors. It maintains an in-memory cache (`tilesCache`, `tileRowsRawCache`, etc.) so hot paths (UI refreshed every 10 ticks, yield calculations) don't re-read/re-serialize the whole map every call. Key invariants when touching this file or adding new persisted state:

- `setTiles`/`setTile` diff the new JSON against the cached raw string per row and skip the `world.setDynamicProperty` call if unchanged — avoid reintroducing unconditional writes.
- `stateVersion` is bumped only when something actually changed on disk; `main.js`'s city-yield cache and any future derived-data cache should invalidate off `getStateVersion()`, not off wall-clock time alone.
- Bedrock Script API cannot read/write Dynamic Properties on **offline** players — code that touches per-player state must tolerate/skip offline targets (see `civs.js` / `isCivControllable`).

## Tile data shape

A tile object (value in the `civ:tiles_row_*` maps) accumulates optional sub-objects as game systems act on it: `type`, `resource`, `ownerId`/`ownerName`, `foodYield`/`productionYield` (base), `city` (present only on the tile that *is* a city), `belongsToCityKey` (for non-city tiles assigned to a city), `facility`, `district`/`underDistrictConstruction`, `combatUnit`, `religiousUnit`. Combat units and religious units are independent layers on the same tile (`tile.combatUnit` vs `tile.religiousUnit`) and generally don't interact directly.

## Layered construction systems

Three distinct ways things get built, easy to conflate:

1. **Production queue** (`production.js`) — one item at a time per city, uses the city's own tile, costed in accumulated production points (`city.production = { id, progress, cost }`), carries over on cancel (`productionCarry`).
2. **Facilities** (`facilities.js`) — instant placement on any owned, empty tile; costs one worker *action point* (not a whole worker), not production points.
3. **Districts** (`districts.js`) — multi-turn build on a separate owned tile, funded by the owning city's production points via a second, parallel queue (`city.districtConstruction`), mutually exclusive with facilities on the same tile, and blocks new production-queue *buildings* (not units) in that city while in progress.

## Adjacency bonus engine

`adjacency.js` is a generic engine used by buildings, facilities, and districts alike: each bonus rule declares a `match` predicate over neighboring tiles (helpers: `matchesTerrain`, `matchesResource`, `matchesBuilding`, `matchesAnyCity`) and a `yieldPerMatch`. Adding a new adjacency bonus to any structure type is a data-only change — `getBuildingAdjacencyYields()` / `getFacilityAdjacencyYields()` feed automatically into `turns.js`'s `getCityCurrentYields`. Prefer extending via this system over hand-rolling per-structure neighbor-scanning code.

## Files for one unit model

`<name>` is snake_case and the same everywhere (`machine_gunner`); the entity ID is `civ:<name>`.

| Pack | File |
|---|---|
| `testapia` | `entities/<name>.entity.json` (server side), and the unit ID → entity ID entry in `scripts/unitModels.js` (`MODEL_TYPE_IDS`, or `AIR_MODEL_TYPE_IDS` for airbase units) |
| `testapia_models` | `tools/gen_<name>.js` — **the source; edit this**, then re-run it |
| `testapia_models` | `models/entity/<name>.geo.json`, `textures/entity/<name>.png` — generated, don't hand-edit |
| `testapia_models` | `entity/<name>.entity.json` (client side), `render_controllers/<name>.render_controller.json`, `animations/<name>.animation.json` (optional; `tank` has none) |

`anti_air`, `missile`, `goliath` and `dragon` have complete files but aren't registered in
`unitModels.js`, so they only appear via `/summon`. See `testapia_models/tools/README.md` for the
generator/preview commands and bone notes. `testapia_models/backup/` holds retired models.

## Files for one custom screen

Each screen pairs a script wrapper with a JSON UI file. `testapia_ui/ui/server_form.json` picks the
screen by looking for a marker string in the form title, so marker and grid size must match on both sides.

| Screen | Script side | `testapia_ui` side |
|---|---|---|
| Chest menu | `chestForms.js` | `ui/chest_server_form.json` |
| Map monitor | `mapMonitor.js` → `monitorForm.js` | `ui/monitor_server_form.json`, `textures/ui/monitor/` |
| Tech/civic tree | `progressTree.js` → `treeForm.js` | `ui/tree_server_form.json`, `textures/ui/tree/` (generated by `tools/gen_tree_lines.ps1`) |
| Main menu and pick lists | `homeMenu.js` (`HomeFormData`, `PickFormData`) | `ui/home_server_form.json` (button numbers must match `HOME_SLOTS` / `PICK_*`) |
| City map | `cityView.js` (`CityFormData`) | `ui/city_server_form.json`, `textures/ui/city/` (generated by `tools/gen_city_ui.mjs` and `tools/gen_city_tiles.mjs`; button numbers must match `SLOTS`) |
| Combat forecast | `battleView.js` (`BattleFormData`) | `ui/battle_server_form.json`, `textures/ui/battle/` (generated by `tools/gen_battle_ui.mjs` and `tools/gen_city_tiles.mjs`; shares the map parts in `tools/map_ui_parts.mjs`) |
| Victory race | `raceView.js` (`RaceFormData`) | `ui/race_server_form.json`, `textures/ui/race/` (both generated by `tools/gen_race_ui.mjs`) |

JSON UI images keep their aspect ratio by default: a `white_background` panel that is not square needs
`"keep_ratio": false` and `"fill": true`, or it is drawn as a centered square.
