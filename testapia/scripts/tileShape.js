// tileShape.js
// マップ生成(mapGen.js)で、1マス分のブロックを置く。地面・山・木・草花・水辺の砂浜など、見た目だけを受け持つ(§2)。
//
// 💡 飾りの決まり(変えるときは、必ず守ること):
//    ・産出に数えるブロック(turns.js の YIELD_BLOCKS)は使わない。
//    ・4つの角の地面の上には何も置かない(領有すると金ブロックになる)。
//    ・dx, dz がどちらも 3 以上の所には何も置かない(陸のユニットが立つ。unitModels.js の LAND_UNIT_OFFSET)。
//    ・その上の木の葉は、地面から4ブロック以上にする(ユニットと名札にかからない)。
//    ・木の葉はマスからはみ出さず、地面から8ブロックまで(伐採で消える範囲。commands.js の cmdChop)。
//    ・真ん中(dx=2, dz=2)の地面は、必ずその地形のブロックにする(mapGen.js が、置けたかをここで確かめる)。

import { BlockPermutation } from "@minecraft/server";

const TILE_SIZE = 5;
const CENTER = 2;
const LAST = TILE_SIZE - 1;
/** 地形ごとの、地面・その下・下の深さ。bottom は一番下に敷くブロック。 */
const GROUND = {
    grassland: ["grass_block", "dirt", 2],
    forest: ["grass_block", "dirt", 2],
    rainforest: ["podzol", "dirt", 2],
    desert: ["sand", "sandstone", 2],
    cold: ["snow", "packed_ice", 2],
    mountain: ["stone", "andesite", 3],
    mountainRange: ["stone", "andesite", 4],
    river: ["water", "sand", 1, "clay"],
    pond: ["water", "sand", 1, "clay"],
    lake: ["water", "sand", 1, "clay"],
    sea: ["water", "sand", 1, "prismarine"],
};
const BLEND_CHANCE = 0.45; // となりの地形の地面が、境目の1ブロックに混ざる割合
const BEACH_CHANCE = 0.75; // 水辺の1ブロックが砂浜になる割合
const FLOWERS = ["dandelion", "poppy", "cornflower", "oxeye_daisy", "azure_bluet"];
const isWaterTerrain = (type) => GROUND[type]?.[0] === "water";
const SIDES = [[0, -1], [0, 1], [-1, 0], [1, 0]];

const permutations = new Map();
/** 名前からブロックを作る。その版に無い名前なら null(置かずに飛ばす)。葉は、幹から離れても枯れないようにする。 */
function block(name) {
    if (!permutations.has(name)) {
        let permutation = null;
        try {
            permutation = BlockPermutation.resolve(`minecraft:${name}`, name.endsWith("_leaves") ? { persistent_bit: true } : undefined);
        } catch (e) {}
        permutations.set(name, permutation);
    }
    return permutations.get(name);
}

export function safeSetBlock(dimension, x, y, z, permutation) {
    if (!permutation) return false;
    try {
        const target = dimension.getBlock({ x, y, z });
        if (!target) return false;
        target.setPermutation(permutation);
        return true;
    } catch (e) {
        return false;
    }
}

/** その地形の、真ん中の地面のブロック。 */
export function getGroundBlockId(type) {
    return `minecraft:${(GROUND[type] ?? GROUND.grassland)[0]}`;
}

/** 山の、地面からの高さ。山脈どうしがとなり合う側は、尾根がつながるように高くする。 */
function getPeak(type, dx, dz, typeAt) {
    const distance = Math.abs(dx - CENTER) + Math.abs(dz - CENTER);
    if (type === "mountain") return Math.max(0, 3 - distance);
    if (type !== "mountainRange") return 0;
    let peak = 5 - distance;
    for (const [sx, sz] of SIDES) {
        if (typeAt(sx, sz) !== "mountainRange") continue;
        const along = sx ? (dx - CENTER) * sx : (dz - CENTER) * sz;
        const aside = Math.abs(sx ? dz - CENTER : dx - CENTER);
        if (along > 0) peak = Math.max(peak, 4 - aside * 2);
    }
    return Math.max(0, peak);
}

/** この場所の地面。マスの端では、となりの地形や砂浜を混ぜて、境目をぼかす。 */
function pickGround(type, dx, dz, typeAt, random) {
    const own = GROUND[type] ?? GROUND.grassland;
    const sx = dx === 0 ? -1 : dx === LAST ? 1 : 0;
    const sz = dz === 0 ? -1 : dz === LAST ? 1 : 0;
    if (!sx && !sz) return own;
    const neighbours = [sx && typeAt(sx, 0), sz && typeAt(0, sz)].filter(Boolean);
    if (isWaterTerrain(type)) {
        // 💡 水のマスは、船が通るので角だけ。両どなりが陸なら、角を砂にして四角く見えないようにする。
        return neighbours.length === 2 && neighbours.every((t) => !isWaterTerrain(t)) ? GROUND.desert : own;
    }
    const roll = random();
    if (neighbours.some(isWaterTerrain)) return type.startsWith("mountain") || roll >= BEACH_CHANCE ? own : GROUND.desert;
    const other = neighbours.find((t) => GROUND[t] && GROUND[t][0] !== own[0]);
    return other && roll < BLEND_CHANCE ? GROUND[other] : own;
}

/** 幹と葉。round は葉の広がり方(true=四角い3×3、false=十字)。 */
function* treeBlocks(cx, cz, wood, height, round, leafLayers) {
    for (let y = 1; y <= height; y++) yield [cx, y, cz, `${wood}_log`];
    for (let y = height - leafLayers + 1; y <= height + 1; y++) {
        for (let lx = -1; lx <= 1; lx++) {
            for (let lz = -1; lz <= 1; lz++) {
                if (lx === 0 && lz === 0 && y <= height) continue; // 幹
                // 上へ行くほど細くする。四角い葉の上は十字、十字の葉の上は1個
                const top = y === height + 1;
                if (round ? top && lx && lz : top ? lx || lz : lx && lz) continue;
                yield [cx + lx, y, cz + lz, `${wood}_leaves`];
            }
        }
    }
}

