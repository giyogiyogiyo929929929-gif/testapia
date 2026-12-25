// mapGen.js
import { BlockPermutation, system } from "@minecraft/server";
import { tr } from "./i18n.js";
import { getGroundBlockId, safeSetBlock, shapeTile } from "./tileShape.js";

export const TILE_SIZE = 5;
export const ASSUMED_SIMULATION_RANGE_BLOCKS = 64;
const TICKING_BAND_TILES = 4;
const TICKING_Y_BELOW = 4;
const TICKING_Y_ABOVE = 9;
const TICKING_AREA_NAME_PREFIX = "civ_addon_gen_area";

// 💡 isWater: 海軍ユニットのみ進入できる水上地形。impassable: どのユニットも進入できない地形
//    (山脈。自然生成はされず、生成後処理で山マスが連結した箇所にのみ置き換わる)。
export const TERRAIN_TYPES = {
    grassland: { label: tr("草原", "Grassland"), weight: 22 }, river: { label: tr("川", "River"), weight: 8, isWater: true }, sea: { label: tr("海", "Sea"), weight: 10, isWater: true },
    mountain: { label: tr("山", "Mountain"), weight: 10 }, desert: { label: tr("砂漠", "Desert"), weight: 12 }, forest: { label: tr("森林", "Forest"), weight: 16 },
    rainforest: { label: tr("熱帯雨林", "Rainforest"), weight: 10 }, cold: { label: tr("寒冷地", "Tundra"), weight: 12 }, pond: { label: tr("池", "Pond"), weight: 0, isWater: true }, lake: { label: tr("湖", "Lake"), weight: 0, isWater: true },
    mountainRange: { label: tr("山脈", "Mountain Range"), weight: 0, impassable: true },
};

/** 指定した地形タイプが、海軍ユニットのみ進入できる水上地形かどうか。 */
export function isWaterTerrain(type) {
    return !!TERRAIN_TYPES[type]?.isWater;
}

/** 指定した地形タイプが、どのユニットも進入できない地形(山脈)かどうか。 */
export function isImpassableTerrain(type) {
    return !!TERRAIN_TYPES[type]?.impassable;
}

// 💡 資源の分類(表示名を兼ねる)。表示言語のペア文字列なので、判定では文字列を直書きせずこの定数と比較する。
export const RESOURCE_CATEGORY_STRATEGIC = tr("戦略", "Strategic");
export const RESOURCE_CATEGORY_LUXURY = tr("高級", "Luxury");
export const RESOURCE_CATEGORY_BONUS = tr("ボーナス", "Bonus");

export const RESOURCE_TYPES = {
    iron: { label: tr("鉄", "Iron"), category: RESOURCE_CATEGORY_STRATEGIC, allowedTerrains: ["mountain", "grassland"], block: "minecraft:iron_ore" },
    coal: { label: tr("石炭", "Coal"), category: RESOURCE_CATEGORY_STRATEGIC, allowedTerrains: ["mountain", "cold"], block: "minecraft:coal_ore" },
    diamonds: { label: tr("ダイヤモンド", "Diamonds"), category: RESOURCE_CATEGORY_LUXURY, allowedTerrains: ["desert", "mountain"], block: "minecraft:diamond_ore" },
    gold_ore: { label: tr("金", "Gold Ore"), category: RESOURCE_CATEGORY_LUXURY, allowedTerrains: ["desert", "river"], block: "minecraft:gold_ore" },
    wheat: { label: tr("小麦", "Wheat"), category: RESOURCE_CATEGORY_BONUS, allowedTerrains: ["grassland"], block: "minecraft:hay_block" },
    fish: { label: tr("魚", "Fish"), category: RESOURCE_CATEGORY_BONUS, allowedTerrains: ["sea", "river"], block: "minecraft:prismarine_crystals" },
    oil: { label: tr("石油", "Oil"), category: RESOURCE_CATEGORY_STRATEGIC, allowedTerrains: ["desert", "sea"], block: "minecraft:coal_block" },
    meteor: { label: tr("隕石", "Meteorite"), category: RESOURCE_CATEGORY_STRATEGIC, allowedTerrains: ["grassland", "desert", "mountain"], block: "minecraft:magma" },
    magic_crystal: { label: tr("魔晶石", "Magic Crystal"), category: RESOURCE_CATEGORY_LUXURY, allowedTerrains: ["desert"], block: "minecraft:crying_obsidian" },
    moonstone: { label: tr("月の石", "Moonstone"), category: RESOURCE_CATEGORY_LUXURY, allowedTerrains: ["grassland"], block: "minecraft:end_stone" },
    uranium: { label: tr("ウラン(238)", "Uranium (238)"), category: RESOURCE_CATEGORY_STRATEGIC, allowedTerrains: ["grassland"], block: "minecraft:element_92" },
    horse: { label: tr("馬", "Horses"), category: RESOURCE_CATEGORY_STRATEGIC, allowedTerrains: ["grassland"], block: "minecraft:composter" },
};

