// 勝利レースの画面(ui/race_server_form.json)と、その棒や印の絵(textures/ui/race/)を書き出す。
// 使い方: node testapia_ui/tools/gen_race_ui.mjs → 直すときは、JSONやPNGではなくここを直す。
// 番号は scripts/raceView.js の SLOTS とそろえること。
//   0〜87  国の行(8行)。1行は 地の色・国の色・名前・棒の下地・研究の分・人口の分・都市の分・得点・宇宙の印・宇宙の文字・宗教 の11枚
//   88〜90 見出し(得点・宇宙・宗教)      91 次へ   92 戻る
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { png } from "./png.mjs";
import { at, row, small, windowBase, windowPanel, writeUi } from "./map_ui_parts.mjs";

const ROWS = 8;
const ROW_TOP = 42;
const ROW_HEIGHT = 14;
const HEAD_TOP = 30;
const PARTS = 11;
const SLOT = { head: ROWS * PARTS, next: ROWS * PARTS + 3, back: ROWS * PARTS + 4 };
const X = { name: 20, bar: 85, score: 209, space: 238, faith: 288 };
const BAR = [120, 6];
const BAR_STEPS = 24;
const PIPS = [34, 8];
const STRIP = [336, 14];

// 1行の部品: [名前, 部品, 大きさ, 横の位置, 行の中での縦の位置, 重なる順]
const CELLS = [
    ["strip", "strip", STRIP, 8, 0, 2],
    ["color", "swatch", [8, 8], 10, 3, 4],
    ["name", "name", [63, 10], X.name, 2, 4],
    ...[0, 1, 2, 3].map((k) => [`bar${k}`, "bar", BAR, X.bar, 4, 4 + k * 4]),
    ["score", "score", [26, 10], X.score, 2, 4],
    ["pips", "pips", PIPS, X.space, 3, 4],
    ["space", "space", [48, 10], X.space, 2, 4],
    ["faith", "faith", [54, 10], X.faith, 2, 4],
];

const controls = windowBase(ROW_TOP + ROWS * ROW_HEIGHT + 4, { x: 8, width: 292 });
[["head_score", [150, 10], X.bar], ["head_space", [48, 10], X.space], ["head_faith", [54, 10], X.faith]].forEach(([name, size, x], i) => {
    controls.push(row(name, `race_ui.${name}`, SLOT.head + i, 1, size, 0, [x, HEAD_TOP], 4));
});
for (let r = 0; r < ROWS; r++) {
    CELLS.forEach(([name, template, size, x, y, layer], i) => {
        controls.push(row(`${name}_${r}`, `race_ui.${template}`, r * PARTS + i, 1, size, 0, [x, ROW_TOP + r * ROW_HEIGHT + y], layer));
    });
}
controls.push(row("next", "race_ui.next_button", SLOT.next, 1, [40, 18], 0, [304, 162], 4));
controls.push(row("leave", "race_ui.back_button", SLOT.back, 1, [40, 18], 0, [304, 182], 4));

// 押せない文字と絵。
const text = (size) => ({ type: "panel", size, layer: 1, controls: [{ "text@home_ui.label": { $label_size: [size[0], "default"], $label_anchor: "left_middle", $label_offset: [0, 0], $label_align: "left" } }] });
const image = (size) => ({ type: "panel", size, layer: 1, controls: [{ "image@home_ui.icon": { keep_ratio: false, fill: true, $icon_size: size, $icon_anchor: "top_left", $icon_offset: [0, 0] } }] });

writeUi("race_server_form.json", "勝利レースの画面(仕様書 docs/spec/18-ui.md の「勝利レース」)。tools/gen_race_ui.mjs が書き出すので、手で直さないこと。", {
    namespace: "race_ui",
    race_panel: windowPanel("race_ui"),
    window: { type: "panel", size: [352, 208], controls },
    strip: image(STRIP),
    swatch: image([8, 8]),
    name: text([63, 10]),
    bar: image(BAR),
    score: text([26, 10]),
    pips: image(PIPS),
    space: text([48, 10]),
    faith: text([54, 10]),
    head_score: text([150, 10]),
    head_space: text([48, 10]),
    head_faith: text([54, 10]),
    "next_button@home_ui.button_base": small([40, 18]),
    "back_button@home_ui.button_base": small([40, 18]),
});

// 絵。縦横の比は、出す場所の大きさとそろえる(違うと端が切れる)。
const OUT = fileURLToPath(new URL("../textures/ui/race/", import.meta.url));
fs.mkdirSync(OUT, { recursive: true });
const draw = (name, [w, h], color) => fs.writeFileSync(`${OUT}${name}.png`, png(Array.from({ length: w * h }, (_, i) => color(i % w, Math.floor(i / w))), w, h));
const CLEAR = [0, 0, 0, 0];
draw("strip", STRIP, () => [62, 78, 104, 150]);
draw("bar_back", BAR, () => [48, 52, 62, 255]);
for (const [name, color] of Object.entries({ city: [240, 170, 50, 255], people: [80, 200, 90, 255], study: [190, 110, 230, 255] })) {
    for (let step = 1; step <= BAR_STEPS; step++) draw(`bar_${name}_${step}`, BAR, (x) => (x < (BAR[0] / BAR_STEPS) * step ? color : CLEAR));
}
// 宇宙計画の3つの印。pips_<完成した数>。作っている途中の物があれば、後ろに w が付いて次の印が半分だけ光る。
const pips = (done, working) => (x, y) => {
    const n = Math.floor(x / 12);
    if (x % 12 >= 10) return CLEAR;
    if (n < done) return [90, 210, 255, 255];
    if (n === done && working && x % 12 < 5) return [60, 130, 165, 255];
    return y === 0 || y === PIPS[1] - 1 || x % 12 === 0 || x % 12 === 9 ? [90, 98, 114, 255] : [48, 52, 62, 255];
};
for (let done = 0; done <= 3; done++) {
    draw(`pips_${done}`, PIPS, pips(done, false));
    if (done < 3) draw(`pips_${done}w`, PIPS, pips(done, true));
}
console.log(`${fs.readdirSync(OUT).length}枚を書き出した: ${OUT}`);
