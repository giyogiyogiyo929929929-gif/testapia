// 都市の地図(scripts/cityView.js)と戦闘の予測(scripts/battleView.js)で使う絵を作る。
// 使い方: node testapia_ui/tools/gen_city_tiles.mjs → textures/ui/city/ に書き出す。絵を直すときは、PNGではなくここを直す。
//   <地形>_0 / _1 地形(2種類を交互に並べて、同じ絵の繰り返しに見えないようにする)
//   city / city_other 都市      f_* 重ねる枠と印(透明の部分がある)
//   textures/ui/battle/ bar_* 戦闘の予測のHPの棒。5%きざみで、番号は長さ(1〜20)
//   f_tool 選んだ施設・区域のボタンの枠。ボタンと同じ縦横の比にする(正方形の絵だと、上下が切れて出る)
import fs from "node:fs";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const N = 24;
const OUT = fileURLToPath(new URL("../textures/ui/city/", import.meta.url));

function png(pixels, W = N, H = N) {
    const chunk = (type, data) => {
        const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
        const out = Buffer.alloc(body.length + 8);
        out.writeUInt32BE(data.length, 0);
        body.copy(out, 4);
        out.writeUInt32BE(zlib.crc32(body), body.length + 4);
        return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(W, 0);
    head.writeUInt32BE(H, 4);
    head.set([8, 6, 0, 0, 0], 8);
    const raw = Buffer.alloc(H * (W * 4 + 1));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set(pixels[y * W + x], y * (W * 4 + 1) + 1 + x * 4);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** 描くための紙。色は [r,g,b] か [r,g,b,a]。 */
function sheet(seed) {
    let state = seed * 7919 + 17;
    const px = Array.from({ length: N * N }, () => [0, 0, 0, 0]);
    const s = {
        px,
        rnd: () => (state = (state * 16807) % 2147483647) / 2147483647,
        set(x, y, c) {
            if (x >= 0 && y >= 0 && x < N && y < N) px[y * N + x] = [c[0], c[1], c[2], c[3] ?? 255];
        },
        rect(x, y, w, h, c) {
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) s.set(x + i, y + j, c);
        },
        /** 下地。まだらに明暗を付ける。 */
        ground(c, spread = 7) {
            for (let y = 0; y < N; y += 2) for (let x = 0; x < N; x += 2) {
                const d = Math.round((s.rnd() - 0.5) * 2 * spread);
                s.rect(x, y, 2, 2, c.map((v) => Math.max(0, Math.min(255, v + d))));
            }
        },
        /** 三角形の山や木。上の頂点が (x, y)、高さ h。左を明るく、右を暗くする。 */
        peak(x, y, h, light, dark, slope = 1) {
            for (let j = 0; j < h; j++) {
                const w = Math.floor(j * slope);
                for (let i = -w; i <= w; i++) s.set(x + i, y + j, i <= 0 ? light : dark);
            }
        },
    };
    return s;
}

const TREE = [[58, 122, 52], [36, 88, 40]];
const JUNGLE = [[46, 140, 62], [20, 86, 44]];
const SNOW_TREE = [[196, 214, 220], [120, 150, 160]];
const spots = { 0: [[6, 2], [16, 4], [11, 9], [4, 12], [19, 13]], 1: [[9, 1], [19, 3], [4, 7], [14, 9], [8, 14], [20, 14]] };

function water(s, deep, light, v) {
    s.ground(deep, 5);
    for (const [x, y] of [[3, 5], [14, 9], [6, 15], [16, 19]]) {
        const sx = (x + v * 6) % 20;
        s.rect(sx, y, 5, 1, light);
        s.rect(sx + 2, y - 1, 2, 1, light);
    }
}

const TERRAIN = {
    grassland(s, v) {
        s.ground([104, 156, 70]);
        for (const [x, y] of spots[v]) { s.set(x, y + 3, [140, 190, 92]); s.set(x + 1, y + 2, [140, 190, 92]); s.set(x + 2, y + 3, [78, 126, 54]); }
    },
    forest(s, v) {
        s.ground([84, 134, 62]);
        for (const [x, y] of spots[v]) { s.rect(x, y + 7, 1, 2, [92, 64, 40]); s.peak(x, y, 7, ...TREE, 0.6); }
    },
    rainforest(s, v) {
        s.ground([52, 106, 52]);
        for (const [x, y] of [...spots[v], [13, 1], [1, 5]]) { s.rect(x - 2, y + 1, 5, 4, JUNGLE[0]); s.rect(x - 1, y, 3, 1, JUNGLE[0]); s.rect(x, y + 3, 3, 3, JUNGLE[1]); s.rect(x, y + 6, 1, 2, [84, 58, 38]); }
    },
    desert(s, v) {
        s.ground([222, 200, 140]);
        for (const [x, y] of [[2, 6], [12, 12], [4, 18]]) { const sx = x + v * 5; s.rect(sx, y, 7, 1, [196, 170, 110]); s.rect(sx + 2, y - 1, 4, 1, [240, 222, 168]); }
        if (v) { s.rect(18, 3, 2, 6, [70, 130, 60]); s.rect(16, 4, 1, 3, [70, 130, 60]); s.set(17, 6, [70, 130, 60]); }
    },
    cold(s, v) {
        s.ground([222, 232, 238], 5);
        for (const [x, y] of spots[v].slice(0, 3)) { s.rect(x, y + 7, 1, 1, [92, 74, 60]); s.peak(x, y, 7, ...SNOW_TREE, 0.6); }
    },
    mountain(s, v) {
        s.ground([112, 134, 84]);
        s.peak(9 + v * 5, 3, 17, [156, 152, 146], [104, 100, 98], 0.65);
        s.peak(9 + v * 5, 3, 5, [244, 246, 248], [198, 206, 214], 0.65);
        s.peak(18 - v * 13, 11, 9, [146, 142, 136], [98, 94, 92], 0.7);
    },
    mountainRange(s, v) {
        s.ground([84, 82, 84]);
        for (const [x, y, h] of [[5, 2, 18], [18, 1, 20], [12, 7, 15]]) {
            const sx = v ? 23 - x : x;
            s.peak(sx, y, h, [128, 124, 126], [70, 66, 72], 0.6);
            s.peak(sx, y, 6, [250, 252, 255], [200, 210, 222], 0.6);
        }
    },
    sea: (s, v) => water(s, [38, 86, 152], [84, 136, 196], v),
    lake: (s, v) => water(s, [58, 124, 184], [120, 178, 220], v),
    river: (s, v) => water(s, [66, 140, 200], [148, 204, 236], v),
    pond(s, v) {
        TERRAIN.grassland(s, v);
        for (let y = 5; y < 19; y++) for (let x = 3; x < 21; x++) {
            const d = ((x - 11.5) / 8.5) ** 2 + ((y - 11.5) / 6.5) ** 2;
            if (d < 1) s.set(x, y, d > 0.75 ? [150, 200, 226] : [72, 142, 198]);
        }
    },
};

function city(s, roof, roofDark) {
    s.ground([150, 138, 112], 5);
    const house = (x, y, w) => {
        s.rect(x, y + 3, w, 5, [226, 214, 188]);
        s.rect(x + Math.floor(w / 2), y + 5, 2, 3, [96, 68, 46]);
        for (let j = 0; j < 3; j++) s.rect(x - 1 + j, y + 2 - j, w + 2 - j * 2, 1, j === 0 ? roofDark : roof);
    };
    house(2, 3, 6);
    house(16, 3, 6);
    house(9, 1, 6);
    // 城壁
    s.rect(1, 12, 22, 2, [120, 116, 112]);
    for (let x = 1; x < 23; x += 3) s.rect(x, 11, 2, 1, [120, 116, 112]);
}

const box = (s, t, c, inset = 0) => {
    const w = N - inset * 2;
    s.rect(inset, inset, w, t, c);
    s.rect(inset, N - inset - t, w, t, c);
    s.rect(inset, inset, t, w, c);
    s.rect(N - inset - t, inset, t, w, c);
};
const FRAMES = {
    f_dark: (s) => s.rect(0, 0, N, N, [8, 10, 16, 165]),
    f_dim: (s) => s.rect(0, 0, N, N, [8, 10, 16, 95]),
    f_lit(s) { s.rect(0, 0, N, N, [90, 255, 140, 60]); box(s, 1, [120, 255, 160]); box(s, 1, [90, 255, 140, 120], 1); },
    f_best(s) { s.rect(0, 0, N, N, [255, 214, 80, 80]); box(s, 2, [255, 214, 70]); box(s, 1, [255, 240, 170, 170], 2); },
    f_pick(s) { s.rect(0, 0, N, N, [255, 255, 255, 60]); box(s, 2, [255, 255, 255]); },
    f_source(s) {
        s.rect(0, 0, N, N, [255, 200, 60, 40]);
        for (const [x, y] of [[0, 0], [N - 7, 0], [0, N - 2], [N - 7, N - 2]]) s.rect(x, y, 7, 2, [255, 190, 50]);
        for (const [x, y] of [[0, 0], [N - 2, 0], [0, N - 7], [N - 2, N - 7]]) s.rect(x, y, 2, 7, [255, 190, 50]);
    },
    // 戦闘の予測用: 攻撃できる敵、攻撃する自分のユニット、そのほかの味方
    f_enemy(s) { s.rect(0, 0, N, N, [255, 60, 50, 60]); box(s, 1, [255, 90, 80]); box(s, 1, [255, 60, 50, 120], 1); },
    f_self(s) { s.rect(0, 0, N, N, [80, 170, 255, 60]); box(s, 2, [110, 190, 255]); },
    f_ally(s) { box(s, 1, [90, 160, 230, 190]); },
    f_work(s) {
        s.rect(0, 0, 7, 8, [10, 14, 20, 190]);
        s.rect(2, 1, 3, 2, [255, 226, 180]);
        s.rect(1, 4, 5, 3, [96, 190, 255]);
    },
};

fs.mkdirSync(OUT, { recursive: true });
const save = (name, seed, draw) => {
    const s = sheet(seed);
    draw(s);
    fs.writeFileSync(`${OUT}${name}.png`, png(s.px));
};
let seed = 1;
for (const [name, draw] of Object.entries(TERRAIN)) for (const v of [0, 1]) save(`${name}_${v}`, seed++, (s) => draw(s, v));
save("city", seed++, (s) => city(s, [70, 130, 214], [44, 88, 160]));
save("city_other", seed++, (s) => city(s, [204, 82, 70], [146, 50, 46]));
for (const [name, draw] of Object.entries(FRAMES)) save(name, seed++, draw);
const [TW, TH] = [38, 28]; // gen_city_ui.mjs の TOOL と同じ大きさ
const toolFrame = Array.from({ length: TW * TH }, (_, i) => {
    const [x, y] = [i % TW, Math.floor(i / TW)];
    return Math.min(x, y, TW - 1 - x, TH - 1 - y) < 2 ? [255, 255, 255, 255] : [255, 255, 255, 40];
});
fs.writeFileSync(`${OUT}f_tool.png`, png(toolFrame, TW, TH));
const BATTLE = fileURLToPath(new URL("../textures/ui/battle/", import.meta.url));
fs.mkdirSync(BATTLE, { recursive: true });
const [BAR_W, BAR_H, BAR_STEPS] = [80, 3, 20]; // 縦横の比は gen_battle_ui.mjs の BAR とそろえる
const bar = (color, step) => png(Array.from({ length: BAR_W * BAR_H }, (_, i) => (i % BAR_W < (BAR_W / BAR_STEPS) * step ? [...color, 255] : [0, 0, 0, 0])), BAR_W, BAR_H);
fs.writeFileSync(`${BATTLE}bar_back.png`, bar([48, 52, 62], BAR_STEPS));
for (const [name, color] of Object.entries({ keep: [80, 200, 90], maybe: [240, 200, 60], lose: [200, 60, 50] })) {
    for (let step = 1; step <= BAR_STEPS; step++) fs.writeFileSync(`${BATTLE}bar_${name}_${step}.png`, bar(color, step));
}

console.log(`${fs.readdirSync(OUT).length}枚を書き出した: ${OUT}`);
