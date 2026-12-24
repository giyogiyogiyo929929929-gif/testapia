# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

"Civ Tactics" (in-game pack name: `testapia`): a Minecraft Bedrock addon built on the `@minecraft/server` Script API. A Civilization-style turn-based, tile-based strategy game: players (or one operator controlling several virtual civs for solo testing) claim tiles, found cities, produce units/buildings, research, run religion and diplomacy, and fight until a win condition is met.

No build step and no package manager: `testapia/scripts/*.js` are plain ES modules loaded directly by the Bedrock scripting engine.

`AGENTS.md` in the parent `Documents` folder belongs to a different project (Boss Battle Creator). If it gets loaded, ignore it here.

## Document-driven development

**Docs come first: change the spec, then the code, in the same piece of work.** The spec is `docs/spec/`, one file per system. Start from the index, `docs/README.md`.

1. **Read** the spec sections for the system you are changing, plus the code it names. The numeric rules (damage, starvation, growth, costs) are easy to get subtly wrong from code alone.
2. **Update the spec** to describe the intended behavior. For a large feature (a new system, or several systems at once), first copy `docs/plans/_template.md`, fill it in, and get the user's OK on it.
3. **Implement** what the spec says. If the spec turns out to be wrong or impossible, fix the spec too; never leave the two disagreeing.
4. **Check**: run `node tools/check_docs.mjs` and `node tools/run_tests.mjs` (add a test for a new rule), then list which steps of `docs/verification.md` need to be tried in-game.
5. **Report** what changed in the spec and in the code, and what has not been tried in-game. Never describe something as working in Minecraft unless someone tried it.

Bug fixes that restore specified behavior, refactors, and typo fixes need no spec change. Design choices worth remembering (why A and not B) go in `docs/decisions.md`.

### When spec and code disagree

The spec was split from an older README that described the code after the fact, so parts may be stale. The index records how far each section has been checked against the code.

- **Section marked 照合済み:** the spec is right and the code has a bug.
- **Any other section:** the code shows the current behavior. Correct the spec to match it, unless the code looks like a bug; then ask the user which is intended.

### Section numbers (§)

About 100 places in the code refer to the spec as `§13` and so on. The number is the file prefix (`§13` → `docs/spec/13-combat.md`). **Never renumber a section.** New systems take the next free number.

## Where everything lives

One git repo (`giyogiyogiyo929929929-gif/testapia`), checked out at `~/Documents/testapia/`. Paths in the docs are relative to its root.

| Path | What it holds |
|---|---|
| `docs/` | Spec, architecture, conventions, decisions, in-game checks |
| `testapia/` | Behavior pack: all game logic, server-side entity definitions |
| `testapia_models/` | Resource pack: unit models, textures, animations, and their generators |
| `testapia_ui/` | Resource pack: JSON UI (chest / map monitor / progress tree screens) and its textures |
| `tools/` | Checks for this repo. Never loaded by Minecraft |

- `testapia/testapia.code-workspace` opens the three packs and `docs/` in one VS Code window.
- Minecraft only loads packs from `com.mojang/development_*_packs/`, so each pack there is a directory junction pointing at the real folder in this repo. They are the same files, not copies. Don't move or rename the pack folders without recreating the junctions, and never recursively delete a junction: it can delete the real files.
- The other packs in `development_*_packs/` are unrelated projects. `com.mojang/behavior_packs/CivTactics` and `CivPrototy` are early prototypes; don't edit them for this addon, even though one is named "Civ Tactics".
- The three former repos (`uo-minecraft-reisyo-teki`, `testapia_models`, `testapia_ui`) were merged here with their history. Don't push new work to them.
- Worlds are stored per account in `<Minecraft Bedrock>/Users/<id>/games/com.mojang/minecraftWorlds/`. To find the ones using this pack, search their `world_behavior_packs.json` for the header UUID in `testapia/manifest.json`. Both resource packs must also be enabled there (`world_resource_packs.json`).

## Commands

- `node tools/check_docs.mjs` checks that the docs and code still line up: `§` references, links, slash commands, item IDs, script lists, manifest versions, and script syntax. It does not check game logic.
- `node tools/run_tests.mjs [--only <part of a test name>]` runs the game rules against a mock of `@minecraft/server` (`tools/mock_minecraft.mjs`). Needs Node 22.15 or later. A pass here does not mean it works in Minecraft.
- `node tools/sim_bots.mjs [--civs 4] [--matches 20] [--seed 1]` plays Bot-only matches in the same mock and prints balance figures. Use it before and after a balance change, with the same seed.
- In-game: reload the world (`/reload`, or exit and re-enter) to pick up script changes. Changed custom command definitions need exit and re-enter. Use the `/civ:...` commands (§19) or the compass menu.

The mock does not cover menus, rendering, multiplayer, or real engine behavior; those are verified by playing (`docs/verification.md`).

## Rules that are easy to break

Details in `docs/conventions.md` and `docs/architecture.md`; read them before touching these areas.

- **Player-visible text** is always `tr("日本語", "English")`, resolved only when sent (`sendLocalized` etc.), and never contains emoji: Bedrock shows them as blank boxes. Use tags like `[Food]`.
- **Resource packs:** any change inside `testapia_models/` or `testapia_ui/` that affects pack contents needs a `version` bump in that pack's `manifest.json` (`header.version` and every `modules[].version`, kept equal).
- **Generated models:** edit `testapia_models/tools/gen_<name>.js` and re-run it. Never hand-edit its `.geo.json` or `.png`.
- **Saved data:** only `state.js` touches the map, turn, and settings Dynamic Properties. Go through its accessors, and don't add unconditional writes.
- **Turn changes** go through the Auto versions in `bots.js` (`startGameAuto` / `endTurnAuto` / `forceEndTurnAuto`); calling `turns.js` directly leaves Bots stuck on their turn.
- `typeIds.js` is a large data table: search it rather than reading it.
