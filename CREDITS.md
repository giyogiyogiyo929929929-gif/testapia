# Credits

The JSON UI files and textures under `ui/` and `textures/ui/` in this resource pack
(`chest_server_form.json`, `chest_inventory_system.json`, `server_form.json`,
`d_b`/`d_g`/`item_background` textures) are adapted from the **Chest-UI** project:

- Original repository: https://github.com/Herobrine643928/Chest-UI
- Original authors: Herobrine64#3928, LeGend077
- License: Creative Commons Attribution 4.0 International (CC BY 4.0)
  https://creativecommons.org/licenses/by/4.0/

Modifications made for this project ("testapia" / Civ Tactics):
- Trimmed to only the chest-sized (54-slot) layout; other layouts and the furnace UI
  are disabled via `ui/_global_variables.json`.
- Dropped the "show real player inventory" feature (`chest_inventory_system.json` is
  kept only because it's referenced by namespace, but is inert since
  `$show_inventory` is `false`).
- The companion script-side helper (`ChestFormData`) was reimplemented in
  `development_behavior_packs/testapia/scripts/chestForms.js`, trimmed to only what
  this menu needs (no `FurnaceFormData`, no real-inventory rendering).
