"use strict";
/*
 * gen_tank.js -- civ:tank のモデル一式ジェネレータ
 *
 * 生成物:
 *   models/entity/tank.geo.json   ... 形状 + per-face UV
 *   textures/entity/tank.png      ... 上記UVに合わせて手続き的に描いたアトラス
 *
 * 使い方:  node tools/gen_tank.js       (このリソースパックのルートから)
 *
 * 設計方針:
 *   - マスの角寄りに立つ小さいモデル(scripts/unitModels.js の LAND_UNIT_OFFSET)。縮小せずに
 *     そのままの大きさで作り、1テクセル = Minecraft のブロックの1ドットに揃える。
 *   - 遠くから見分けられるように、車体を短く、砲塔・砲身・転輪を大きくしてある。
 *     細かい部品やノイズは足さない(この大きさでは潰れて汚れに見える)。
 *   - UV は per-face UV。形をいじったら必ず再生成すること。見えない面は flat 指定。
 *   - 塗りはモデル空間の座標を受け取る関数で、左右対称(|x| 依存)の模様だけを使う。
 *
 * 座標系: 16単位 = 1ブロック。砲身は -Z 方向。底面 y=0 が接地面。
 *   全長 z=-21..15(2.25ブロック)、車幅 x=±12(1.5ブロック)、砲塔の上まで 24(1.5ブロック)、
 *   アンテナ込みで 30。マスの中心の旗に当たらないよう、z は -22 より前へ出さないこと。
 */

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const RP = path.resolve(__dirname, "..");

/* ============================ パレット ============================ */
const C = {
    green:      [0x66, 0x74, 0x42], // 迷彩の基調
    greenLight: [0x82, 0x91, 0x58], // 上の縁の明かり
    greenDark:  [0x3F, 0x4A, 0x2A],
    brown:      [0x7A, 0x5C, 0x38], // 迷彩の茶
    black:      [0x26, 0x28, 0x25],
    steel:      [0x5A, 0x60, 0x64],
    steelDark:  [0x2E, 0x31, 0x34],
    steelLight: [0x8C, 0x94, 0x9A],
    rubber:     [0x1C, 0x1D, 0x1F],
    mud:        [0x6A, 0x56, 0x3A],
    rust:       [0x7E, 0x50, 0x30],
    red:        [0xB4, 0x34, 0x28],
    white:      [0xE2, 0xDC, 0xCE],
    lamp:       [0xF2, 0xE2, 0x9A],
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const jit = (c, n) => [clamp(c[0] + n, 0, 255), clamp(c[1] + n, 0, 255), clamp(c[2] + n, 0, 255)];
function hash(x, y, z) {
    const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
    return h - Math.floor(h);
}
const smooth = (t) => t * t * (3 - 2 * t);
/** 格子サイズ s の値ノイズ。迷彩のまだら模様用。 */
function vnoise(x, y, z, s) {
    const fx = x / s, fy = y / s, fz = z / s;
    const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
    const tx = smooth(fx - ix), ty = smooth(fy - iy), tz = smooth(fz - iz);
    let v = 0;
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) {
        v += (i ? tx : 1 - tx) * (j ? ty : 1 - ty) * (k ? tz : 1 - tz) * hash(ix + i, iy + j, iz + k);
    }
    return v;
}
const isSide = (f) => f === "east" || f === "west";
const grain = (p, n) => (hash(p.x, p.y, p.z) - 0.5) * n;

/** 面の向きの明暗と、上の縁の明かり・下の縁の影。小さくても部品の境目が読めるようにする。 */
function form(c, f, q) {
    if (f === "up") {
        c = mix(c, C.white, 0.10);
        if (q.u === 0 || q.v === 0 || q.u === q.fw - 1 || q.v === q.fh - 1) c = mix(c, C.greenLight, 0.45);
        return c;
    }
    if (f === "down") return mix(c, C.black, 0.45);
    if (q.fh > 2 && q.v === 0) c = mix(c, C.greenLight, 0.40);
    if (q.fh > 2 && q.v === q.fh - 1) c = mix(c, C.black, 0.35);
    return c;
}

/* ============================ マテリアル ============================ */
/* (face, p={x,y,z}(モデル空間), q={u,v,fw,fh,cube}) -> [r,g,b] */