const RESOURCE_KEYS = Object.keys(RESOURCE_TYPES);
// 💡 fillLand() が実際に選ぶ対象となるバイオーム(平地に敷き詰める地形)。
//    river/sea は別の専用アルゴリズム(海のクラスタ・川の乱歩)で配置され、
//    pond/lake/mountainRange はriver/mountainの生成結果から自動的に派生する地形のため、
//    ここには含めない(=OPが個別に有効/無効・重みを設定できるのはこの6種+river/sea)。
const FILLABLE_TERRAIN_KEYS = ["grassland", "mountain", "desert", "forest", "rainforest", "cold"];

const LAND_REGION_TILES = 7; // 同じ地形がまとまる、1つの地域のおよその広さ(マス)
const STRAY_CHANCE = 0.12; // 地域の中に、違う地形が混ざる割合

/** 地形の出やすさ。biomeSettings(state.js の getMapGenSettings().biomes 相当)があればそちらを、無ければ既定の重みを使う。 */
function getTerrainWeight(key, biomeSettings) {
    const override = biomeSettings?.[key];
    return override?.enabled === false ? 0 : Math.max(0, override?.weight ?? TERRAIN_TYPES[key].weight);
}

/** 重みに従って1つ選ぶ。選べる物が無ければ null。 */
function pickWeighted(entries, rng) {
    let roll = rng() * entries.reduce((sum, e) => sum + e.weight, 0);
    const usable = entries.filter((e) => e.weight > 0);
    for (const e of usable) { roll -= e.weight; if (roll <= 0) return e.key; }
    return usable.at(-1)?.key ?? null;
}

/**
 * 海と川のほかのマスの地形を決める(§2)。同じ地形が地域ごとにまとまり、寒冷地は北(tzが小さい側)、
 * 砂漠と熱帯雨林は南に多くなる。全体での割合は、重みのとおりになる。
 * 💡 山だけは地域にまとめない。となり合う山は進入不可の山脈になるので、まとめると通れない所が増えすぎる。
 */
