# Conventions

[← docs index](README.md)

Rules for writing code and editing the packs.

## UI/text conventions

Minecraft Bedrock's default font cannot render most Unicode emoji (they show as blank tofu boxes). **Never use emoji in player-visible strings** — chat messages (`reply`/`world.sendMessage`), action-bar text, or `ActionFormData`/`ModalFormData` titles/bodies/buttons. Use bracket tags instead, matching the existing convention (`[Worker]`, `[Food]`, `[Prod]`, `[Missile]`, `[Faith]`, `[Combat]`, `[District]`, ...) — `§`-prefixed Minecraft color codes are not emoji and are fine to use freely. The half-width `%` disappeared from the combat forecast screen's body text in-game (`約66%` showed as `約66`), so custom screens use the full-width `％`. Emoji in source comments (e.g. the `💡` note-marker convention) are developer-only and never reach the player, so they're unaffected by this rule.

**Every screen can go back exactly one step.** Give it a `戻る` / `Back` button that reopens the screen it was opened from: take an `onBack` callback when it can be opened from more than one place, and don't jump to the main menu. A `ModalFormData` cannot hold such a button, so treat `canceled` as Back. The `Z5` tests walk every menu and fail on a dead end.

## Localization (Japanese/English)

Each player picks a display language (`/civ:lang`, or the language button in the main menu); Japanese is the default. The mechanism lives in `i18n.js`:

- **Every player-visible string literal is written as `tr("日本語", "English")`.** `tr` returns an ordinary string that embeds both languages between control-character markers, so concatenation, template interpolation, `join`, and JSON persistence keep working. Nesting `tr` inside `tr` stays flat. Keep the `${...}` expressions identical in both arguments.
- **Resolve at the output boundary, never earlier:** `sendLocalized(player, text)` instead of `player.sendMessage`, `broadcastLocalized(text)` instead of `world.sendMessage` (`state.js`'s `broadcast` already does this), `setActionBarLocalized(player, text)` for the HUD, and import `ActionFormData`/`ModalFormData`/`MessageFormData` from `./i18n.js` instead of `@minecraft/server-ui` (these wrappers resolve on `show(player)`; `GridFormData` already uses them). A missed boundary shows control characters plus both languages.
- Output everyone shares (`TextPrimitive` unit labels) uses `getSharedLang()`. Output registered once for everyone (custom command descriptions) uses `bilingual()`. For `title @a` commands, use `runTitleForAll` in `commands.js`.
- Don't compare translated strings against newly written `tr(...)` literals. Compare ids, or a shared constant such as `RESOURCE_CATEGORY_LUXURY` in `mapGen.js`. Substring checks against the Japanese text still match, because the Japanese is embedded verbatim.
- Developer-only `console.warn` text stays untranslated.

## Performance conventions

Recent history in this repo (see git log) is dominated by perf work around Dynamic Property I/O and per-tick recomputation. When touching hot paths (the 10-tick HUD loop in `main.js`, per-turn city yield calculation in `turns.js`, tile lookups):

- Read state through `state.js`'s cached accessors rather than calling `world.getDynamicProperty` directly.
- Cache derived/computed results keyed on `getStateVersion()` (see `cityYieldCache` in `main.js`) instead of recomputing every tick, but keep the cache bound to a tick-count TTL as a safety net for out-of-band mutations. Some code changes a tile in memory for a moment without saving it (`pickDefenseSwitchChoice` clears `city.production`), so don't cache anything that depends on such a field.
- Block reads are cached per tile for the current tick (`countCheatingBlocks` in `turns.js`). Code that replaces blocks on a tile must call `forgetTileBlocks(tx, tz)`.
- When indexing collections that are scanned repeatedly (e.g. civs by ID), build the index once and reuse it rather than `.find()`-ing on every access.

## Resource packs: always bump `version` after editing

The auxiliary resource packs live outside the behavior pack, at
`testapia_models/` (unit models/textures/animations) and
`testapia_ui/` (JSON UI and its textures). Minecraft caches an
enabled resource pack by version, so edits to a pack's contents may not show up in a world
that already has it enabled until the pack version changes.

**Whenever you change anything inside a resource pack folder, bump the version in that
folder's `manifest.json` in the same change.** Bump only the two fields literally named
`version` — `header.version` and each entry of `modules[].version` — and keep them in sync
with each other. Do **not** touch `format_version` or `min_engine_version`; those describe
the file/engine format, not the pack revision.

Patch bumps (`[1, 0, 0]` → `[1, 0, 1]`) are the normal case; that is enough to invalidate
the cache. This applies to regenerated `models/entity/*.geo.json` and
`textures/entity/*.png` too — a re-run of `tools/gen_*.js` is a resource pack change.
Editing only `tools/*` (the generator scripts, which the pack loader never reads) does not
need a bump on its own, but re-running them to regenerate the pack contents does.
