"use strict";
/*
 * gen_machine_gunner.js -- civ:machine_gunner(機関銃兵)のモデル一式ジェネレータ
 *
 * 生成物:
 *   models/entity/machine_gunner.geo.json   ... 形状 + per-face UV
 *   textures/entity/machine_gunner.png      ... 上記UVに合わせて手続き的に描いたアトラス
 *
 * 使い方:  node tools/gen_machine_gunner.js       (このリソースパックのルートから)
 *
 * 設計方針(gen_tank.js と同じ):
 *   - マスの角寄りに立つ小さいモデル。縮小せずにそのままの大きさで作り、1テクセル =
 *     Minecraft のブロックの1ドットに揃える。細かい部品やノイズは足さない。
 *   - 見えない面は flat 指定。形をいじったら必ず再生成すること。
 *   - 塗りはモデル空間の座標を受け取る関数。
 *
 * 座標系: 16単位 = 1ブロック。正面は -Z 方向、底面 y=0 が接地面。
 *   高さ 28(1.75ブロック。頭が大きい3頭身)、銃口まで z=-22。マスの中心の旗に当たらないよう、
 *   これより前へ出さないこと。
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
    olive:      [0x6B, 0x75, 0x4A], // 野戦服
    oliveDark:  [0x46, 0x4E, 0x30],
    khaki:      [0xA2, 0x96, 0x68], // ゲートル・背嚢
    khakiDark:  [0x74, 0x6A, 0x46],
    helmet:     [0x5A, 0x62, 0x58],
    leather:    [0x5C, 0x3E, 0x28],
    steel:      [0x5A, 0x60, 0x64],
    gun:        [0x3A, 0x3E, 0x42],
    gunDark:    [0x20, 0x22, 0x25],
    brass:      [0xD0, 0xA2, 0x4C],
    brassDark:  [0x86, 0x64, 0x2C],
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
const MAT = {
    boot: plain(C.leather),
    helmet: plain(C.helmet, 6),
    glove: plain(C.leather),
    steel: plain(C.steel, 6),
    gun: plain(C.gun, 6),
    can: (f, p, q) => jit(form(f === "up" || q.v === 1 ? C.olive : C.oliveDark, f, q), grain(p, 6)),

    // ゲートル。巻いた布の段
    puttee: (f, p, q) => jit(form(Math.floor(p.y) % 2 ? C.khaki : C.khakiDark, f, q), grain(p, 6)),

    // 上衣。胸の左右に国籍章
    tunic: (f, p, q) => {
        let c = form(C.olive, f, q);
        if (f === "north" && Math.abs(p.x) > 3 && Math.abs(p.x) < 5) {
            if (p.y > 15 && p.y < 16) c = C.red;
            if (p.y > 14 && p.y < 15) c = C.white;
        }
        return jit(c, grain(p, 8));
    },
    belt: plain(C.leather, 6),

    // 背嚢。上に丸めた毛布
    pack: (f, p, q) => jit(form(p.y > 15 ? C.khakiDark : C.khaki, f, q), grain(p, 8)),

    head: (f, p, q) => {
        let c = form(C.skin, f, q);
        const x = Math.abs(p.x);
        if (f === "north" && p.y > 19 && p.y < 21) {
            if (x > 1 && x < 2) c = C.eye;
            else if (x > 2 && x < 3) c = C.pupil;
        }
        if (x > 4 && p.z < 0 && p.z > -2) c = C.leather;   // 顎紐
        if (f === "north" && p.y < 18) c = C.skinDark;
        return jit(c, grain(p, 6));
    },

    // 水冷ジャケット。放熱の穴を並べる
    jacket: (f, p, q) => {
        let c = form(C.steel, f, q);
        if (f !== "north" && f !== "south" && ((Math.floor(p.z) % 2) + 2) % 2 === 0 && (isSide(f) ? q.v : q.u) % 3 !== 0) c = C.gunDark;
        return jit(c, grain(p, 5));
    },

    // 銃口。前面に丸い穴
    muzzle: (f, p, q) => {
        if (f !== "north") return MAT.gun(f, p, q);
        const r = Math.hypot(p.x, p.y - 13);
        return jit(r < 1.6 ? BLACK : r < 2.6 ? C.steel : C.gun, grain(p, 4));
    },

    // 給弾ベルト。真鍮の弾を並べる
    ammo: (f, p, q) => jit(form((isSide(f) || f === "up" ? Math.floor(p.y + p.z) : Math.floor(p.y)) % 2 ? C.brassDark : C.brass, f, q), grain(p, 8)),
};

// flat 指定の面が参照する単色パッチ
const SWATCH = {
    boot: C.leather, helmet: C.gun, glove: C.leather, steel: C.gun, gun: C.gunDark, can: C.oliveDark, puttee: C.khakiDark,
    tunic: C.oliveDark, belt: C.leather, pack: C.khakiDark, head: C.skinDark, jacket: C.gunDark, muzzle: C.gunDark, ammo: C.brassDark,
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

/* ---- 脚。編上靴とゲートル ---- */
LR("leg_r", "leg_l", 1, 0, -4, 5, 3, 3, "boot", { flat: D });
LR("leg_r", "leg_l", 1, 3, -3, 5, 7, 2, "puttee", { flat: D });

