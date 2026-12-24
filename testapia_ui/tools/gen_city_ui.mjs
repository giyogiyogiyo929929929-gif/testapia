// 都市の地図の画面(ui/city_server_form.json)を書き出す。
// 使い方: node testapia_ui/tools/gen_city_ui.mjs → 直すときは、JSONではなくここを直す。
// 7×7マスを3枚重ねるので、手で書くとボタンの番号がずれやすい。番号は scripts/cityView.js の SLOTS とそろえること。
//   0〜48    マスの地形と数字(押せる)   49〜97   資源・施設・区域のアイコン   98〜146  光る枠・暗くする幕
//   147〜158 置く物(4列×3行、押せる)    159〜170 選んでいる物の枠             171 ここに置く  172 次の都市  173 戻る
import { CELL, flat, mapRows, RIGHT, row, small, TOP, windowBase, windowPanel, writeUi } from "./map_ui_parts.mjs";

const TOOL_COLS = 4;
const TOOL_ROWS = 3;
const TOOL = [38, 28];
const TOOL_GAP = 2;
const SLOT = { base: 0, content: 49, frame: 98, tool: 147, toolFrame: 159, place: 171, next: 172, back: 173 };

const controls = [...windowBase(TOP + TOOL_ROWS * (TOOL[1] + TOOL_GAP) + 2), ...mapRows(SLOT)];
for (let r = 0; r < TOOL_ROWS; r++) {
    const y = TOP + r * (TOOL[1] + TOOL_GAP);
    controls.push(row(`tools${r}`, "city_ui.tool", SLOT.tool + r * TOOL_COLS, TOOL_COLS, TOOL, TOOL_GAP, [RIGHT, y], 2));
    controls.push(row(`tool_frames${r}`, "city_ui.tool_frame", SLOT.toolFrame + r * TOOL_COLS, TOOL_COLS, TOOL, TOOL_GAP, [RIGHT, y], 4));
}
controls.push(row("place", "city_ui.place_button", SLOT.place, 1, [74, 18], 0, [RIGHT, 180], 2));
controls.push(row("next", "city_ui.next_button", SLOT.next, 1, [46, 18], 0, [RIGHT + 76, 180], 2));
controls.push(row("leave", "city_ui.back_button", SLOT.back, 1, [34, 18], 0, [RIGHT + 124, 180], 2));

const slotBindings = [
    { binding_name: "#null", binding_type: "collection", binding_condition: "none", binding_collection_name: "form_buttons" },
    { binding_name: "#null", binding_type: "collection_details", binding_collection_name: "form_buttons" },
];
const HAS_NUMBER = "((not (#form_button_text = '')) and (not (#form_button_text = '§r')))";
const overlay = (size, offset = [0, 0]) => ({ $icon_size: size, $icon_anchor: "top_right", $icon_offset: offset });
const glow = (alpha) => flat([1, 1, 1], { size: ["100%", "100%"], alpha, layer: 0 });

const doc = {
    namespace: "city_ui",
    city_panel: windowPanel("city_ui"),
    window: { type: "panel", size: [352, 208], controls },
    tile: {
        type: "panel",
        size: [CELL, CELL],
        layer: 1,
        ...overlay([CELL, CELL]),
        controls: [
            { "terrain@home_ui.icon": { layer: 1, keep_ratio: false, fill: true } },
            // 押せる範囲。ふだんは透明で、カーソルを合わせると明るくなる。
            { "button@home_ui.click_area": { layer: 3, $btn_color: [1, 1, 1], $btn_hover: [1, 1, 1], controls: [{ default: glow(0) }, { hover: glow(0.3) }, { pressed: glow(0.5) }] } },
            // 雪や砂の上でも読めるように、数字の後ろを暗くする。枠より上に描く。
            { strip: flat([0, 0, 0], { size: [CELL, 9], alpha: 0.6, layer: 22, anchor_from: "bottom_middle", anchor_to: "bottom_middle", bindings: [...slotBindings, { binding_name: "#form_button_text", binding_type: "collection", binding_collection_name: "form_buttons" }, { binding_type: "view", source_property_name: HAS_NUMBER, target_property_name: "#visible" }] }) },
            { "number@home_ui.label": { layer: 24, shadow: true, $label_size: [CELL + 6, "default"], $label_anchor: "bottom_middle", $label_offset: [0, 0], $label_align: "center" } },
        ],
    },
    tile_content: { type: "panel", size: [CELL, CELL], layer: 1, ...overlay([13, 13], [-1, 1]), controls: [{ "icon@home_ui.icon": {} }] },
    tile_frame: { type: "panel", size: [CELL, CELL], layer: 1, ...overlay([CELL, CELL]), controls: [{ "icon@home_ui.icon": { keep_ratio: false, fill: true } }] },
    [`tool@home_ui.button_base`]: {
        $btn_size: TOOL, $btn_color: [0.22, 0.26, 0.34], $btn_hover: [0.33, 0.4, 0.53],
        $icon_size: [14, 14], $icon_anchor: "top_middle", $icon_offset: [0, 2],
        $label_size: [TOOL[0] + 8, "default"], $label_anchor: "bottom_middle", $label_offset: [0, -1], $label_align: "center",
    },
    tool_frame: { type: "panel", size: TOOL, layer: 1, ...overlay(TOOL), controls: [{ "icon@home_ui.icon": { keep_ratio: false, fill: true } }] },
    [`place_button@home_ui.button_base`]: { ...small([74, 18]), $btn_color: [0.13, 0.45, 0.24], $btn_hover: [0.2, 0.62, 0.34] },
    [`next_button@home_ui.button_base`]: small([46, 18]),
    [`back_button@home_ui.button_base`]: small([34, 18]),
};

writeUi("city_server_form.json", "都市の地図の画面(仕様書 docs/spec/18-ui.md の「都市の地図」)。tools/gen_city_ui.mjs が書き出すので、手で直さないこと。", doc);
