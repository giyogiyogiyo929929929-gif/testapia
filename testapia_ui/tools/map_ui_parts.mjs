// 都市の地図(gen_city_ui.mjs)・戦闘の予測(gen_battle_ui.mjs)・勝利レース(gen_race_ui.mjs)が共通で使う、画面の部品。直接は動かさない。
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const MAP = 7; // 地図の縦横のマス数
export const CELL = 24;
export const LEFT = 8;
export const TOP = 30;
export const RIGHT = 184;

export const at = (x, y) => ({ anchor_from: "top_left", anchor_to: "top_left", offset: [x, y] });
export const flat = (color, extra = {}) => ({ type: "image", texture: "textures/ui/white_background", keep_ratio: false, fill: true, color, ...extra });
export const global = (name) => [{ binding_name: name, binding_type: "global" }];

/** 横に並べたボタン。first から順に番号を振る。template は「名前空間.部品の名前」。 */
export function row(name, template, first, count, [w, h], gap, [x, y], layer) {
    const controls = [];
    for (let i = 0; i < count; i++) {
        if (i > 0 && gap > 0) controls.push({ [`gap${i}`]: { type: "panel", size: [gap, h] } });
        controls.push({ [`b${first + i}@${template}`]: { collection_index: first + i } });
    }
    return { [name]: { type: "stack_panel", orientation: "horizontal", collection_name: "form_buttons", size: [w * count + gap * (count - 1), h], layer, ...at(x, y), controls } };
}

/** 窓の枠・閉じるボタン・上の2行・説明欄。 */
export function windowBase(infoY, { x = RIGHT, width = 160 } = {}) {
    return [
        { edge: flat([0.36, 0.42, 0.52], { size: ["100% + 2px", "100% + 2px"], layer: 0 }) },
        { back: flat([0.09, 0.1, 0.13], { size: ["100%", "100%"], layer: 1 }) },
        { "close_button@common.close_button": { $close_button_offset: [2, -2] } },
        { title: { type: "label", text: "#title_text", color: [1, 1, 1], layer: 3, size: [322, "default"], ...at(LEFT, 6), bindings: global("#title_text") } },
        { info: { type: "label", text: "#form_text", color: [1, 1, 1], layer: 3, size: [width, "default"], ...at(x, infoY), bindings: global("#form_text") } },
    ];
}

/** 7×7マスの地図。地形と数字・アイコン・枠の3枚を重ねる。部品は都市の地図の物(city_ui)。 */
export function mapRows({ base, content, frame }) {
    const controls = [];
    for (const [name, template, first, layer] of [["map", "city_ui.tile", base, 2], ["content", "city_ui.tile_content", content, 10], ["frame", "city_ui.tile_frame", frame, 16]]) {
        for (let r = 0; r < MAP; r++) controls.push(row(`${name}${r}`, template, first + r * MAP, MAP, [CELL, CELL], 0, [LEFT, TOP + r * CELL], layer));
    }
    return controls;
}

/** 文字だけの小さいボタンの設定。 */
export const small = (size) => ({
    $btn_size: size, $btn_color: [0.15, 0.18, 0.23], $btn_hover: [0.3, 0.36, 0.47],
    $icon_size: [0, 0], $icon_anchor: "left_middle", $icon_offset: [0, 0],
    $label_size: ["100%", "default"], $label_anchor: "center", $label_offset: [0, 0], $label_align: "center",
});

export const windowPanel = (namespace) => ({ type: "panel", size: ["100%", "100%"], controls: [{ [`window@${namespace}.window`]: {} }] });

/** 画面の定義を ui/ に書き出す。 */
export function writeUi(file, heading, doc) {
    const out = fileURLToPath(new URL(`../ui/${file}`, import.meta.url));
    fs.writeFileSync(out, `// ${heading}\n${JSON.stringify(doc, null, 4)}\n`);
    console.log(`書き出した: ${out}`);
}