/** 2色の迷彩。まだらを大きく取り、縮んで見えても模様として残るようにする。 */
function camo(p) {
    return vnoise(Math.abs(p.x) + 3, p.y * 0.8, p.z + 9, 8) > 0.56 ? C.brown : C.green;
}

const WHEELS = [-8.5, 0, 8.5];
const WHEEL_Y = 4.5;

const MAT = {
    armor: (f, p, q) => jit(form(camo(p), f, q), grain(p, 8)),

    // 砲塔。側面に国籍マーク(ほかのユニットと同じ赤/白の同心円)
    turret: (f, p, q) => {
        let c = form(camo(p), f, q);
        if (isSide(f) && Math.abs(p.x) > 7) {
            const r = Math.hypot(p.z, p.y - 17);
            if (r < 1.2) c = C.red;
            else if (r < 2.2) c = C.white;
            else if (r < 3.1) c = C.red;
        }
        return jit(c, grain(p, 8));
    },

    // 履帯。側面に大きい転輪を3つ、まわりに履板の刻みを描く
    track: (f, p, q) => {
        const notch = ((Math.floor(isSide(f) || f === "up" || f === "down" ? p.z : p.y) % 3) + 3) % 3 === 0;
        let c = notch ? C.black : mix(C.steelDark, C.steel, 0.45);
        if (isSide(f)) {
            if (p.y > 1 && p.y < 8 && Math.abs(p.z) < 12) c = C.black;
            for (const wz of WHEELS) {
                const r = Math.hypot(p.z - wz, p.y - WHEEL_Y);
                if (r >= 3.7) continue;
                c = r < 1 ? C.steelLight : r < 2.8 ? mix(C.green, C.greenLight, p.y > WHEEL_Y ? 0.45 : 0) : C.rubber;
            }
        }
        if (p.y < 2) c = mix(c, C.mud, 0.35);
        return jit(c, grain(p, 8));
    },

    // 泥よけ。履帯との境目がはっきり出るように、縁を明るくする
    fender: (f, p, q) => jit(f === "up" ? form(camo(p), f, q) : mix(C.green, C.greenLight, 0.35), grain(p, 8)),

    // 砲身・防盾
    gun: (f, p, q) => {
        let c = mix(C.steel, C.greenDark, 0.40);
        if (f === "up") c = mix(c, C.steelLight, 0.35);
        else if (f === "down") c = mix(c, C.black, 0.40);
        else if (isSide(f) && q.v === 0) c = mix(c, C.steelLight, 0.25);
        return jit(c, grain(p, 6));
    },

    // 砲口。前面に丸い穴
    muzzle: (f, p, q) => {
        if (f === "north") {
            const r = Math.hypot(p.x, p.y - 17);
            return jit(r < 2.2 ? C.black : r < 2.6 ? C.steel : C.steelDark, grain(p, 5));
        }
        return jit(mix(MAT.gun(f, p, q), C.steelDark, 0.45), 0);
    },

    // 機関室のグリル
    grille: (f, p, q) => {
        if (f !== "up") return jit(C.greenDark, grain(p, 6));
        return jit(q.v % 2 ? C.steel : C.black, grain(p, 5));
    },

    hatch: (f, p, q) => {
        let c = form(mix(C.green, C.steel, 0.35), f, q);
        if (f === "up" && Math.hypot(q.u + 0.5 - q.fw / 2, q.v + 0.5 - q.fh / 2) < 1) c = C.steelDark;
        if (f === "north" && q.v === 0) c = [0x86, 0xB4, 0xC4]; // のぞき窓
        return jit(c, grain(p, 6));
    },

    lamp: (f, p, q) => {
        if (f === "north") return jit(q.u > 0 && q.u < q.fw - 1 ? C.lamp : C.steelDark, grain(p, 5));
        return jit(mix(C.steel, C.greenDark, 0.4), grain(p, 6));
    },

    rust: (f, p, q) => jit(f === "south" && q.u > 0 && q.u < q.fw - 1 && q.v > 0 && q.v < q.fh - 1 ? C.black : C.rust, grain(p, 10)),

    steel: (f, p, q) => jit(f === "up" ? C.steelLight : C.steel, grain(p, 6)),
};

// flat 指定の面が参照する単色パッチ
const SWATCH = {
    armor: C.greenDark, turret: C.greenDark, track: C.steelDark, fender: C.greenDark, gun: C.steelDark,
    muzzle: C.steelDark, grille: C.greenDark, hatch: C.greenDark, lamp: C.steelDark, rust: C.steelDark, steel: C.steelDark,
};

