// 戦闘の予測の画面(ui/battle_server_form.json)を書き出す。
// 使い方: node testapia_ui/tools/gen_battle_ui.mjs → 直すときは、JSONではなくここを直す。
// 番号は scripts/battleView.js の SLOTS とそろえること。
//   0〜48   マスの地形と数字(押せる)   49〜97  ユニット・資源のアイコン   98〜146 枠
//   147〜149 HPの行の文字(相手・自分・防壁)      150〜161 HPの棒(1本につき 下地・減る分・残るかもしれない分・残る分 の4枚)
//   162 攻撃する   163 次の相手   164 戻る
import { mapRows, RIGHT, row, small, TOP, windowBase, windowPanel, writeUi } from "./map_ui_parts.mjs";

const SLOT = { base: 0, content: 49, frame: 98, label: 147, bar: 150, attack: 162, next: 163, back: 164 };
const LINES = 3;
const LINE_HEIGHT = 21;
const BAR = [160, 6];
const BAR_LAYERS = 4;

const controls = [...windowBase(TOP + LINES * LINE_HEIGHT + 2), ...mapRows(SLOT)];
for (let i = 0; i < LINES; i++) {
    const y = TOP + i * LINE_HEIGHT;
    controls.push(row(`label${i}`, "battle_ui.line", SLOT.label + i, 1, [160, 10], 0, [RIGHT, y], 2));
    for (let k = 0; k < BAR_LAYERS; k++) controls.push(row(`bar${i}_${k}`, "battle_ui.bar", SLOT.bar + i * BAR_LAYERS + k, 1, BAR, 0, [RIGHT, y + 11], 2 + k * 6));
}
controls.push(row("attack", "battle_ui.attack_button", SLOT.attack, 1, [74, 18], 0, [RIGHT, 180], 2));
controls.push(row("next", "city_ui.next_button", SLOT.next, 1, [46, 18], 0, [RIGHT + 76, 180], 2));
controls.push(row("leave", "city_ui.back_button", SLOT.back, 1, [34, 18], 0, [RIGHT + 124, 180], 2));

writeUi("battle_server_form.json", "戦闘の予測の画面(仕様書 docs/spec/18-ui.md の「戦闘の予測」)。tools/gen_battle_ui.mjs が書き出すので、手で直さないこと。", {
    namespace: "battle_ui",
    battle_panel: windowPanel("battle_ui"),
    window: { type: "panel", size: [352, 208], controls },
    // 文字だけの行。押せない。
    line: { type: "panel", size: [160, 10], layer: 1, controls: [{ "text@home_ui.label": { $label_size: [160, "default"], $label_anchor: "left_middle", $label_offset: [0, 0], $label_align: "left" } }] },
    bar: { type: "panel", size: BAR, layer: 1, controls: [{ "image@home_ui.icon": { keep_ratio: false, fill: true, $icon_size: BAR, $icon_anchor: "top_left", $icon_offset: [0, 0] } }] },
    "attack_button@home_ui.button_base": { ...small([74, 18]), $btn_color: [0.55, 0.16, 0.14], $btn_hover: [0.76, 0.24, 0.2] },
});
