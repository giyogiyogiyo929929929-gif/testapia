"use strict";
/*
 * gen_warrior.js -- civ:warrior(戦士)のモデル一式ジェネレータ
 *
 * 生成物:
 *   models/entity/warrior.geo.json   ... 形状 + per-face UV
 *   textures/entity/warrior.png      ... 上記UVに合わせて手続き的に描いたアトラス
 *
 * 使い方:  node tools/gen_warrior.js       (このリソースパックのルートから)
 *
 * 設計方針(gen_tank.js と同じ):
 *   - マスの角寄りに立つ小さいモデル。縮小せずにそのままの大きさで作り、1テクセル =
 *     Minecraft のブロックの1ドットに揃える。細かい部品やノイズは足さない。
 *   - 見えない面は flat 指定。形をいじったら必ず再生成すること。
 *   - 塗りはモデル空間の座標を受け取る関数。
 *
 * 座標系: 16単位 = 1ブロック。正面は -Z 方向、底面 y=0 が接地面。
 *   高さ 31(約1.9ブロック。頭が大きい3頭身)。マスの中心の旗に当たらないよう、
 *   原点から 22 より遠くへ出さないこと。高さは 32 未満(名前の文字がその上に出る)。
 */

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const RP = path.resolve(__dirname, "..");