function fillLand(grid, width, height, rng, biomeSettings) {
    const weights = FILLABLE_TERRAIN_KEYS.map((key) => ({ key, weight: getTerrainWeight(key, biomeSettings) }));
    const total = weights.reduce((sum, e) => sum + e.weight, 0);
    const mountainChance = total > 0 ? weights.find((e) => e.key === "mountain").weight / total : 0;
    const flatland = weights.filter((e) => e.key !== "mountain");
    const pickAt = (tz) => {
        const south = height > 1 ? tz / (height - 1) : 0.5;
        const factor = { cold: 2 * (1 - south), desert: 2 * south, rainforest: 2 * south };
        // 💡 端では出ない地形しか有効でないときは、南北を気にせず選ぶ。それも無ければ草原にする。
        return pickWeighted(flatland.map((e) => ({ key: e.key, weight: e.weight * (factor[e.key] ?? 1) })), rng) ?? pickWeighted(flatland, rng) ?? (total > 0 ? "mountain" : "grassland");
    };
    const regions = Array.from({ length: Math.max(1, Math.round((width * height) / LAND_REGION_TILES)) }, () => {
        const x = rng() * width, z = rng() * height;
        return { x, z, type: pickAt(Math.min(height - 1, Math.floor(z))) };
    });
    for (let tz = 0; tz < height; tz++) {
        for (let tx = 0; tx < width; tx++) {
            if (grid[tz][tx] !== null) continue;
            if (rng() < mountainChance) { grid[tz][tx] = "mountain"; continue; }
            if (rng() < STRAY_CHANCE) { grid[tz][tx] = pickAt(tz); continue; }
            let nearest = null, best = Infinity;
            for (const region of regions) {
                const distance = (region.x - tx - 0.5) ** 2 + (region.z - tz - 0.5) ** 2;
                if (distance < best) { best = distance; nearest = region; }
            }
            grid[tz][tx] = nearest.type;
        }
    }
}
/** resourceChancePercent(0〜100)の確率で、その地形に配置可能な資源からランダムに1つ選ぶ。 */
function pickRandomResource(terrainType, rng, resourceChancePercent = 25) {
    const chance = Math.max(0, Math.min(100, resourceChancePercent)) / 100;
    if (rng() > chance) return null;
    const matchingResources = RESOURCE_KEYS.filter(rKey => RESOURCE_TYPES[rKey].allowedTerrains.includes(terrainType));
    if (matchingResources.length === 0) return null;
    return matchingResources[Math.floor(rng() * matchingResources.length)];
}
function calculateFoodYield(terrainType, resource, rng) {
    let base = 2;
    const roll = rng();
    if (terrainType === "grassland") base = roll < 0.6 ? 3 : (roll < 0.9 ? 2 : 1);
    else if (terrainType === "desert" || terrainType === "cold") base = roll < 0.7 ? 1 : (roll < 0.9 ? 2 : 3);
    else if (terrainType === "mountain" || terrainType === "mountainRange") base = roll < 0.6 ? 1 : (roll < 0.9 ? 2 : 3);
    else base = roll < 0.3 ? 1 : (roll < 0.8 ? 2 : 3);
    if (resource === "wheat" || resource === "fish") base += 2;
    return Math.min(5, base);
}
function makeRng(seed) {
    let s = seed >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

let tickingAreaCounter = 0;
let previousTickingAreaName = null;

async function setBandTickingArea(dimension, minX, minZ, maxX, maxZ, ySurface) {
    const minY = ySurface - TICKING_Y_BELOW;
    const maxY = ySurface + TICKING_Y_ABOVE;
    const areaName = `${TICKING_AREA_NAME_PREFIX}_${tickingAreaCounter++}`;
    const maxAttempts = 360; // 最大約90秒。永久待機を防ぐ。
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            dimension.runCommand(`tickingarea add ${minX} ${minY} ${minZ} ${maxX} ${maxY} ${maxZ} ${areaName}`);
            previousTickingAreaName && (() => { try { dimension.runCommand(`tickingarea remove ${previousTickingAreaName}`); } catch (e) {} })();
            previousTickingAreaName = areaName;
            return areaName;
        } catch (e) {
            if (attempt % 60 === 0) console.warn?.(`[civ mapGen] tickingarea追加に${attempt}回失敗中: ${areaName}`);
            await system.waitTicks(5);
        }
    }
    console.warn?.(`[civ mapGen] tickingarea追加をタイムアウトしました: ${areaName}`);
    return null;
}

function clearBandTickingArea(dimension) {
    if (previousTickingAreaName) {
        try { dimension.runCommand(`tickingarea remove ${previousTickingAreaName}`); } catch (e) {}
        previousTickingAreaName = null;
    }
}