/* ---- 胴 ---- */
B("body", -5, 7, -3, 5, 17, 3, "tunic", { flat: ["up"] });
B("body", -6, 7, -4, 6, 9, 4, "belt");
B("body", -4, 9, 3, 4, 17, 7, "pack", { flat: ["north"] });

/* ---- 頭と鉄兜。つばを広く張り出させる ---- */
B("head", -5, 17, -5, 5, 22, 4, "head", { flat: ["up"] });
B("head", -7, 22, -7, 7, 23, 6, "helmet");
B("head", -6, 23, -6, 6, 27, 5, "helmet", { flat: D });
B("head", -4, 27, -4, 4, 28, 3, "helmet", { flat: D });

/* ---- 腕(両手で銃を抱える) ---- */
LR("arm_r", "arm_l", 5, 12, -3, 9, 18, 3, "tunic");
LR("arm_r", "arm_l", 4, 11, -8, 8, 15, -3, "tunic", { flat: ["south"] });
LR("arm_r", "arm_l", 3, 11, -11, 7, 15, -8, "glove", { flat: ["south"] });

/* ---- 機関銃(二脚で前を支える) ---- */
B("gun", -3, 10, -14, 3, 16, -3, "gun", { flat: ["south"] });
B("gun", -2, 11, -20, 2, 15, -14, "jacket", { flat: ["north", "south"] });
B("gun", -3, 10, -22, 3, 16, -20, "muzzle");
B("gun", -1, 16, -13, 1, 18, -11, "steel", { flat: D });
BM("gun", 2, 0, -19, 3, 11, -17, "steel", { flat: ["down", "up"] });

/* ---- 給弾ベルトと足元の弾薬箱(右側) ---- */
B("gun", -6, 11, -14, -3, 14, -11, "ammo", { flat: ["east"] });
B("belt", -6, 4, -14, -4, 11, -12, "ammo", { flat: ["up", "down"] });
B("can", -9, 0, -16, -3, 4, -10, "can", { flat: D });

/*
 * ボーン階層 (name, parent, pivot)。
 * 💡 動かしているのは head と belt だけ。gun は body の子なので、腕を動かすなら
 *    gun も同じ量だけ回すこと(回さないと銃と手が離れる)。
 */
const BONES = [
    ["root", null, [0, 0, 0]],
    ["body", "root", [0, 7, 0]],
    ["head", "body", [0, 17, 0]],
    ["arm_r", "body", [-7, 17, 0]],
    ["arm_l", "body", [7, 17, 0]],
    ["gun", "body", [0, 13, -8]],
    ["belt", "body", [-5, 11, -13]],
    ["can", "root", [-6, 0, -13]],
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
const bones = BONES.map(([name, parent, pivot, rotation]) => {
    const b = { name, pivot };
    if (parent) b.parent = parent;
    if (rotation) b.rotation = rotation;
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
            identifier: "geometry.civ.machine_gunner",
            texture_width: TW,
            texture_height: TH,
            visible_bounds_width: 4,
            visible_bounds_height: 2.5,
            visible_bounds_offset: [0, 1, 0],
        },
        bones,
    }],
};

fs.writeFileSync(path.join(RP, "models/entity/machine_gunner.geo.json"), JSON.stringify(geo, null, 2) + "\n");
fs.writeFileSync(path.join(RP, "textures/entity/machine_gunner.png"), png);
console.log(`cubes=${cubes.length} faces=${rects.length} atlas=${TW}x${TH} png=${png.length}B`);
