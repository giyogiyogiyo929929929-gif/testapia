// 指揮棒(scripts/unitBaton.js)で、動けるマスの地面に敷く光る四角(textures/particle/tile_glow.png)を書き出す。
// 使い方: node testapia_ui/tools/gen_tile_glow.mjs → 色は白で描き、ゲーム側で付ける。
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { png } from "./png.mjs";

const SIZE = 64;
const BORDER = 4;
const pixels = Array.from({ length: SIZE * SIZE }, (_, i) => {
    const x = i % SIZE;
    const y = Math.floor(i / SIZE);
    const edge = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y);
    return [255, 255, 255, edge < BORDER ? 235 : 80]; // 縁は濃く、中は地面が透けて見える
});
fs.writeFileSync(fileURLToPath(new URL("../textures/particle/tile_glow.png", import.meta.url)), png(pixels, SIZE, SIZE));