async function waitForBandLoaded(dimension, minX, minZ, maxX, maxZ, ySurface) {
    const midX = Math.floor((minX + maxX) / 2), midZ = Math.floor((minZ + maxZ) / 2);
    const samplePoints = [{x:minX,z:minZ},{x:maxX,z:minZ},{x:minX,z:maxZ},{x:maxX,z:maxZ},{x:midX,z:midZ}];
    const maxAttempts = 360; // 最大約90秒。生成全体の永久停止を防ぐ。
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        let allLoaded = true;
        for (const p of samplePoints) {
            try { if (!dimension.getBlock({x:p.x,y:ySurface,z:p.z})) { allLoaded = false; break; } }
            catch (e) { allLoaded = false; break; }
        }
        if (allLoaded) return true;
        if (attempt % 60 === 0) console.warn?.(`[civ mapGen] 範囲(${minX},${minZ})〜(${maxX},${maxZ})の読み込み待ち... (${attempt * 5}tick経過)`);
        await system.waitTicks(5);
    }
    console.warn?.(`[civ mapGen] 範囲(${minX},${minZ})〜(${maxX},${maxZ})の読み込み確認をタイムアウトしました。ベストエフォートで続行します。`);
    return false;
}

function runJobAsync(generatorFn) {
    return new Promise((resolve) => system.runJob((function* () { yield* generatorFn(); resolve(); })()));
}
function safeGetBlockTypeId(dimension, x, y, z) { try { return dimension.getBlock({x,y,z})?.typeId ?? null; } catch (e) { return null; } }
// 💡 マスの端は、となりの地形や砂浜が混ざるので、必ずその地形になる真ん中で確かめる。
function isTilePlaced(dimension, baseX, ySurface, baseZ, type) { return safeGetBlockTypeId(dimension, baseX + 2, ySurface, baseZ + 2) === getGroundBlockId(type); }
async function placeBorderWallsAsync(dimension,originX,originZ,width,height,ySurface,useTickingArea) {
    const obsidian=BlockPermutation.resolve("minecraft:obsidian"); if(!obsidian) return;
    const minX=originX-1,maxX=originX+width*TILE_SIZE,minZ=originZ-1,maxZ=originZ+height*TILE_SIZE,bandBlocks=TICKING_BAND_TILES*TILE_SIZE;
    for(const z of [minZ,maxZ]) for(let bx=minX;bx<=maxX;bx+=bandBlocks) { const bxEnd=Math.min(maxX,bx+bandBlocks-1); if(useTickingArea){await setBandTickingArea(dimension,bx-1,z-1,bxEnd+1,z+1,ySurface);await waitForBandLoaded(dimension,bx-1,z-1,bxEnd+1,z+1,ySurface);} for(let x=bx;x<=bxEnd;x++) safeSetBlock(dimension,x,ySurface,z,obsidian); }
    for(const x of [minX,maxX]) for(let bz=minZ;bz<=maxZ;bz+=bandBlocks) { const bzEnd=Math.min(maxZ,bz+bandBlocks-1); if(useTickingArea){await setBandTickingArea(dimension,x-1,bz-1,x+1,bzEnd+1,ySurface);await waitForBandLoaded(dimension,x-1,bz-1,x+1,bzEnd+1,ySurface);} for(let z=bz;z<=bzEnd;z++) safeSetBlock(dimension,x,ySurface,z,obsidian); }
}