/* ============================ パレット ============================ */
const C = {
    skin:       [0xC0, 0x88, 0x5E],
    skinDark:   [0x8E, 0x5F, 0x40],
    eye:        [0xF0, 0xEA, 0xDC],
    pupil:      [0x2A, 0x20, 0x1A],
    tunic:      [0xB0, 0x38, 0x30], // 上衣の赤
    tunicDark:  [0x78, 0x24, 0x20],
    leather:    [0x70, 0x4C, 0x2E],
    bronze:     [0xD0, 0x9A, 0x46],
    bronzeDark: [0x8A, 0x62, 0x28],
    bronzeLight:[0xF0, 0xCE, 0x80],
    wood:       [0x8E, 0x6A, 0x3E],
    blade:      [0xC4, 0xC8, 0xC8],
    red:        [0xB4, 0x34, 0x28], // 国籍マーク(ほかのユニットと共通)
    white:      [0xE2, 0xDC, 0xCE],
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const jit = (c, n) => [clamp(c[0] + n, 0, 255), clamp(c[1] + n, 0, 255), clamp(c[2] + n, 0, 255)];
function hash(x, y, z) {
    const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
    return h - Math.floor(h);
}
const isSide = (f) => f === "east" || f === "west";
const grain = (p, n) => (hash(p.x, p.y, p.z) - 0.5) * n;
const WHITE = [255, 255, 255], BLACK = [0, 0, 0];

/** 面の向きの明暗と、上の縁の明かり・下の縁の影。小さくても部品の境目が読めるようにする。 */
function form(c, f, q) {
    if (f === "up") {
        c = mix(c, WHITE, 0.08);
        if (q.u === 0 || q.v === 0 || q.u === q.fw - 1 || q.v === q.fh - 1) c = mix(c, WHITE, 0.10);
        return c;
    }
    if (f === "down") return mix(c, BLACK, 0.40);
    if (q.fh > 2 && q.v === 0) c = mix(c, WHITE, 0.14);
    if (q.fh > 2 && q.v === q.fh - 1) c = mix(c, BLACK, 0.22);
    return c;
}
/** 単色の素材。縁の明暗とごく弱い粒だけを付ける。 */
const plain = (color, n = 8) => (f, p, q) => jit(form(color, f, q), grain(p, n));

/* ============================ マテリアル ============================ */
/* (face, p={x,y,z}(モデル空間), q={u,v,fw,fh,cube}) -> [r,g,b] */
const SHIELD = { x: 9, y: 11 };   // 盾の中心

const MAT = {
    skin: plain(C.skin),
    leather: plain(C.leather),
    bronze: plain(C.bronze),
    helmet: plain(C.bronze, 6),
    wood: plain(C.wood),
    crest: (f, p, q) => jit(form(((Math.floor(p.z) % 3) + 3) % 3 === 0 ? C.tunicDark : C.tunic, f, q), grain(p, 10)),
    blade: plain(C.blade, 6),
    tunic: plain(C.tunic),

    // 裾。いちばん下に白い縁取り
    hem: (f, p, q) => jit(form(p.y < 7 ? C.white : p.y > 9 ? C.leather : C.tunic, f, q), grain(p, 8)),

    // 胸甲。鱗の段を2ドットごとに刻む
    cuirass: (f, p, q) => {
        let c = form(C.bronze, f, q);
        if (f !== "up" && Math.floor(p.y) % 3 === 0) c = mix(c, C.bronzeDark, 0.55);
        return jit(c, grain(p, 8));
    },

    // 顔。目だけを大きく描く
    head: (f, p, q) => {
        let c = form(C.skin, f, q);
        const x = Math.abs(p.x);
        if (f === "north" && p.y > 19 && p.y < 21) {
            if (x > 1 && x < 2) c = C.eye;
            else if (x > 2 && x < 3) c = C.pupil;
        }
        if (f === "north" && p.y < 18) c = C.skinDark;
        return jit(c, grain(p, 6));
    },

    // 円盾。前面に国籍マーク、縁は青銅
    shield: (f, p, q) => {
        if (f !== "north") return jit(form(f === "south" ? C.wood : C.bronzeDark, f, q), grain(p, 6));
        const r = Math.hypot(p.x - SHIELD.x, p.y - SHIELD.y);
        return jit(r > 5.2 ? C.bronze : r > 3.9 ? C.red : r > 2.6 ? C.white : C.red, grain(p, 6));
    },
};

// flat 指定の面が参照する単色パッチ
const SWATCH = {
    skin: C.skinDark, leather: C.leather, bronze: C.bronzeDark, helmet: C.bronzeDark, wood: C.wood, crest: C.tunicDark,
    blade: C.blade, tunic: C.tunicDark, hem: C.tunicDark, cuirass: C.bronzeDark, head: C.skinDark, shield: C.wood,
};

/* ============================ モデル定義 ============================ */
const cubes = [];

function B(bone, x0, y0, z0, x1, y1, z1, mat, opts) {
    cubes.push(Object.assign({ bone, x0, y0, z0, x1, y1, z1, mat }, opts || {}));
}
/**
 * x>0 側の座標を渡すと、左右対称に2個置く。boneR は本人から見て右側。
 * 💡 Bedrock は x 軸が左右逆なので、正面(-Z)を向いたモデルの右側は x<0 になる。
 */
function LR(boneR, boneL, x0, y0, z0, x1, y1, z1, mat, opts) {
    B(boneL, x0, y0, z0, x1, y1, z1, mat, opts);
    const o = Object.assign({}, opts || {});
    // 左右で「内側/外側」が入れ替わるので、east/west の flat 指定も入れ替える
    if (o.flat) o.flat = o.flat.map((f) => (f === "east" ? "west" : f === "west" ? "east" : f));
    B(boneR, -x1, y0, z0, -x0, y1, z1, mat, o);
}
const BM = (bone, ...rest) => LR(bone, bone, ...rest);
const D = ["down"];   // 接地面など、どの角度からも見えない面

/* ---- 脚。草鞋と脛当て ---- */
LR("leg_r", "leg_l", 1, 0, -4, 5, 2, 3, "leather", { flat: D });
LR("leg_r", "leg_l", 1, 2, -3, 5, 7, 2, "bronze", { flat: D });

/* ---- 胴 ---- */
B("body", -6, 6, -4, 6, 11, 4, "hem");
B("body", -5, 11, -3, 5, 17, 3, "cuirass", { flat: ["down", "up"] });

/* ---- 頭と兜。目のまわりだけを空ける ---- */
B("head", -5, 17, -5, 5, 23, 4, "head", { flat: ["up"] });
B("head", -6, 22, -6, 6, 27, 5, "helmet");
BM("head", 4, 17, -6, 6, 22, 5, "helmet");              // 頬当て
B("head", -4, 17, 4, 4, 22, 5, "helmet");               // 首の後ろ
B("head", -1, 18, -6, 1, 22, -5, "helmet");             // 鼻当て
B("crest", -1, 27, -7, 1, 31, 6, "crest");              // 冠毛(前後に長い)
B("crest", -1, 19, 5, 1, 27, 8, "crest");               // 後ろへ垂れる房

/* ---- 腕。拳は前へ出して、槍と盾を握る ---- */
LR("arm_r", "arm_l", 5, 13, -3, 9, 18, 3, "tunic");
LR("arm_r", "arm_l", 5, 9, -2, 9, 13, 2, "skin", { flat: ["up"] });
LR("arm_r", "arm_l", 6, 9, -6, 10, 12, -2, "skin", { flat: ["south"] });

/* ---- 槍(右手。石突きを地面に突いている) ---- */
B("spear", -9, 0, -5, -7, 24, -3, "wood", { flat: D });
B("spear", -10, 24, -5, -6, 28, -3, "blade");
B("spear", -9, 28, -5, -7, 31, -3, "blade", { flat: D });

/* ---- 円盾(左手の前) ---- */
B("shield", 5, 5, -8, 13, 7, -6, "shield");
B("shield", 3, 7, -8, 15, 15, -6, "shield");
B("shield", 5, 15, -8, 13, 17, -6, "shield");
B("shield", 8, 10, -9, 10, 12, -8, "bronze", { flat: ["south"] });

/* ボーン階層 (name, parent, pivot)。アニメーションはこの軸で回す。 */
const BONES = [
    ["root", null, [0, 0, 0]],
    ["body", "root", [0, 7, 0]],
    ["head", "body", [0, 17, 0]],
    ["crest", "head", [0, 27, 0]],
    ["arm_r", "body", [-7, 17, 0]],
    ["arm_l", "body", [7, 17, 0]],
    ["spear", "arm_r", [-8, 10, -4]],
    ["shield", "arm_l", [9, 11, -6]],
    ["leg_r", "root", [-3, 7, 0]],
    ["leg_l", "root", [3, 7, 0]],
];

/* ============================ 面の定義とUVパッキング ============================ */
const FACES = ["north", "east", "south", "west", "up", "down"];

function faceInfo(cb, face) {
    const { x0, y0, z0, x1, y1, z1 } = cb;
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    switch (face) {
        case "north": return { fw: w, fh: h, at: (u, v) => ({ x: x1 - u - 0.5, y: y1 - v - 0.5, z: z0 + 0.5 }) };
        case "south": return { fw: w, fh: h, at: (u, v) => ({ x: x0 + u + 0.5, y: y1 - v - 0.5, z: z1 - 0.5 }) };
        case "east":  return { fw: d, fh: h, at: (u, v) => ({ x: x1 - 0.5, y: y1 - v - 0.5, z: z1 - u - 0.5 }) };
        case "west":  return { fw: d, fh: h, at: (u, v) => ({ x: x0 + 0.5, y: y1 - v - 0.5, z: z0 + u + 0.5 }) };
        case "up":    return { fw: w, fh: d, at: (u, v) => ({ x: x0 + u + 0.5, y: y1 - 0.5, z: z0 + v + 0.5 }) };
        case "down":  return { fw: w, fh: d, at: (u, v) => ({ x: x0 + u + 0.5, y: y0 + 0.5, z: z1 - v - 0.5 }) };
    }
}

/**
 * 上の面の決め方(east = x が大きい側)を、Bedrock の geo の決まりに直す。
 * 💡 Bedrock は x 軸が左右逆なので、geo の "east" は x が小さい側の面になる。絵の向きも
 *    側面は左右、上下面は前後が逆なので、uv_size を負にして裏返す。ここを通さないと、
 *    外側に描いた絵が内側に付く(戦車の履帯が真っ黒になる)。
 */
function toBedrockUv(face, x, y, w, h) {
    const name = face === "east" ? "west" : face === "west" ? "east" : face;
    if (face === "up" || face === "down") return [name, { uv: [x, y + h], uv_size: [w, -h] }];
    return [name, { uv: [x + w, y], uv_size: [-w, h] }];
}

const rects = [];
const swatches = new Map();
for (const cb of cubes) {
    if (cb.x1 <= cb.x0 || cb.y1 <= cb.y0 || cb.z1 <= cb.z0) throw new Error("空のキューブ: " + JSON.stringify(cb));
    for (const k of ["x0", "y0", "z0", "x1", "y1", "z1"]) {
        if (!Number.isInteger(cb[k])) throw new Error("整数でない座標: " + JSON.stringify(cb));
    }
    cb.uv = {};
    const flat = new Set(cb.flat || []);
    for (const face of FACES) {
        if (flat.has(face)) {
            if (!swatches.has(cb.mat)) {
                const r = { w: 8, h: 8, swatch: cb.mat };
                swatches.set(cb.mat, r);
                rects.push(r);
            }
            cb.uv[face] = { swatchOf: cb.mat };
            continue;
        }
        const fi = faceInfo(cb, face);
        const r = { w: fi.fw, h: fi.fh, cube: cb, face, fi };
        rects.push(r);
        cb.uv[face] = r;
    }
}

/** 棚詰め。指定幅で詰めたときの高さを返す(rect に x,y を書き込む) */
function shelfPack(list, W, pad) {
    let x = pad, y = pad, rowH = 0;
    for (const r of list) {
        if (x + r.w + pad > W) { x = pad; y += rowH + pad; rowH = 0; }
        if (r.w + pad * 2 > W) return Infinity;
        r.x = x; r.y = y;
        x += r.w + pad;
        if (r.h > rowH) rowH = r.h;
    }
    return y + rowH + pad;
}

const order = rects.slice().sort((a, b) => b.h - a.h || b.w - a.w);
let TW = 0, TH = 0, best = Infinity;
for (const W of [64, 128, 256, 512]) {
    const H = shelfPack(order, W, 1);
    if (!isFinite(H) || H > 1024) continue;
    const score = W * H * (1 + 0.12 * Math.abs(Math.log2(W / Math.max(1, H))));
    if (score < best) { best = score; TW = W; TH = H; }
}
if (!TW) throw new Error("アトラスに収まらない");
shelfPack(order, TW, 1);
TH = Math.ceil(TH / 16) * 16;

/* ============================ 描画 ============================ */
const px = Buffer.alloc(TW * TH * 4);
for (let i = 0; i < TW * TH; i++) { px[i * 4] = 26; px[i * 4 + 1] = 27; px[i * 4 + 2] = 30; px[i * 4 + 3] = 255; }
function put(x, y, c) {
    if (x < 0 || y < 0 || x >= TW || y >= TH) return;
    const i = (y * TW + x) * 4;
    px[i] = Math.round(c[0]); px[i + 1] = Math.round(c[1]); px[i + 2] = Math.round(c[2]); px[i + 3] = 255;
}
for (const r of rects) {
    if (r.swatch) {
        const c = SWATCH[r.swatch];
        if (!c) throw new Error("SWATCH 未定義: " + r.swatch);
        for (let v = 0; v < r.h; v++) for (let u = 0; u < r.w; u++) put(r.x + u, r.y + v, c);
        continue;
    }
    const fn = MAT[r.cube.mat];
    if (!fn) throw new Error("未定義のマテリアル: " + r.cube.mat);
    for (let v = 0; v < r.h; v++) {
        for (let u = 0; u < r.w; u++) {
            const p = r.fi.at(u, v);
            put(r.x + u, r.y + v, fn(r.face, p, { u, v, fw: r.w, fh: r.h, cube: r.cube }));
        }
    }
}

/* ============================ PNG 書き出し ============================ */
const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
function crc32(buf) { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc(TH * (1 + TW * 4));
for (let y = 0; y < TH; y++) {
    raw[y * (1 + TW * 4)] = 0;
    px.copy(raw, y * (1 + TW * 4) + 1, y * TW * 4, (y + 1) * TW * 4);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(TW, 0); ihdr.writeUInt32BE(TH, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
]);

/* ============================ geo 書き出し ============================ */
const byBone = new Map();
for (const cb of cubes) {
    if (!byBone.has(cb.bone)) byBone.set(cb.bone, []);
    byBone.get(cb.bone).push(cb);
}
const bones = BONES.map(([name, parent, pivot]) => {
    const b = { name, pivot };
    if (parent) b.parent = parent;
    const list = byBone.get(name);
    if (list) {
        b.cubes = list.map((cb) => {
            const uv = {};
            for (const face of FACES) {
                const r = cb.uv[face];
                if (r.swatchOf) {
                    const s = swatches.get(r.swatchOf);
                    const [name, rect] = toBedrockUv(face, s.x + 2, s.y + 2, 4, 4);
                    uv[name] = rect;
                } else {
                    const [name, rect] = toBedrockUv(face, r.x, r.y, r.w, r.h);
                    uv[name] = rect;
                }
            }
            return { origin: [cb.x0, cb.y0, cb.z0], size: [cb.x1 - cb.x0, cb.y1 - cb.y0, cb.z1 - cb.z0], uv };
        });
    }
    return b;
});
for (const bone of byBone.keys()) if (!BONES.some(([n]) => n === bone)) throw new Error("階層に無いボーン: " + bone);

const geo = {
    format_version: "1.16.0",
    "minecraft:geometry": [{
        description: {
            identifier: "geometry.civ.warrior",
            texture_width: TW,
            texture_height: TH,
            visible_bounds_width: 4,
            visible_bounds_height: 2.5,
            visible_bounds_offset: [0, 1, 0],
        },
        bones,
    }],
};

fs.writeFileSync(path.join(RP, "models/entity/warrior.geo.json"), JSON.stringify(geo, null, 2) + "\n");
fs.writeFileSync(path.join(RP, "textures/entity/warrior.png"), png);
console.log(`cubes=${cubes.length} faces=${rects.length} atlas=${TW}x${TH} png=${png.length}B`);