/* ============================ モデル定義 ============================ */
const cubes = [];

function B(bone, x0, y0, z0, x1, y1, z1, mat, opts) {
    cubes.push(Object.assign({ bone, x0, y0, z0, x1, y1, z1, mat }, opts || {}));
}
/** x>0 側を渡すと左右対称に2個置く。 */
function BM(bone, x0, y0, z0, x1, y1, z1, mat, opts) {
    B(bone, x0, y0, z0, x1, y1, z1, mat, opts);
    const o = Object.assign({}, opts || {});
    // 左右で「内側/外側」が入れ替わるので、east/west の flat 指定も入れ替える
    if (o.flat) o.flat = o.flat.map((f) => (f === "east" ? "west" : f === "west" ? "east" : f));
    B(bone, -x1, y0, z0, -x0, y1, z1, mat, o);
}
const D = ["down"];

/* ---- 履帯。3段の帯を重ねて、前後の角を落とす(帯どうしは重ねない) ---- */
BM("hull", 6, 0, -10, 11, 2, 10, "track", { flat: ["down", "up", "west"] });
BM("hull", 6, 2, -13, 11, 7, 13, "track", { flat: ["west"] });
BM("hull", 6, 7, -12, 11, 9, 12, "track", { flat: ["down", "up", "west"] });

/* ---- 車体 ---- */
B("hull", -6, 3, -12, 6, 9, 12, "armor", { flat: ["down", "up", "east", "west"] });
B("hull", -6, 4, -14, 6, 9, -12, "armor", { flat: ["south", "up"] });
B("hull", -12, 9, -14, 12, 10, 14, "fender");
B("hull", -9, 10, -11, 9, 13, 12, "armor", { flat: D });
B("hull", -7, 10, -13, 7, 12, -11, "armor", { flat: ["down", "south"] });
BM("hull", 8, 10, -13, 11, 13, -11, "lamp", { flat: D });
B("hull", -6, 13, 6, 6, 14, 11, "grille", { flat: D });
BM("hull", 4, 10, 12, 8, 13, 15, "rust", { flat: ["north"] });

/* ---- 砲塔 ---- */
B("turret", -6, 13, -5, 6, 14, 5, "steel", { flat: ["down", "up"] });
B("turret", -8, 14, -6, 8, 20, 6, "turret");
B("turret", -6, 15, -8, 6, 20, -6, "turret", { flat: ["south"] });
B("turret", -6, 15, 6, 6, 20, 10, "turret", { flat: ["north"] });
B("turret", -6, 20, -5, 6, 21, 7, "turret", { flat: D });
B("turret", 0, 21, -2, 5, 24, 3, "hatch", { flat: D });
B("turret", -5, 21, -2, -1, 22, 2, "hatch", { flat: D });
B("turret", -5, 21, 5, -4, 30, 6, "steel", { flat: D });       // アンテナ
B("mg", 2, 24, -5, 3, 25, 1, "steel", { flat: D });

/* ---- 主砲(防盾 + 太い砲身 + 砲口) ---- */
B("gun", -4, 14, -10, 4, 20, -8, "gun", { flat: ["south"] });
B("gun", -2, 15, -18, 2, 19, -10, "gun", { flat: ["north", "south"] });
B("gun", -3, 14, -21, 3, 20, -18, "muzzle");

/* ボーン階層 (name, parent, pivot)。旋回・俯仰させたくなったらここを軸に回す。 */
const BONES = [
    ["root", null, [0, 0, 0]],
    ["hull", "root", [0, 0, 0]],
    ["turret", "hull", [0, 13, 0]],    // 砲塔旋回軸
    ["gun", "turret", [0, 17, -8]],    // 砲の俯仰軸
    ["mg", "turret", [2.5, 24, 0]],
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
            identifier: "geometry.civ.tank",
            texture_width: TW,
            texture_height: TH,
            visible_bounds_width: 4,
            visible_bounds_height: 2.5,
            visible_bounds_offset: [0, 1, 0],
        },
        bones,
    }],
};

fs.writeFileSync(path.join(RP, "models/entity/tank.geo.json"), JSON.stringify(geo, null, 2) + "\n");
fs.writeFileSync(path.join(RP, "textures/entity/tank.png"), png);
console.log(`cubes=${cubes.length} faces=${rects.length} atlas=${TW}x${TH} png=${png.length}B`);