export async function generateMap(dimension,{originX,ySurface,originZ,width,height,seed,useTickingArea,genSettings},onTileDone) {
    tickingAreaCounter=0; previousTickingAreaName=null;
    const mapSeed=seed??Date.now(),rng=makeRng(mapSeed);
    const biomeSettings=genSettings?.biomes;
    const resourceChance=genSettings?.resourceChance ?? 25;
    const grid=Array.from({length:height},()=>Array(width).fill(null));
    // 💡 海・川は重み付き抽選(pickWeightedType)ではなく専用アルゴリズムで配置するため、
    //    biomeSettingsのenabled/weightを「既定密度に対する倍率」として反映する
    //    (weightが既定値と同じなら従来と同じ密度、0または無効化されていれば一切生成しない)。
    const seaSetting=biomeSettings?.sea;
    const seaFactor=seaSetting?.enabled===false?0:Math.max(0,(seaSetting?.weight??TERRAIN_TYPES.sea.weight))/TERRAIN_TYPES.sea.weight;
    const seaGroups=seaFactor>0?Math.max(1,Math.floor(width*height/40*seaFactor)):0;
    for(let i=0;i<seaGroups;i++){const sx=Math.floor(rng()*Math.max(1,width-1)),sz=Math.floor(rng()*Math.max(1,height-1));grid[sz][sx]="sea";if(width>1)grid[sz][sx+1]="sea";if(height>1){grid[sz+1][sx]="sea";if(width>1)grid[sz+1][sx+1]="sea";}}
    const riverSetting=biomeSettings?.river;
    const riverFactor=riverSetting?.enabled===false?0:Math.max(0,(riverSetting?.weight??TERRAIN_TYPES.river.weight))/TERRAIN_TYPES.river.weight;
    const riverCount=riverFactor>0?Math.max(1,Math.floor(width*height/30*riverFactor)):0;
    for(let i=0;i<riverCount;i++){let rx=Math.floor(rng()*width),rz=Math.floor(rng()*height),length=5+Math.floor(rng()*10);for(let l=0;l<length;l++){if(rx>=0&&rx<width&&rz>=0&&rz<height){if(grid[rz][rx]==="sea")break;grid[rz][rx]="river";}const dir=Math.floor(rng()*4);if(dir===0)rx++;else if(dir===1)rx--;else if(dir===2)rz++;else rz--;}}
    fillLand(grid,width,height,rng,biomeSettings);
    const connectedRiver=Array.from({length:height},()=>Array(width).fill(false)),queue=[];let queueHead=0;
    for(let tz=0;tz<height;tz++)for(let tx=0;tx<width;tx++)if(grid[tz][tx]==="river"){let adjSea=false;for(const d of [{x:1,z:0},{x:-1,z:0},{x:0,z:1},{x:0,z:-1}])if(grid[tz+d.z]?.[tx+d.x]==="sea")adjSea=true;if(adjSea){connectedRiver[tz][tx]=true;queue.push({x:tx,z:tz});}}
    while(queueHead<queue.length){const {x,z}=queue[queueHead++];for(const d of [{x:1,z:0},{x:-1,z:0},{x:0,z:1},{x:0,z:-1}]){const nx=x+d.x,nz=z+d.z;if(grid[nz]?.[nx]==="river"&&!connectedRiver[nz][nx]){connectedRiver[nz][nx]=true;queue.push({x:nx,z:nz});}}}
    for(let tz=0;tz<height;tz++)for(let tx=0;tx<width;tx++)if(grid[tz][tx]==="river"&&!connectedRiver[tz][tx])grid[tz][tx]="pond";
    const visitedPond=Array.from({length:height},()=>Array(width).fill(false));
    for(let tz=0;tz<height;tz++)for(let tx=0;tx<width;tx++)if(grid[tz][tx]==="pond"&&!visitedPond[tz][tx]){const component=[],pQueue=[{x:tx,z:tz}];let pQueueHead=0;visitedPond[tz][tx]=true;while(pQueueHead<pQueue.length){const curr=pQueue[pQueueHead++];component.push(curr);for(const d of [{x:1,z:0},{x:-1,z:0},{x:0,z:1},{x:0,z:-1}]){const nx=curr.x+d.x,nz=curr.z+d.z;if(grid[nz]?.[nx]==="pond"&&!visitedPond[nz][nx]){visitedPond[nz][nx]=true;pQueue.push({x:nx,z:nz});}}}if(component.length>=3)for(const p of component)grid[p.z][p.x]="lake";}
    // 💡 山マスが2つ以上(隣接4方向で)連結している箇所は「山脈」に変換し、ユニットが進入不可の障害物にする。
    const visitedMountain=Array.from({length:height},()=>Array(width).fill(false));
    for(let tz=0;tz<height;tz++)for(let tx=0;tx<width;tx++)if(grid[tz][tx]==="mountain"&&!visitedMountain[tz][tx]){const component=[],mQueue=[{x:tx,z:tz}];let mQueueHead=0;visitedMountain[tz][tx]=true;while(mQueueHead<mQueue.length){const curr=mQueue[mQueueHead++];component.push(curr);for(const d of [{x:1,z:0},{x:-1,z:0},{x:0,z:1},{x:0,z:-1}]){const nx=curr.x+d.x,nz=curr.z+d.z;if(grid[nz]?.[nx]==="mountain"&&!visitedMountain[nz][nx]){visitedMountain[nz][nx]=true;mQueue.push({x:nx,z:nz});}}}if(component.length>=2)for(const p of component)grid[p.z][p.x]="mountainRange";}
    // 💡 飾りの乱数はマスごとに作る。地形や産出の乱数を進めず、置き直したときも同じ見た目になる。
    const shapeAt=(tx,tz,baseX,baseZ,type,resource)=>{
        const random=makeRng(mapSeed+tx*7919+tz*104729);
        for(let i=0;i<4;i++)random();
        return shapeTile(dimension,baseX,ySurface,baseZ,type,RESOURCE_TYPES[resource]?.block,(sx,sz)=>grid[tz+sz]?.[tx+sx],random);
    };
    const failedTiles=[];
    for(let bandTz=0;bandTz<height;bandTz+=TICKING_BAND_TILES){const bandTzEnd=Math.min(height,bandTz+TICKING_BAND_TILES);for(let bandTx=0;bandTx<width;bandTx+=TICKING_BAND_TILES){const bandTxEnd=Math.min(width,bandTx+TICKING_BAND_TILES);if(useTickingArea){const minBX=originX+bandTx*TILE_SIZE-2,maxBX=originX+bandTxEnd*TILE_SIZE+2,minBZ=originZ+bandTz*TILE_SIZE-2,maxBZ=originZ+bandTzEnd*TILE_SIZE+2;await setBandTickingArea(dimension,minBX,minBZ,maxBX,maxBZ,ySurface);await waitForBandLoaded(dimension,minBX,minBZ,maxBX,maxBZ,ySurface);}await runJobAsync(function*(){for(let tz=bandTz;tz<bandTzEnd;tz++)for(let tx=bandTx;tx<bandTxEnd;tx++){const type=grid[tz][tx],resource=pickRandomResource(type,rng,resourceChance),foodYield=calculateFoodYield(type,resource,rng);let productionYield=Math.floor(rng()*3)+1;if(resource&&RESOURCE_TYPES[resource]?.category===RESOURCE_CATEGORY_STRATEGIC)productionYield+=2;const baseX=originX+tx*TILE_SIZE,baseZ=originZ+tz*TILE_SIZE;yield*shapeAt(tx,tz,baseX,baseZ,type,resource);if(isTilePlaced(dimension,baseX,ySurface,baseZ,type))onTileDone(tx,tz,type,resource,foodYield,productionYield);else failedTiles.push({tx,tz,type,resource,foodYield,productionYield,baseX,baseZ});}});}}
    const permanentlyFailedTiles=[];
    for(const failed of failedTiles){let succeeded=false;for(let retry=0;retry<5&&!succeeded;retry++){if(useTickingArea){const minBX=failed.baseX-2,maxBX=failed.baseX+TILE_SIZE+1,minBZ=failed.baseZ-2,maxBZ=failed.baseZ+TILE_SIZE+1;await setBandTickingArea(dimension,minBX,minBZ,maxBX,maxBZ,ySurface);await waitForBandLoaded(dimension,minBX,minBZ,maxBX,maxBZ,ySurface);}await runJobAsync(function*(){yield*shapeAt(failed.tx,failed.tz,failed.baseX,failed.baseZ,failed.type,failed.resource);});succeeded=isTilePlaced(dimension,failed.baseX,ySurface,failed.baseZ,failed.type);}if(!succeeded){console.warn?.(`[civ mapGen] タイル(${failed.tx},${failed.tz})は再試行しても設置を確認できませんでした。`);permanentlyFailedTiles.push({tx:failed.tx,tz:failed.tz});}onTileDone(failed.tx,failed.tz,failed.type,failed.resource,failed.foodYield,failed.productionYield);}
    await placeBorderWallsAsync(dimension,originX,originZ,width,height,ySurface,useTickingArea);if(useTickingArea)clearBandTickingArea(dimension);return {failedTiles:permanentlyFailedTiles};
}

export function worldToTile(config,x,z){return{tx:Math.floor((x-config.originX)/TILE_SIZE),tz:Math.floor((z-config.originZ)/TILE_SIZE)};}