/** 木など、背の高い飾り。[dx, 高さ, dz, ブロック名] を並べる。 */
function* tallDecorations(type, random) {
    const pick = (min, max) => min + Math.floor(random() * (max - min + 1));
    if (type === "forest") {
        const wood = random() < 0.3 ? "birch" : "oak";
        yield* treeBlocks(CENTER, CENTER, wood, pick(5, 6), true, 2);
        if (random() < 0.6) yield* treeBlocks(1, 1, random() < 0.3 ? "birch" : "oak", pick(2, 3), false, 1);
    } else if (type === "rainforest") {
        yield* treeBlocks(CENTER, CENTER, "jungle", pick(5, 7), true, 2);
        if (random() < 0.7) yield* treeBlocks(3, 1, "jungle", pick(1, 3), false, 1);
    } else if (type === "cold" && random() < 0.35) {
        const height = pick(3, 4);
        yield* treeBlocks(3, 1, "spruce", height, false, height - 1);
    } else if (type === "desert" && random() < 0.35) {
        const [dx, dz] = [[1, 1], [3, 1], [1, 3]][pick(0, 2)];
        for (let y = 1, height = pick(1, 3); y <= height; y++) yield [dx, y, dz, "cactus"];
    }
}

/** 地面の上に生える、背の低い草花。何も生えないときは null。 */
function pickPlant(type, ground, flower, random) {
    const roll = random();
    if (ground === "sand") return type === "desert" && roll < 0.06 ? "deadbush" : null;
    if (ground === "snow") return roll < 0.25 ? "snow_layer" : null;
    if (ground !== "grass_block" && ground !== "podzol") return null;
    if (type === "rainforest") return roll < 0.35 ? "fern" : roll < 0.45 ? "short_grass" : null;
    if (type === "forest") return roll < 0.2 ? "short_grass" : roll < 0.3 ? "fern" : roll < 0.35 ? "bush" : null;
    return roll < 0.25 ? "short_grass" : flower && roll < 0.4 ? flower : null;
}

/**
 * 1マス分のブロックを置く。重くならないように、ところどころで yield する。
 * @param {string | undefined} resourceBlock 資源のブロックのid。無ければ undefined
 * @param {(sx: number, sz: number) => string | undefined} typeAt となりのマスの地形
 * @param {() => number} random 飾りだけに使う乱数。地形や産出の乱数とは分ける
 */
export function* shapeTile(dimension, baseX, ySurface, baseZ, type, resourceBlock, typeAt, random) {
    const put = (dx, y, dz, name) => safeSetBlock(dimension, baseX + dx, ySurface + y, baseZ + dz, block(name));
    const free = []; // 草花を置ける所
    for (let dx = 0; dx < TILE_SIZE; dx++) {
        for (let dz = 0; dz < TILE_SIZE; dz++) {
            const peak = getPeak(type, dx, dz, typeAt);
            const [ground, fill, depth, bottom] = peak > 0 ? GROUND[type] : pickGround(type, dx, dz, typeAt, random);
            for (let d = depth; d >= 1; d--) put(dx, -d, dz, fill); // 砂が落ちないよう、下から置く
            if (bottom) put(dx, -depth - 1, dz, bottom);
            put(dx, 0, dz, ground);
            for (let h = 1; h <= peak; h++) {
                const top = h === peak;
                put(dx, h, dz, top && h >= 4 ? "snow" : top ? (random() < 0.2 ? "cobblestone" : "stone") : "andesite");
            }
            const corner = (dx === 0 || dx === LAST) && (dz === 0 || dz === LAST);
            const unitSpot = dx >= 3 && dz >= 3;
            if (peak === 0 && !corner && !unitSpot && !(dx === CENTER && dz === CENTER)) free.push([dx, dz, ground]);
        }
        yield;
    }
    const taken = new Set();
    for (const [dx, y, dz, name] of tallDecorations(type, random)) {
        put(dx, y, dz, name);
        if (y === 1) taken.add(`${dx},${dz}`);
    }
    // 💡 資源は (1, 2) の一番上。上に草が生えていると見えないので空ける。
    if (resourceBlock) {
        put(1, getPeak(type, 1, 2, typeAt), 2, resourceBlock.replace("minecraft:", ""));
        taken.add("1,2");
    }
    const flower = random() < 0.4 ? FLOWERS[Math.floor(random() * FLOWERS.length)] : null; // 同じマスの花は1種類
    for (const [dx, dz, ground] of free) {
        if (taken.has(`${dx},${dz}`)) continue;
        const plant = ground === "water" ? ((type === "pond" || type === "lake") && random() < 0.12 ? "waterlily" : null) : pickPlant(type, ground, flower, random);
        if (plant) put(dx, 1, dz, plant);
    }
    yield;
}

/** マスに生えている木を消す。 */
export function clearTrees(dimension, config, tx, tz) {
    const air = BlockPermutation.resolve("minecraft:air");
    for (let dx = 0; dx < TILE_SIZE; dx++) {
        for (let dz = 0; dz < TILE_SIZE; dz++) {
            for (let dy = 1; dy <= 8; dy++) {
                const target = dimension.getBlock({ x: config.originX + tx * TILE_SIZE + dx, y: config.ySurface + dy, z: config.originZ + tz * TILE_SIZE + dz });
                if (target && /log|leaves/.test(target.typeId)) target.setPermutation(air);
            }
        }
    }
}
