// turns.js
import { world, system, BlockPermutation, BlockVolume } from "@minecraft/server";
import { getTurnState, setTurnState, resetAll, getTiles, setTiles, getMapConfig, getStateVersion, getMatchSettings, broadcast, releaseWonder } from "./state.js";
import { PRODUCTION_DEFS, tickProduction, releaseCityCompletedWonders, loseSpaceProgram, getSpaceStage, getSpaceTurnsLeft, getHousingTips } from "./production.js";
import { grantProgressPoints, resetProgress, hasCompletedProgress, addGreatPersonPoints, getProgressState } from "./progression.js";
import { resetDiplomacy, getRelation, isAtWar } from "./diplomacy.js";
import { CITY_MAX_HP, CITY_HP_REGEN_PER_TURN } from "./combat.js";
import { getCivStorageHandle, resolveCivName, isCivControllable, removeAllBots } from "./civs.js";
import { getBuildingAdjacencyYields, getFlagFlatYields, getTileEntriesWithin } from "./adjacency.js";
import { getFacilityAdjacencyYields, getFacilityFlatYields, getFacilityResourceYields } from "./facilities.js";
import { getDistrictAdjacencyYields, getDistrictFlatYields, getDistrictPopulationYields, getDistrictBuildingFlatYields, tickDistrictConstruction, isSacredSiteTile, hasCityDistrict, DISTRICT_BUILDING_DEFS } from "./districts.js";
import { hasFoundedReligion, getReligionName, getNationalDominantReligion, applySacredSitePressure, resetReligion } from "./religion.js";
import { clearAllUnitLabels, refreshUnitLabelAt } from "./unitLabels.js";
import { clearAllUnitModels } from "./unitModels.js";
import { RESOURCE_TYPES, RESOURCE_CATEGORY_LUXURY } from "./mapGen.js";
import { resetAndHealBasedAirUnitsForTurn, getAllBasedAirUnitsForPlayer, removeBasedAirUnit } from "./airbase.js";
import { tr, sendLocalized, broadcastLocalized } from "./i18n.js";

export { getTurnState, setTurnState };
const TILE_SIZE = 5;
// 💡 バランス調整: 都市の全ての産出量(食料・生産力・石油・信仰力・鉄・馬・ゴールド。マス固有の基礎産出量、
//    施設/区域/建造物のボーナス、隣接ボーナス、人口比例ボーナスなど getCityCurrentYields が
//    集計するもの全て)に一律の倍率を掛ける。個々のボーナス値を1つずつ書き換える代わりに、
//    集計の最終地点でまとめて掛けることで、新しく増えるボーナスにも自動的に反映される。
//    倍率自体は試合の設定(state.js の getMatchSettings/setMatchSettings)でOPが変更できる。
const DEFAULT_YIELD_MULTIPLIER = 2;
// 💡 scienceは他のキーと違い、getCityCurrentYieldsではキャンパス(区域)由来の分しか集計しない
//    (人口由来の科学力は別枠でprocessPlayerTurnStartがgrantProgressPointsへ直接渡す)。
//    そのためfaithと違って人口分の初期値は持たない(0スタート)。
const YIELD_KEYS = ["food", "production", "oil", "faith", "iron", "science", "horse", "gold", "coal", "uranium"];
// 💡 都市の産出量のうち、都市個別ではなく国家全体の在庫として貯まる戦略資源。
//    ここに1エントリ追加するだけで、蓄積・DynamicPropertyへの保存・ターン報告メッセージが
//    すべて自動的に対応する(processPlayerTurnStart参照)。
//    ui.js のデバッグ用の在庫編集メニュー(openDebugResourceEditMenu)もこの配列を読むので、
//    資源を1種類足せば編集欄も自動的に増える。
export const STRATEGIC_RESOURCES = [
    { key: "oil", prop: "strategic_oil", prefix: "§b[Oil] ", label: tr("石油", "Oil") },
    { key: "iron", prop: "strategic_iron", prefix: "§7[Iron] ", label: tr("鉄", "Iron") },
    { key: "horse", prop: "strategic_horse", prefix: "§6[Horse] ", label: tr("馬", "Horses") },
    { key: "gold", prop: "strategic_gold", prefix: "§6[Gold] ", label: tr("ゴールド", "Gold") },
    { key: "coal", prop: "strategic_coal", prefix: "§8[Coal] ", label: tr("石炭", "Coal") },
    { key: "uranium", prop: "strategic_uranium", prefix: "§a[Uranium] ", label: tr("ウラン", "Uranium") },
];
// 💡 ゴールド経済(§23): ユニット/建造物/区域の毎ターン維持費、破産時の強制解散。
//    維持費は個別の値を持たせず、既存のcost/フラグから機械的に算出する(calculateGoldUpkeep参照)。
const UNIT_GOLD_UPKEEP_COST_DIVISOR = 40; // ユニット1体の維持費 = max(1, ceil(cost/この値))
const BUILDING_GOLD_UPKEEP = 1; // 建造物(区域専用建造物含む)1つにつき固定
const DISTRICT_GOLD_UPKEEP = 1; // 区域(district)のマス1つにつき固定
const BANKRUPTCY_GOLD_PER_DISBAND = 10; // ゴールドがこの値ぶんマイナスになるごとに1体強制解散
// 💡 (簡素化) getCityCurrentYieldsのgold算出とgetCityGoldBreakdownの内訳計算が同じ値を
//    それぞれ直書きしてズレる事故を防ぐため、共有の名前付き定数として1箇所にまとめる。
const GOLD_BASE_PER_CITY = 3; // 都心の基礎ゴールド産出(§23)
export const GOLD_PER_LUXURY_RESOURCE = 3; // 高級資源のあるマス(労働時)1つあたりのゴールド産出(§23)

/** 資源IDが高級資源(労働時に+GOLD_PER_LUXURY_RESOURCEのゴールドを産出)かどうか。 */
export function isLuxuryResource(resourceId) {
    return RESOURCE_TYPES[resourceId]?.category === RESOURCE_CATEGORY_LUXURY;
}
// 💡 CO2による環境ペナルティ(§24)。国家全体のCO2蓄積量(strategic_co2)に応じて、
//    その国家の全都市の食料産出を下げる(CAPで頭打ちにし、都市を詰ませない)。
const CO2_FOOD_PENALTY_PER = 50; // CO2がこの値ぶん貯まるごとに食料産出-1
const CO2_FOOD_PENALTY_CAP = 5; // 食料産出への最大マイナス値
// 💡 原子力発電所の老朽化事故(§24)。老朽化年数1ターンにつき発生率+この%
//    最初のNUCLEAR_MELTDOWN_GRACE_TURNSターンは事故が起きない。
const NUCLEAR_MELTDOWN_RISK_PER_TURN = 2;
const NUCLEAR_MELTDOWN_GRACE_TURNS = 10;
/** 老朽化年数ageの原子炉で、1ターンに事故が起きる確率(%)。画面の表示とBotの判断も必ずこれを使う。 */
export function getMeltdownRisk(age) {
    return Math.min(100, Math.max(0, (age ?? 0) - NUCLEAR_MELTDOWN_GRACE_TURNS) * NUCLEAR_MELTDOWN_RISK_PER_TURN);
}
// 💡 生産も区域の建設もしていない都市の生産力のうち、ゴールドになる割合(§23)。
const IDLE_PRODUCTION_GOLD_SHARE = 0.25;
// 💡 都市プロジェクト(§8)。空いた都市の生産力の使い道。districtは、その都市に要る区域。
export const CITY_PROJECTS = {
    gold: { label: tr("ゴールド", "Gold"), output: tr("ゴールド", "Gold"), share: IDLE_PRODUCTION_GOLD_SHARE },
    research: { label: tr("研究", "Research"), output: tr("科学力", "Science"), share: 0.15, district: "campus", districtLabel: tr("キャンパス", "Campus") },
    prayer: { label: tr("祈り", "Prayer"), output: tr("信仰力", "Faith"), share: 0.15, district: "sacredSite", districtLabel: tr("聖地", "Sacred Site") },
};
/** この都市で、今その使い道を選べるかどうか。 */
export function canUseCityProject(id, cityKey, tiles) {
    const def = CITY_PROJECTS[id];
    return !!def && (!def.district || hasCityDistrict(cityKey, def.district, tiles));
}
/** この都市の、空いたときの使い道。条件の区域を失っている間はゴールドになる。 */
export function getCityProject(cityKey, tiles) {
    const id = tiles[cityKey]?.city?.project;
    return id && canUseCityProject(id, cityKey, tiles) ? id : "gold";
}
/** その使い道にしたとき、生産力productionから毎ターン入る量。 */
export function getProjectAmount(id, production) {
    return Math.floor(production * CITY_PROJECTS[id].share);
}
// 💡 Botの収支の見積もりに、上のゴールドを数える割合。都市がずっと空いているとは限らないので控えめにする。
const IDLE_GOLD_FORECAST_SHARE = 0.3;
/** 何も作っていない都市が、1ターンに生産力から得る物(§8、§23)。生産中・建設中なら、どれも0。 */
function getIdleOutput(cityKey, tiles, production) {
    const output = { gold: 0, research: 0, prayer: 0 };
    const city = tiles[cityKey].city;
    if (city.production || city.districtConstruction) return output;
    const id = getCityProject(cityKey, tiles);
    output[id] = getProjectAmount(id, production);
    return output;
}
// 💡 工場・発電所(§24)の効果が届くマス数。都市は4マス以上離れているため、1では2つの都市に届かない。
const INDUSTRIAL_RANGE = 2;
// 💡 工場(§24)が範囲内の自国の都市に与える、電力なしでの生産力。
const FACTORY_BASE_PRODUCTION = 8;
// 💡 ミサイル(§17)が都心のHPに与えるダメージ。防壁の軽減は受けない。
const MISSILE_CITY_DAMAGE = 150;
// 💡 天災イベント。CO2蓄積量がこの値を超えたプレイヤーのみ対象(CO2を出していなければ
//    一切影響しない)。超過分50ごとに発生率+5%、最大30%(CO2_FOOD_PENALTY同様、頭打ちにして
//    詰ませない設計)。
const CLIMATE_DISASTER_CO2_THRESHOLD = 150;
const CLIMATE_DISASTER_CHANCE_PER_50_CO2 = 5;
const CLIMATE_DISASTER_CHANCE_CAP = 30;
const CLIMATE_DISASTER_FOOD_LOSS = 75; // 干ばつ発生時に失う蓄積食料(foodStorageは0未満にはしない)
let cityYieldCacheVersion = -1;
// 💡 (バグ修正) main.jsのcityYieldCache(HUD側)はversion一致に加えてtick単位のTTLも
//    安全弁として持つ(CLAUDE.mdの規約)が、こちら(turns.js内部のcityYieldCache/
//    cityAssignmentCache/cityTradeBonusCache)はversionだけで無効化しており、
//    stateVersionを経由しない範囲外の変更があった場合に古い値が残り続ける穴があった。
//    同じTTLをここにも設ける。
let cityYieldCacheTick = -1;
const TURN_CACHE_TICKS = 20; // 最大1秒。main.jsのCITY_YIELD_CACHE_TICKSと同じ値。
const cityYieldCache = new Map();
const cityAssignmentCache = new Map();
// 💡 交易路(tradingPost.routes)のfood/goldボーナスは、接続元・接続先どちらの都市にも
//    配られる(§交易路)が、ルート自体は接続元都市にしか保存されていない。cityKeyごとの
//    getCityCurrentYields呼び出しのたびに全タイルを再走査するのは無駄なので、
//    stateVersionが変わるたびに1回だけ全タイルを走査してcityKey→{food,gold}の
//    合計を作っておき、以後はO(1)で引く。
const cityTradeBonusCache = new Map();
let cityTradeBonusCacheBuilt = false;
// 💡 Botは作れる物の候補1つごとに収支の見積もりを調べる。そのたびに全マスの維持費を数え直さないための、国ごとの控え。
//    「生産中の物」は入れない: Botは切り替え先を探す間、保存せずに city.production を外す(pickDefenseSwitchChoice)。
const upkeepCache = new Map();
export const PLAYER_COLORS = ["red", "blue", "green", "yellow", "purple", "orange", "cyan", "magenta", "light_blue", "lime"];

function invalidateTurnCaches() {
    cityYieldCache.clear();
    cityAssignmentCache.clear();
    cityTradeBonusCache.clear();
    cityTradeBonusCacheBuilt = false;
    upkeepCache.clear();
}

/** cityKeyが交易路(接続元・接続先いずれか)から受け取るfood/goldボーナスの合計を返す。 */
function getCityTradeBonus(cityKey, tiles) {
    syncTurnCaches();
    if (!cityTradeBonusCacheBuilt) {
        for (const key in tiles) {
            const t = tiles[key];
            if (!t.city?.tradingPost?.routes) continue;
            for (const route of t.city.tradingPost.routes) {
                const origin = cityTradeBonusCache.get(key) ?? { food: 0, gold: 0 };
                origin.food += route.bonus ?? 0;
                origin.gold += route.goldBonus ?? 0;
                cityTradeBonusCache.set(key, origin);
                const target = cityTradeBonusCache.get(route.targetKey) ?? { food: 0, gold: 0 };
                target.food += route.bonus ?? 0;
                target.gold += route.goldBonus ?? 0;
                cityTradeBonusCache.set(route.targetKey, target);
            }
        }
        cityTradeBonusCacheBuilt = true;
    }
    return cityTradeBonusCache.get(cityKey) ?? { food: 0, gold: 0 };
}
function syncTurnCaches() {
    const version = getStateVersion();
    const currentTick = system.currentTick;
    if (version !== cityYieldCacheVersion || currentTick - cityYieldCacheTick >= TURN_CACHE_TICKS) {
        invalidateTurnCaches();
        cityYieldCacheVersion = version;
        cityYieldCacheTick = currentTick;
    }
}
export function getPlayerColor(playerId) { return getTurnState().playerColors?.[playerId] ?? "white"; }
function getPlayerNameById(id) { return resolveCivName(id); }

/** 都市(tx,tz)が「包囲」されているか(自身のマス、または隣接8マスに、戦争状態の敵の戦闘ユニットが
 *  いるか)を判定する。§13: 包囲中は都心のHPが自然回復しない(processPlayerTurnStart参照)。
 *  (バグ修正) 以前は自身のマス(0,0)を判定から除外していたため、都心のHPが0になり敵ユニットが
 *  そのマスへ進入した(まだ占領はしていない)状態を「包囲されていない」と誤判定し、占領される
 *  直前まで都心のHPが自然回復し続けてしまっていた。 */
function isCityBesieged(tx, tz, playerId, tiles) {
    for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
            const u = tiles[`${tx + dx},${tz + dz}`]?.combatUnit;
            if (u && u.ownerId !== playerId && isAtWar(playerId, u.ownerId)) return true;
        }
    }
    return false;
}

/** 国家全体のゴールド維持費(§23)を算出する。ユニットはproduction costに応じて、
 *  建造物(区域専用建造物含む)・区域は固定額で計算する(施設(facility)は対象外)。 */
function calculateGoldUpkeep(playerId, tiles) {
    let upkeep = 0;
    for (const key in tiles) {
        const t = tiles[key];
        if (t.combatUnit?.ownerId === playerId) {
            upkeep += getUnitGoldUpkeep(t.combatUnit.id);
        }
        if (t.ownerId !== playerId) continue;
        if (t.district) upkeep += DISTRICT_GOLD_UPKEEP;
        if (t.city) {
            for (const id in PRODUCTION_DEFS) {
                if (PRODUCTION_DEFS[id].category === "building" && t.city[id]) upkeep += BUILDING_GOLD_UPKEEP;
            }
            for (const id in DISTRICT_BUILDING_DEFS) {
                // 💡 区域専用建造物は個別に維持費を上書きできる(工場2/発電所3種3、既定は工房などと同じ1。§24)。
                if (t.city[id]) upkeep += DISTRICT_BUILDING_DEFS[id].goldUpkeep ?? BUILDING_GOLD_UPKEEP;
            }
        }
    }
    // 💡 (バグ修正) 航空ユニットは tile.combatUnit ではなく city.airbase.units に配置されるため、
    //    上のループでは一切カウントされていなかった(=航空ユニットの維持費が常に0になっていた)。
    for (const { unit } of getAllBasedAirUnitsForPlayer(playerId, tiles)) {
        upkeep += getUnitGoldUpkeep(unit.id);
    }
    return upkeep;
}

/** ユニット1体の毎ターンの維持費(§23)。区域専用建造物(goldUpkeep)と同じく、個別に上書きできる
 *  (「うおｗ」はネタユニットのため維持費0固定)。 */
function getUnitGoldUpkeep(unitId) {
    const def = PRODUCTION_DEFS[unitId];
    return def?.goldUpkeep ?? Math.max(1, Math.ceil((def?.cost ?? 20) / UNIT_GOLD_UPKEEP_COST_DIVISOR));
}

/** この生産物が完成すると増える、毎ターンの維持費(§23)。労働者・ミサイルのように維持費の無い物は0。 */
export function getProductionGoldUpkeep(id) {
    const def = PRODUCTION_DEFS[id];
    if (def?.category === "building") return def.goldUpkeep ?? BUILDING_GOLD_UPKEEP;
    return def?.unitClass ? getUnitGoldUpkeep(id) : 0;
}

/** 区域、または区域専用建造物が完成すると増える、毎ターンの維持費(§23)。 */
export function getDistrictGoldUpkeep(kind, id) {
    return kind === "building" ? DISTRICT_BUILDING_DEFS[id]?.goldUpkeep ?? BUILDING_GOLD_UPKEEP : DISTRICT_GOLD_UPKEEP;
}

/**
 * 今生産中・建設中の物がすべて完成したあとの、1ターンのゴールド収支の見積もり(§23)。Botの着工判断に使う(§3-1)。
 * idleShare: 何も作っていない都市が稼ぐゴールドを、全都市の生産力の何割ぶん数えるか。0なら、全都市が忙しいときの収支になる。
 */
export function getProjectedNetGold(playerId, tiles, idleShare = IDLE_GOLD_FORECAST_SHARE) {
    syncTurnCaches();
    let known = upkeepCache.get(playerId);
    if (!known) {
        known = {
            upkeep: calculateGoldUpkeep(playerId, tiles),
            cityKeys: Object.keys(tiles).filter((key) => tiles[key].ownerId === playerId && tiles[key].city),
        };
        upkeepCache.set(playerId, known);
    }
    let net = -known.upkeep;
    for (const key of known.cityKeys) {
        const t = tiles[key];
        const yields = getCityCurrentYields(key, tiles);
        net += yields.gold + Math.floor(yields.production * IDLE_PRODUCTION_GOLD_SHARE * idleShare);
        if (t.city.production) net -= getProductionGoldUpkeep(t.city.production.id);
        const dc = t.city.districtConstruction;
        if (dc) net -= getDistrictGoldUpkeep(dc.kind, dc.id);
    }
    return net;
}

/** ゴールドが0未満(破産)なら、-10ごとに1体、コストの安いユニットから強制解散する(§23)。
 *  tilesを直接書き換えるため、呼び出し元でsetTilesを呼ぶこと。
 *  @returns {Array<{key:string, unit:any}>} 解散したユニットの一覧(空配列なら解散なし) */
function applyGoldBankruptcy(playerId, gold, tiles) {
    if (gold >= 0) return [];
    const disbandCount = Math.floor(-gold / BANKRUPTCY_GOLD_PER_DISBAND);
    if (disbandCount <= 0) return [];
    const candidates = [];
    for (const key in tiles) {
        const unit = tiles[key].combatUnit;
        if (unit?.ownerId === playerId) candidates.push({ key, unit });
    }
    // 💡 (バグ修正) 航空ユニット(city.airbase.units)は上のtile.combatUnitループでは拾えず、
    //    財政破綻の強制解散対象から漏れていたため、あわせて候補に加える。
    for (const { cityKey, city, unit } of getAllBasedAirUnitsForPlayer(playerId, tiles)) {
        candidates.push({ key: cityKey, unit, air: true, city });
    }
    candidates.sort((a, b) => (PRODUCTION_DEFS[a.unit.id]?.cost ?? 20) - (PRODUCTION_DEFS[b.unit.id]?.cost ?? 20));
    const disbanded = candidates.slice(0, disbandCount);
    for (const c of disbanded) {
        if (c.air) removeBasedAirUnit(c.city, c.unit);
        else tiles[c.key].combatUnit = null;
    }
    return disbanded;
}

/**
 * 自国の工業地帯(区域)にある工場・発電所の効果(§24)を1プレイヤーぶんまとめて処理する。
 * 対象は常に自国の都市のみ(範囲内でも他国の都市には一切影響しない)。cityProductionIncomes
 * (このターンの各都市の生産力。tickProduction/tickDistrictConstructionへ渡す直前の値)をその場で
 * 書き換える。燃料消費・CO2蓄積・原子炉の老朽化年数の加算という副作用も持つため、1ターンにつき
 * 1回だけ呼び出すこと(getCityCurrentYieldsのような prevue/表示専用の経路では呼ばない)。
 * 表示用に city.powerReceived(受給電力の合計)・city.powerSources(発電所ごとの内訳、
 * { plantLabel, fromCityName, amount }の配列)も毎回リセットしてから書き込む(ui.js参照)。
 * @returns {number} このプレイヤーの発電所(原子力のownCityBonus)による追加科学力の合計
 */
function applyIndustrialInfrastructure(playerId, player, tiles, playerCities, cityProductionIncomes, summaryReport) {
    // 💡 電力受給量は表示用に city.powerReceived/powerSources へ毎ターン保存し直す(§24)。
    //    まず全都市を0/空配列にリセットしてから、発電所の供給分があれば後段で上書きする
    //    (industrialTilesが無い/発電所が消えた場合にも古い値が残らないようにするため)。
    for (const c of playerCities) { c.tile.city.powerReceived = 0; c.tile.city.powerSources = []; }

    const playerCityKeys = new Set(playerCities.map(c => c.key));
    const industrialTiles = [];
    for (const key in tiles) {
        const t = tiles[key];
        if (t.ownerId === playerId && t.district?.id === "industrialZone" && t.belongsToCityKey) {
            const [tx, tz] = key.split(",").map(Number);
            industrialTiles.push({ tx, tz, ownCityKey: t.belongsToCityKey, city: tiles[t.belongsToCityKey]?.city });
        }
    }
    if (!industrialTiles.length) return 0;

    let extraScience = 0;
    const cityPowerReceived = {};
    const cityPowerSources = {};

    // 💡 フェーズ1: 発電所(燃料消費・CO2蓄積・自都市ボーナス・範囲内の自国都市への電力供給)。
    //    工場のボーナス計算(フェーズ2)が電力量を参照するため、先に全ての発電所を処理しておく。
    for (const it of industrialTiles) {
        const city = it.city;
        if (!city) continue;
        // 💡 老朽化年数は発電の成否に関わらず、原子力発電所が存在するだけで毎ターン進む。
        //    その年数に応じた確率でメルトダウン事故が発生する(§24)。都市を消滅させるほどの
        //    威力にはせず、Math.max(1,...)でHP・人口は必ず1以上残す(致命傷にはしない設計)。
        //    原子炉自体は失われる(再建は満額コストの新規建設)。
        if (city.nuclearPowerPlant) {
            city.nuclearPowerPlantAge = (city.nuclearPowerPlantAge ?? 0) + 1;
            if (Math.random() * 100 < getMeltdownRisk(city.nuclearPowerPlantAge)) {
                city.hp = Math.max(1, (city.hp ?? CITY_MAX_HP) - Math.round(CITY_MAX_HP * 0.5));
                city.population = Math.max(1, city.population - 1);
                city.nuclearPowerPlant = false;
                city.nuclearPowerPlantAge = undefined;
                broadcast(tr(`§4*** [Meltdown] 【${city.name}】で原子炉のメルトダウンが発生しました！ (都心HP半減、人口-1、原子炉は失われました) ***`, `§4*** [Meltdown] A reactor meltdown occurred in [${city.name}]! (City center HP halved, population -1, reactor lost) ***`));
            }
        }

        // 💡 (簡素化) 発電所IDを直書きせず、exclusiveGroup:"powerPlant"を持つ定義から動的に導出する
        //    (districts.jsのtickDistrictConstructionの排他切り替えロジックと同じ導出元を使うことで、
        //    将来4つ目の発電所を追加してもここの修正が不要になる)。
        const plantId = Object.keys(DISTRICT_BUILDING_DEFS).find(id => DISTRICT_BUILDING_DEFS[id].exclusiveGroup === "powerPlant" && city[id]);
        if (!plantId) continue;
        const def = DISTRICT_BUILDING_DEFS[plantId];

        const stock = player?.getDynamicProperty(def.fuelResource) ?? 0;
        if (stock < 1) {
            summaryReport.push(tr(`§7[Power]【${city.name}】の${def.label}は燃料「${def.fuelLabel}」が不足しているため、今ターンは発電されませんでした。`, `§7[Power] The ${def.label} in [${city.name}] generated no power this turn due to a shortage of fuel "${def.fuelLabel}".`));
            continue;
        }
        player.setDynamicProperty(def.fuelResource, stock - 1);
        player.setDynamicProperty("strategic_co2", (player.getDynamicProperty("strategic_co2") ?? 0) + (def.co2PerTurn ?? 0));

        if (def.ownCityBonus?.production) cityProductionIncomes[it.ownCityKey] = (cityProductionIncomes[it.ownCityKey] ?? 0) + def.ownCityBonus.production;
        if (def.ownCityBonus?.science) extraScience += def.ownCityBonus.science;

        for (const neighbor of getTileEntriesWithin(it.tx, it.tz, tiles, INDUSTRIAL_RANGE)) {
            const neighborKey = `${neighbor.tx},${neighbor.tz}`;
            if (!playerCityKeys.has(neighborKey)) continue;
            cityPowerReceived[neighborKey] = (cityPowerReceived[neighborKey] ?? 0) + def.powerOutput;
            (cityPowerSources[neighborKey] ??= []).push({ plantLabel: def.label, fromCityName: city.name, amount: def.powerOutput });
        }
    }

    for (const c of playerCities) {
        c.tile.city.powerReceived = cityPowerReceived[c.key] ?? 0;
        c.tile.city.powerSources = cityPowerSources[c.key] ?? [];
    }

    // 💡 フェーズ2: 工場。範囲内の自国都市の生産力+8、工場の所属都市が受け取っている電力2ごとに
    //    さらに+3(所属都市自身も範囲内なら、そこにも同じルールでボーナスが乗る)。
    for (const it of industrialTiles) {
        if (!it.city?.factory) continue;
        const power = cityPowerReceived[it.ownCityKey] ?? 0;
        const bonus = FACTORY_BASE_PRODUCTION + 3 * Math.floor(power / 2);
        for (const neighbor of getTileEntriesWithin(it.tx, it.tz, tiles, INDUSTRIAL_RANGE)) {
            const neighborKey = `${neighbor.tx},${neighbor.tz}`;
            if (!playerCityKeys.has(neighborKey)) continue;
            cityProductionIncomes[neighborKey] = (cityProductionIncomes[neighborKey] ?? 0) + bonus;
        }
    }

    return extraScience;
}

/**
 * 天災イベント。自国のCO2蓄積量(strategic_co2)が閾値を超えていると、毎ターン一定確率で
 * ランダムな自国の都市に「干ばつ」が発生し、蓄積食料の一部を失う。CO2を出していない
 * プレイヤーには一切影響しない(applyIndustrialInfrastructureと同じ「原因が無ければ
 * 完全に無関係」という設計方針)。都市を詰ませない(foodStorageは0未満にならない)ため、
 * 原子力事故と違い都心HP・人口には影響しない、比較的軽い一回性イベント。
 */
function applyClimateDisasters(playerId, player, playerCities, summaryReport) {
    if (!playerCities.length) return;
    const co2 = player?.getDynamicProperty("strategic_co2") ?? 0;
    if (co2 < CLIMATE_DISASTER_CO2_THRESHOLD) return;

    const chance = Math.min(CLIMATE_DISASTER_CHANCE_CAP, Math.floor((co2 - CLIMATE_DISASTER_CO2_THRESHOLD) / 50) * CLIMATE_DISASTER_CHANCE_PER_50_CO2);
    if (Math.random() * 100 >= chance) return;

    const target = playerCities[Math.floor(Math.random() * playerCities.length)];
    const city = target.tile.city;
    const lost = Math.min(city.foodStorage ?? 0, CLIMATE_DISASTER_FOOD_LOSS);
    city.foodStorage = Math.max(0, (city.foodStorage ?? 0) - CLIMATE_DISASTER_FOOD_LOSS);
    broadcast(tr(`§6*** [Drought] 【${city.name}】で異常気象による干ばつが発生しました！ (CO2蓄積:${co2}、蓄積食料-${lost}) ***`, `§6*** [Drought] Extreme weather caused a drought in [${city.name}]! (CO2 accumulated: ${co2}, stored food -${lost}) ***`));
    summaryReport.push(tr(`§6[Drought]【${city.name}】干ばつにより蓄積食料が${lost}失われました。`, `§6[Drought] [${city.name}] lost ${lost} stored food to the drought.`));
}

// 💡 マスごとのブロックの集計の控え。ブロックを読むのはMinecraft本体とのやり取りで重いのに、
//    Botの1手番や施設の予測では、同じマスを何十回も読み直していた。同じtickの中では1回読めば足りる。
//    プレイヤーが置いたブロックは、次のtickで読み直すので効く。スクリプトがマスのブロックを置き換えるときは
//    同じtickのうちに変わるので、forgetTileBlocks を呼ぶこと。
const blockCounts = new Map();
let blockCountsTick = -1;

/** マスのブロックをスクリプトが置き換えたときに呼ぶ。次に数えるときに読み直す。 */
export function forgetTileBlocks(tx, tz) {
    blockCounts.delete(`${tx},${tz}`);
}

/** マスの資源と、置いてあるブロックによる食料・生産力の上乗せ(§6)。 */
function countCheatingBlocks(dimension, tiles, tx, tz, config) {
    const key = `${tx},${tz}`;
    const resource = tiles[key]?.resource;
    let extraFood = resource === "wheat" || resource === "fish" ? 1 : 0;
    let extraProd = ["iron", "coal", "diamonds", "gold_ore"].includes(resource) ? 1 : 0;
    if (!config) return { extraFood, extraProd };

    if (blockCountsTick !== system.currentTick) {
        blockCounts.clear();
        blockCountsTick = system.currentTick;
    }
    let counted = blockCounts.get(key);
    if (!counted) {
        counted = readCheatingBlocks(dimension, tx, tz, config);
        blockCounts.set(key, counted);
    }
    extraFood += counted.extraFood;
    extraProd += counted.extraProd;
    return { extraFood, extraProd };
}

// 置いてあると産出が増えるブロック(§6)。
const YIELD_BLOCKS = {
    "minecraft:wheat": { food: 1, production: 0 },
    "minecraft:hay_block": { food: 1, production: 0 },
    "minecraft:iron_ore": { food: 0, production: 1 },
    "minecraft:gold_ore": { food: 0, production: 1 },
    "minecraft:magma": { food: 0, production: 2 },
};
const YIELD_BLOCK_FILTER = { includeTypes: Object.keys(YIELD_BLOCKS) };

function readCheatingBlocks(dimension, tx, tz, config) {
    let extraFood = 0, extraProd = 0;
    const from = { x: config.originX + tx * TILE_SIZE, y: config.ySurface, z: config.originZ + tz * TILE_SIZE };
    const to = { x: from.x + TILE_SIZE - 1, y: from.y + 2, z: from.z + TILE_SIZE - 1 };
    // 💡 75個を1個ずつ読まず、当てはまるブロックの場所だけを1回で受け取る。読み込まれていない場所は数えない。
    const found = dimension.getBlocks(new BlockVolume(from, to), YIELD_BLOCK_FILTER, true);
    for (const location of found.getBlockLocationIterator()) {
        const added = YIELD_BLOCKS[dimension.getBlock(location)?.typeId];
        if (!added) continue;
        extraFood += added.food;
        extraProd += added.production;
    }
    return { extraFood, extraProd };
}

/** 人口を割り当てる順番を決める、マス1つの価値(§6)。マスの食料+生産力と、そのマスの施設の産出の合計。 */
function getWorkedTileWorth(t, tiles) {
    let worth = (t.tile.foodYield ?? 0) + (t.tile.productionYield ?? 0);
    if (!t.tile.facility) return worth;
    for (const yields of [getFacilityFlatYields([t]), getFacilityResourceYields([t]), getFacilityAdjacencyYields([t], tiles)]) {
        for (const key in yields) worth += yields[key];
    }
    return worth;
}

function getAssignedTilesForPlayer(playerId, tiles) {
    syncTurnCaches();
    const cached = cityAssignmentCache.get(playerId);
    if (cached) return cached;
    const cities=[], owned=[];
    for(const key in tiles){const t=tiles[key];if(t.ownerId!==playerId)continue;const [tx,tz]=key.split(",").map(Number);owned.push({key,tile:t,tx,tz});if(t.city)cities.push({key,tx,tz});}
    const byCity=new Map(cities.map(c=>[c.key,[]]));
    if(cities.length){for(const t of owned){let min=Infinity,nearest=null;for(const c of cities){const d=Math.abs(t.tx-c.tx)+Math.abs(t.tz-c.tz);if(d<min){min=d;nearest=c.key;}}if(nearest)byCity.get(nearest).push(t);}}
    for(const list of byCity.values()){for(const t of list)t.worth=getWorkedTileWorth(t,tiles);list.sort((a,b)=>b.worth-a.worth);}
    cityAssignmentCache.set(playerId,byCity);
    return byCity;
}

export function getCityCurrentYields(cityKey, tiles) {
    syncTurnCaches();
    const cityTile=tiles[cityKey]; if(!cityTile?.city)return{food:0,production:1,oil:0,faith:0,iron:0,science:0,horse:0,gold:0,coal:0,uranium:0};
    const cached=cityYieldCache.get(cityKey); if(cached)return cached;
    const assignedTiles=getAssignedTilesForPlayer(cityTile.ownerId,tiles).get(cityKey)??[];
    const maxWorkers=Math.min(cityTile.city.population,assignedTiles.length);
    let food=0,production=0,oil=0,iron=0,science=0,gold=GOLD_BASE_PER_CITY,coal=0,uranium=0,faith=cityTile.city.population; // 💡 都心は毎ターン基礎ゴールド(§23。キャンプ/プランテーションとは別枠)
    // 💡 石油と同じく、石炭・ウランも専用施設なしで「資源のあるマスが労働されていれば毎ターン自動収入」
    //    (§24。発電所の燃料、ウランはミサイル/対空砲の生産にも消費される)。
    for(let i=0;i<maxWorkers;i++){const wt=assignedTiles[i].tile;food+=wt.foodYield??0;production+=wt.productionYield??0;if(wt.resource==="oil")oil++;if(wt.resource==="coal")coal++;if(wt.resource==="uranium")uranium++;if(isLuxuryResource(wt.resource))gold+=GOLD_PER_LUXURY_RESOURCE;}
    const config=getMapConfig(),dimension=world.getDimension("overworld");
    for(const t of assignedTiles){const c=countCheatingBlocks(dimension,tiles,t.tx,t.tz,config);food+=c.extraFood;production+=c.extraProd;}
    const ownerHandle=getCivStorageHandle(cityTile.ownerId);
    if(ownerHandle&&hasCompletedProgress(ownerHandle,"civic","codeOfLaws"))food++;
    // 💡 CO2による環境ペナルティ(§24)。倍率適用前のfoodから引くことで、他の産出量と同じく
    //    §6の産出倍率が自動的に乗る(個別の特別扱い不要)。
    const co2=ownerHandle?.getDynamicProperty("strategic_co2")??0;
    if(co2>0)food-=Math.min(CO2_FOOD_PENALTY_CAP,Math.floor(co2/CO2_FOOD_PENALTY_PER));
    const [cityTx,cityTz]=cityKey.split(",").map(Number);
    // 💡 施設/区域/建造物/区域専用建造物のflatYields・隣接ボーナス・人口比例ボーナスは、
    //    いずれも { food, production, oil, faith, iron } の一部を返す同じ形なので、まとめてループで合算する
    //    (新しいボーナス源を追加しても、ここに1行足すだけでよい)。
    // 💡 施設の産出は、人口が働いているマスの分だけ入る(§9)。区域は人口に関係なく働く。
    const workedTiles=assignedTiles.slice(0,maxWorkers);
    const facilityFlatYields=getFacilityFlatYields(workedTiles);
    const sources=[
        getFlagFlatYields(cityTile.city,PRODUCTION_DEFS,"building"),
        getDistrictBuildingFlatYields(cityTile.city),
        getBuildingAdjacencyYields(cityTx,cityTz,tiles,cityTile.city,PRODUCTION_DEFS),
        getFacilityAdjacencyYields(workedTiles,tiles),
        facilityFlatYields,
        getFacilityResourceYields(workedTiles),
        getDistrictAdjacencyYields(assignedTiles,tiles),
        getDistrictFlatYields(assignedTiles),
        getDistrictPopulationYields(assignedTiles,cityTile.city.population),
    ];
    const totals={food,production,oil,faith,iron,science,horse:0,gold,coal,uranium};
    for(const src of sources)for(const key of YIELD_KEYS)totals[key]+=src[key]??0;
    const multiplier=getMatchSettings().yieldMultiplier??DEFAULT_YIELD_MULTIPLIER;
    const result={};
    for(const key of YIELD_KEYS)result[key]=(key==="production"?Math.max(1,totals[key]):totals[key])*multiplier;
    // 💡 getCityGoldBreakdownがfacilityGoldの内訳を再計算せずに済むよう、キャッシュされるresultに
    //    直接載せておく(assignedTilesに対するgetFacilityFlatYieldsの再走査を避ける)。
    result._facilityGold=(facilityFlatYields.gold??0)*multiplier;
    // 💡 交易路のfood/goldボーナス(route.bonus/goldBonusは接続時点で既にmultiplier込み)は、
    //    ここで最終結果に直接足す(totalsの時点で足すと上のmultiplierが二重に掛かってしまう)。
    const tradeBonus=getCityTradeBonus(cityKey,tiles);
    result.food+=tradeBonus.food;
    result.gold+=tradeBonus.gold;
    cityYieldCache.set(cityKey,result);return result;
}

/** 人口が1増えるのに必要な、食料の貯留量(§6)。 */
export function getGrowthThreshold(city) {
    return 10 + (city.population - 1) * 2;
}

/** 都市が1ターンに食べる食料(§6)。 */
function getFoodConsumption(city) {
    return city.population + (PRODUCTION_DEFS[city.production?.id]?.extraUpkeep ?? 0);
}

/**
 * 表示用: 今の食料と貯留のまま変わらない場合の、人口の見込み(§18)。
 * @returns {{ kind: "shortage"|"housing"|"stalled" } | { kind: "growing", turns: number }}
 */
export function getGrowthForecast(cityKey, tiles) {
    const { city } = tiles[cityKey];
    const net = getCityCurrentYields(cityKey, tiles).food - getFoodConsumption(city);
    if (net < 0) return { kind: "shortage" };
    if (city.population >= city.housing) return { kind: "housing" };
    const missing = getGrowthThreshold(city) - (city.foodStorage ?? 0);
    if (missing > 0 && net === 0) return { kind: "stalled" };
    return { kind: "growing", turns: missing > 0 ? Math.ceil(missing / net) : 1 };
}

/** 表示用: この都市で、人口が働いているマスのキー("x,z")の集まり(§6)。 */
export function getWorkedTileKeys(cityKey, tiles) {
    const city = tiles[cityKey]?.city;
    const assigned = city ? getAssignedTilesForPlayer(tiles[cityKey].ownerId, tiles).get(cityKey) ?? [] : [];
    return new Set(assigned.slice(0, city?.population ?? 0).map((t) => t.key));
}

/**
 * 表示用: マスを差し替えたら、国全体の毎ターンの産出がいくら変わるか(§18「都市の地図」)。
 * 実際の産出と同じ計算を差し替えの前後で行うので、働くマスの入れ替わりや、隣の区域が受け取る分も入る。tilesは書き換えない。
 * 維持費と、発電所・工場の分(§24)は入らない。
 * @param {string} playerId
 * @param {any} tiles 全タイルデータ
 * @param {{key: string, tile: any}[]} changes 1つずつ別々に試す差し替え
 * @returns {{[yieldKey: string]: number}[]} changesと同じ順の増減。変わらない種類は入れない
 */
export function previewYieldGains(playerId, tiles, changes) {
    // 💡 産出に関わるのは自国のマスと、その隣だけ。全マスを候補の数だけ読むと重いので、先に絞る。
    const nearKeys = new Set();
    const cityKeys = [];
    for (const key in tiles) {
        if (tiles[key].ownerId !== playerId) continue;
        const [tx, tz] = key.split(",").map(Number);
        nearKeys.add(key);
        for (const e of getTileEntriesWithin(tx, tz, tiles, 1)) nearKeys.add(`${e.tx},${e.tz}`);
        if (tiles[key].city) cityKeys.push(key);
    }
    // 💡 並び順は元のtilesのままにする。価値が同じマスのどれで人が働くかは並び順で決まるので、変えると予測がずれる。
    const near = {};
    for (const key in tiles) if (nearKeys.has(key)) near[key] = tiles[key];
    const total = (map) => {
        invalidateTurnCaches();
        const sum = {};
        for (const cityKey of cityKeys) {
            const yields = getCityCurrentYields(cityKey, map);
            for (const key of YIELD_KEYS) sum[key] = (sum[key] ?? 0) + (yields[key] ?? 0);
        }
        return sum;
    };
    try {
        const before = total(near);
        return changes.map(({ key, tile }) => {
            const after = total({ ...near, [key]: tile });
            const gain = {};
            for (const y of YIELD_KEYS) if (after[y] !== before[y]) gain[y] = after[y] - before[y];
            return gain;
        });
    } finally {
        invalidateTurnCaches(); // 試しに置いた値を、本物の産出として残さない
    }
}

/**
 * 表示用: 指定した都市のゴールド産出量(§23)の内訳を返す。getCityCurrentYieldsのgold算出
 * ロジックのうち「都心の基礎+3」「高級資源のあるマス(労働時)+3ずつ」「施設(キャンプ/
 * プランテーション等)のflatYields.gold」を個別に再計算して返す。何も作っていない都市では、余った
 * 生産力から入るゴールド(idle)も足す。idleを除いた合計は必ず
 * getCityCurrentYields(cityKey,tiles).gold と一致させ、まだ内訳化していない将来のゴールド
 * 産出源(建造物/区域など)が追加された場合も other に差分として現れるようにする。
 * @returns {{ base: number, luxuryCount: number, luxuryGold: number, facilityGold: number, other: number, idle: number, total: number }}
 */
export function getCityGoldBreakdown(cityKey, tiles) {
    const yields = getCityCurrentYields(cityKey, tiles);
    const cityTile = tiles[cityKey];
    if (!cityTile?.city) return { base: 0, luxuryCount: 0, luxuryGold: 0, facilityGold: 0, other: 0, idle: 0, total: 0 };

    const assignedTiles = getAssignedTilesForPlayer(cityTile.ownerId, tiles).get(cityKey) ?? [];
    const maxWorkers = Math.min(cityTile.city.population, assignedTiles.length);
    let luxuryCount = 0;
    for (let i = 0; i < maxWorkers; i++) {
        if (isLuxuryResource(assignedTiles[i].tile.resource)) luxuryCount++;
    }

    const multiplier = getMatchSettings().yieldMultiplier ?? DEFAULT_YIELD_MULTIPLIER;
    const base = GOLD_BASE_PER_CITY * multiplier;
    const luxuryGold = luxuryCount * GOLD_PER_LUXURY_RESOURCE * multiplier;
    // 💡 getCityCurrentYieldsが既に計算済みのfacilityFlatYieldsをキャッシュ済みresultに
    //    載せて(_facilityGold)いるので、ここでassignedTilesを再走査しない。
    const facilityGold = yields._facilityGold ?? 0;
    const other = yields.gold - base - luxuryGold - facilityGold;
    const idle = getIdleOutput(cityKey, tiles, yields.production).gold;
    return { base, luxuryCount, luxuryGold, facilityGold, other, idle, total: yields.gold + idle };
}

/** getCityGoldBreakdown()の結果を「都心+3、高級資源x2+6」のような表示用テキストに整形する。 */
export function formatGoldBreakdownText(b) {
    const parts = [tr(`都心+${b.base}`, `Center +${b.base}`)];
    if (b.luxuryGold > 0) parts.push(tr(`高級資源x${b.luxuryCount}+${b.luxuryGold}`, `Luxury x${b.luxuryCount} +${b.luxuryGold}`));
    if (b.facilityGold > 0) parts.push(tr(`施設+${b.facilityGold}`, `Facilities +${b.facilityGold}`));
    if (b.other > 0) parts.push(tr(`他+${b.other}`, `Other +${b.other}`));
    if (b.idle > 0) parts.push(tr(`余った生産力+${b.idle}`, `Unused production +${b.idle}`));
    return parts.join(tr("、", ", "));
}

export function connectTradeRoutes(ownerKey,city,tiles){const multiplier=getMatchSettings().yieldMultiplier??DEFAULT_YIELD_MULTIPLIER;const originOwnerId=tiles[ownerKey]?.ownerId;const [ox,oz]=ownerKey.split(",").map(Number);let minDist=Infinity,nearest=[];for(const key in tiles){if(key===ownerKey)continue;const t=tiles[key];if(!t.city)continue;const [tx,tz]=key.split(",").map(Number),dist=Math.abs(ox-tx)+Math.abs(oz-tz);if(dist<minDist){minDist=dist;nearest=[key];}else if(dist===minDist)nearest.push(key);}city.tradingPost.routes=[];for(const targetKey of nearest){const targetCity=tiles[targetKey].city;let baseTurns=minDist,bonus=2*multiplier;if(targetCity.tradingPost?.status==="active"){if(baseTurns===1)bonus=4*multiplier;else baseTurns=Math.max(1,Math.floor(baseTurns/2));}
    // 💡 接続先の都市にキャンパス(区域)があれば、この交易路の科学力ボーナスを追加する
    //    (processPlayerTurnStartが route.scienceBonus を読んで技術ポイントに合算する)。
    const scienceBonus=hasCityDistrict(targetKey,"campus",tiles)?1*multiplier:0;
    // 💡 対外交易(接続先が別の国家)は通常の2倍のゴールドボーナス。他国と交易する動機付け。
    const isForeign=tiles[targetKey].ownerId!==originOwnerId;
    const goldBonus=(isForeign?2:1)*multiplier;
    city.tradingPost.routes.push({targetKey,remainingTurns:baseTurns,bonus,scienceBonus,goldBonus});}}

export function calculateCityFoodIncomes(playerId){const tiles=getTiles(),cities=[],owned=[];for(const key in tiles){const tile=tiles[key];if(tile.ownerId!==playerId)continue;const [tx,tz]=key.split(",").map(Number);if(tile.city)cities.push({key,tile,tx,tz,assignedCount:0});owned.push({key,tile,tx,tz,assignedCities:[]});}const incomes={};for(const c of cities)incomes[c.key]=0;if(!cities.length)return incomes;for(const t of owned){let min=Infinity,nearest=[];for(const c of cities){const d=Math.abs(t.tx-c.tx)+Math.abs(t.tz-c.tz);if(d<min){min=d;nearest=[c];}else if(d===min)nearest.push(c);}t.assignedCities=nearest;for(const c of nearest)c.assignedCount++;}for(const t of owned){let left=t.tile.foodYield??1;if(!t.assignedCities.length)continue;t.assignedCities.sort((a,b)=>a.assignedCount-b.assignedCount);let i=0;while(left-->0){const c=t.assignedCities[i++%t.assignedCities.length];incomes[c.key]=(incomes[c.key]??0)+1;}}for(const key in tiles){const t=tiles[key];if(t.city?.tradingPost?.status==="active"&&t.city.tradingPost.routes)for(const route of t.city.tradingPost.routes){if(t.ownerId===playerId)incomes[key]=(incomes[key]??0)+route.bonus;if(tiles[route.targetKey]?.ownerId===playerId)incomes[route.targetKey]=(incomes[route.targetKey]??0)+route.bonus;}}return incomes;}

export function destroyCity(tiles,cityKey,config,dimension){const target=tiles[cityKey];if(!target?.city)return;const playerId=target.ownerId;
    loseSpaceProgram(target.city,target.ownerName??tr("不明な国家", "Unknown civ"));
    // 💡 世界遺産(新要素): 建設中だった都市が消滅(食料不足/ミサイル)した場合、予約を解放
    //    しないと誰も二度と建設できない遺産になってしまうため、ここで解放する。
    // 💡 (バグ修正) 建設中(city.production)だけでなく完成済みの世界遺産(city.pyramids等)も
    //    この都市が消滅すると同時に永久ロックされてしまっていたため、あわせて解放する。
    const productionId=target.city.production?.id;
    if(productionId&&PRODUCTION_DEFS[productionId]?.isWonder)releaseWonder(productionId,playerId);
    releaseCityCompletedWonders(target.city,playerId);
    const construction=target.city.districtConstruction;
    const cities=[];for(const key in tiles){const t=tiles[key];if(t.ownerId===playerId&&t.city&&key!==cityKey){const [x,z]=key.split(",").map(Number);cities.push({key,x,z});}}
    // 都市一覧を1回だけ作り、各所有タイルについて「破壊都市への距離が、生存都市も含めた最短距離と
    // 同着(タイあり)かどうか」を判定する。同着なら(生存都市が単独最短でない限り)所有権を失う。
    const [cx,cz]=cityKey.split(",").map(Number);
    for(const key in tiles){const t=tiles[key];if(t.ownerId!==playerId)continue;const [x,z]=key.split(",").map(Number);const targetDist=Math.abs(x-cx)+Math.abs(z-cz);let min=targetDist;for(const c of cities){const d=Math.abs(x-c.x)+Math.abs(z-c.z);if(d<min)min=d;}if(min===targetDist){t.ownerId=null;t.ownerName=null;t.city=null;}}
    // 💡 この都市に帰属していたマスの帰属先を未定に戻す(消えた都市を指したままだと、領有が続くマスで
    //    施設・区域・伐採が二度とできなくなる)。建設中だった区域の目印も外す。
    for(const key in tiles)if(tiles[key].belongsToCityKey===cityKey)tiles[key].belongsToCityKey=null;
    if(construction&&construction.kind!=="building"&&tiles[construction.tileKey])delete tiles[construction.tileKey].underDistrictConstruction;
    if(dimension){const baseX=config.originX+cx*TILE_SIZE+2,baseZ=config.originZ+cz*TILE_SIZE+2;dimension.getBlock({x:baseX,y:config.ySurface+1,z:baseZ})?.setPermutation(BlockPermutation.resolve("minecraft:air"));forgetTileBlocks(cx,cz);}
    target.city=null;target.ownerId=null;target.ownerName=null;
}

function getAliveCivIds(turn,tiles){const alive=new Set();for(const key in tiles){const t=tiles[key];if(t.city&&t.ownerId)alive.add(t.ownerId);}return(Array.isArray(turn?.playerOrder)?turn.playerOrder:[]).filter(id=>alive.has(id));}
function hasEverFoundedCapital(civId){const h=getCivStorageHandle(civId);return!!h&&h.getDynamicProperty("civ:hasFoundedCapital")===true;}
function awardVictoryPoints(civIds){for(const id of civIds){const h=getCivStorageHandle(id);if(!h)continue;h.setDynamicProperty("civ:victoryPoints",(h.getDynamicProperty("civ:victoryPoints")??0)+1);}}
// 💡 commands.js のゴールドによる即時購入(cmdRushBuyProduction)がtickProduction呼び出しの
//    ctxを組み立てる際、通常のターン経過による完成(processPlayerTurnStart内)と全く同じ
//    isAllied判定を再利用できるようexportしている。
export function isAlliedOrSameCiv(a,b){if(!a||!b)return false;if(a===b)return true;const h=getCivStorageHandle(a);return!!h&&getRelation(h,b)==="alliance";}
/**
 * 都市の詳しい情報(人口・生産など)を見てよいか(§18)。見られるのは自国と同盟国の都市だけ。
 * この試合に参加していない観戦者は、有利不利に関係しないので、どの都市でも見られる。
 */
export function canSeeCityDetails(viewerId, ownerId, turn = getTurnState()) {
    if (!Array.isArray(turn?.playerOrder) || !turn.playerOrder.includes(viewerId)) return true;
    return !ownerId || isAlliedOrSameCiv(viewerId, ownerId);
}
function areAllMutuallyAllied(ids){for(let i=0;i<ids.length;i++){const h=getCivStorageHandle(ids[i]);if(!h)return false;for(let j=0;j<ids.length;j++)if(i!==j&&getRelation(h,ids[j])!=="alliance")return false;}return true;}
/** 都市を持つ国それぞれの、国家主流宗教(§11)。 */
function getNationalReligions(aliveIds,tiles){const by={};for(const id of aliveIds)by[id]=[];for(const key in tiles){const t=tiles[key];if(t.city&&by[t.ownerId])by[t.ownerId].push({key,tile:t});}return Object.fromEntries(aliveIds.map(id=>[id,getNationalDominantReligion(by[id])]));}
function checkReligiousVictory(aliveIds,tiles){const religions=getNationalReligions(aliveIds,tiles);for(const id of aliveIds){const h=getCivStorageHandle(id);if(h&&hasFoundedReligion(h)&&aliveIds.every(x=>religions[x]===id))return id;}return null;}

// 💡 宗教勝利が成立し始めるターン(§16)。都市が1つずつしか無い序盤に、布教1回で決着するのを防ぐ。
const RELIGIOUS_VICTORY_MIN_TURN = 50;
const RELIGIOUS_VICTORY_HOLD_TURNS = 10; // 条件を満たしてから勝つまでに保つターン数。他国が防ぐ時間になる(§16)
const TURN_LIMIT_NOTICE_TURNS = 10; // 残りがこのターン数になったら全員へ知らせる(§16)
const ALLIANCE_VICTORY_MIN_CIVS = 4; // 同盟勝利がある試合の、最初の参加国の数(§16)
const SCORE_PER_CITY = 5;
const SCORE_PER_POPULATION = 2;
const SCORE_PER_PROGRESS = 3; // 取得した技術・社会制度1つあたり

/**
 * この試合で実際に使うターン数の上限。0は上限なし。参加国が1つだけの試合は、設定に関係なく上限なしとして扱う(§16)。
 * 判定と表示(ターン数、お知らせ、得点)が食い違わないよう、必ずこの関数を通す。
 */
export function getActiveTurnLimit() {
    if ((getTurnState().playerOrder?.length ?? 0) < 2) return 0;
    return Math.max(0, Math.floor(Number(getMatchSettings().turnLimit) || 0));
}

/** 取得した技術と社会制度の数。オフラインの国は、最後の手番開始時に記録した数を使う。 */
function getProgressCount(civId) {
    const handle = getCivStorageHandle(civId);
    if (!handle) return getTurnState().progressCounts?.[civId] ?? 0;
    return getProgressState(handle, "technology").completed.length + getProgressState(handle, "civic").completed.length;
}

/** オフラインになっても得点を計算できるよう、技術・社会制度の数をターン状態へ記録する(変わったときだけ書く)。 */
function recordProgressCount(civId) {
    const turn = getTurnState(), count = getProgressCount(civId);
    if ((turn.progressCounts?.[civId] ?? 0) === count) return;
    turn.progressCounts = { ...turn.progressCounts, [civId]: count };
    setTurnState(turn);
}

/**
 * 都市を持つ参加国の得点(§16)を高い順に返す。同点の国は同じ順位になる。
 * @returns {{ id: string, name: string, score: number, rank: number, cityPoints: number, populationPoints: number, progressPoints: number }[]} 〜Points は得点の内訳
 */
export function getCivScores(tiles = getTiles()) {
    const byId = new Map();
    for (const key in tiles) {
        const t = tiles[key];
        if (!t.city || !t.ownerId) continue;
        const c = byId.get(t.ownerId) ?? { cities: 0, population: 0, ownerName: t.ownerName };
        c.cities++;
        c.population += t.city.population ?? 0;
        byId.set(t.ownerId, c);
    }
    const scores = [];
    for (const id of getTurnState().playerOrder ?? []) {
        const c = byId.get(id);
        if (!c) continue;
        const cityPoints = c.cities * SCORE_PER_CITY, populationPoints = c.population * SCORE_PER_POPULATION, progressPoints = getProgressCount(id) * SCORE_PER_PROGRESS;
        const score = cityPoints + populationPoints + progressPoints;
        scores.push({ id, name: resolveCivName(id) ?? c.ownerName ?? tr("不明な国家", "Unknown civ"), score, rank: 1, cityPoints, populationPoints, progressPoints });
    }
    scores.sort((a, b) => b.score - a.score);
    for (const s of scores) s.rank = 1 + scores.filter(o => o.score > s.score).length;
    return scores;
}

/** ターン数の上限を超えていれば、得点が最も高い国(同点なら全て)を勝者にして試合を終える(§16)。 */
function checkTimeLimit(tiles) {
    const turn = getTurnState(), limit = getActiveTurnLimit();
    if (!turn.started || !limit || turn.turnNumber <= limit) return false;
    const scores = getCivScores(tiles);
    if (!scores.length) {
        // 💡 全員が首都を置かないまま上限を超えた場合。お知らせどおり必ず終わらせる。
        broadcastLocalized(tr(`§6*** ${limit}ターンが終了！ 都市を持つ国が無いため、勝者なしで試合を終えます。 ***`, `§6*** ${limit} turns are over! No civ has a city, so the match ends without a winner. ***`));
        resetGameState();
        return true;
    }
    const winners = scores.filter(s => s.rank === 1);
    awardVictoryPoints(winners.map(s => s.id));
    const names = winners.map(s => s.name).join(tr("、", ", "));
    broadcastLocalized(tr(`§6*** ${limit}ターンが終了！ §a【${names}】§6が得点${winners[0].score}で1位になりました！(時間切れ勝利、勝利ポイント+1) ***`, `§6*** ${limit} turns are over! §a[${names}]§6 finished first with ${winners[0].score} points! (Time victory, +1 victory point) ***`));
    for (const s of scores) broadcastLocalized(tr(`§e${s.rank}位: §f${s.name} §7- ${s.score}点`, `§e#${s.rank}: §f${s.name} §7- ${s.score} points`));
    resetGameState();
    return true;
}

/** 新しいターンに入ったとき、残り10ターンと最後のターンを全員へ知らせる(previousTurn: 進む前のターン)。 */
function announceTurnLimit(previousTurn) {
    const limit = getActiveTurnLimit(), now = getTurnState().turnNumber;
    if (!limit || now === previousTurn) return;
    if (previousTurn < limit && now === limit) {
        broadcast(tr("§6[Score] これが最後のターンです。全員の手番が終わると、得点で勝者が決まります。", "§6[Score] This is the final turn. The winner is decided by score once everyone has played."));
        return;
    }
    const noticeTurn = limit - TURN_LIMIT_NOTICE_TURNS + 1;
    if (previousTurn < noticeTurn && now >= noticeTurn && now < limit) {
        const left = limit - now + 1;
        broadcast(tr(`§6[Score] 残り${left}ターンです。${limit}ターン目が終わると、得点で勝者が決まります。`, `§6[Score] ${left} turns left. The winner is decided by score after turn ${limit}.`));
    }
}

/** 表示用のターン数。上限があれば「37/100」、無ければ「37」。 */
function formatTurnCount(turnNumber) {
    const limit = getActiveTurnLimit();
    return limit ? `${turnNumber}/${limit}` : `${turnNumber}`;
}

/** since ターン目に条件を満たした国が、そのまま保てば宗教勝利になるターン(§16)。 */
function getReligiousWinTurn(since) {
    return Math.max(since + RELIGIOUS_VICTORY_HOLD_TURNS, RELIGIOUS_VICTORY_MIN_TURN);
}

/**
 * 宗教勝利(§16)が今成立したかを返す(成立した国家のID、無ければnull)。条件を満たした国を
 * ターン状態(religiousHold)に記録し、満たしたときと崩れたときに全員へ知らせる。
 */
function updateReligiousHold(aliveIds, tiles) {
    const turn = getTurnState(), holderId = checkReligiousVictory(aliveIds, tiles), hold = turn.religiousHold ?? null;
    const nameOf = (id) => resolveCivName(id) ?? tr("不明な国家", "Unknown civ");
    if (hold && hold.id !== holderId) {
        turn.religiousHold = undefined;
        setTurnState(turn);
        broadcastLocalized(tr(`§d[Religion] 【${nameOf(hold.id)}】の宗教勝利の条件が崩れました。`, `§d[Religion] [${nameOf(hold.id)}] no longer meets the conditions for a Religious victory.`));
    }
    if (!holderId) return null;
    if (hold?.id !== holderId) {
        turn.religiousHold = { id: holderId, since: turn.turnNumber };
        setTurnState(turn);
        const winTurn = getReligiousWinTurn(turn.turnNumber);
        broadcastLocalized(tr(`§d[Religion] 【${nameOf(holderId)}】の宗教が全ての国に広まりました！ このまま${winTurn}ターン目まで保つと宗教勝利です。`, `§d[Religion] [${nameOf(holderId)}]'s religion has spread to every civ! If it holds until turn ${winTurn}, they win a Religious victory.`));
        return null;
    }
    return turn.turnNumber >= getReligiousWinTurn(hold.since) ? holderId : null;
}

/** 宇宙船が到着した国(§16の科学勝利)。複数あれば、先に打ち上げた国(同じターンなら手番が早い国)。無ければnull。 */
function getSpaceWinner(turn, tiles) {
    let best = null;
    for (const key in tiles) {
        const t = tiles[key];
        if (!t.city || getSpaceTurnsLeft(t.city) !== 0) continue;
        const launch = t.city.spaceLaunchTurn, order = turn.playerOrder.indexOf(t.ownerId);
        if (order < 0) continue;
        if (!best || launch < best.launch || (launch === best.launch && order < best.order)) best = { id: t.ownerId, launch, order };
    }
    return best?.id ?? null;
}

/** ターンが進んだときに、打ち上げ済みの宇宙船の残りターンを全員に知らせる(§16)。参加国が1つなら勝敗が無いので出さない。 */
function announceSpaceArrivals(previousTurn) {
    const turn = getTurnState();
    if (turn.turnNumber === previousTurn || turn.playerOrder.length < 2) return;
    const tiles = getTiles();
    for (const key in tiles) {
        const t = tiles[key], left = getSpaceTurnsLeft(t.city);
        if (left === null) continue;
        const place = key.replace(",", ", ");
        broadcastLocalized(tr(`§b[Space] 【${t.ownerName}】の火星移住船の到着まで、あと${left}ターンです。止めるには【${t.city.name}】(${place})を占領してください。`, `§b[Space] [${t.ownerName}]'s Mars Colony Ship arrives in ${left} turn(s). To stop it, capture [${t.city.name}] (${place}).`));
    }
}

/**
 * 勝利レースの画面(§18)に出す、国ごとの勝利までの近さ。得点の高い順で、都市を持たない国は最後。
 * 💡 判定(checkAndAnnounceVictory・checkTimeLimit)と同じ関数で数え、画面と勝敗がずれないようにする。
 * 試合中でないか、参加国が1つならnull(勝敗が無い)。
 */
export function getVictoryRace(tiles = getTiles()) {
    const turn = getTurnState();
    if (!turn.started || turn.playerOrder.length < 2) return null;
    const scores = getCivScores(tiles), aliveIds = scores.map((s) => s.id);
    const religions = Object.values(getNationalReligions(aliveIds, tiles));
    const space = {};
    for (const key in tiles) {
        const { city, ownerId } = tiles[key];
        if (!city || !aliveIds.includes(ownerId)) continue;
        const stage = getSpaceStage(city), working = !!PRODUCTION_DEFS[city.production?.id]?.spaceStage;
        if ((stage > 0 || working) && stage >= (space[ownerId]?.stage ?? 0)) space[ownerId] = { stage, working, turnsLeft: getSpaceTurnsLeft(city), cityName: city.name, cityKey: key };
    }
    const none = { stage: 0, working: false, turnsLeft: null, cityName: null, cityKey: null };
    const civs = scores.map((s) => {
        const handle = getCivStorageHandle(s.id), followers = religions.filter((id) => id === s.id).length;
        return { ...s, alive: true, space: space[s.id] ?? none, followers, founded: followers > 0 || (!!handle && hasFoundedReligion(handle)) };
    });
    for (const id of turn.playerOrder) {
        if (aliveIds.includes(id)) continue;
        civs.push({ id, name: resolveCivName(id) ?? tr("不明な国家", "Unknown civ"), score: 0, rank: 0, cityPoints: 0, populationPoints: 0, progressPoints: 0, alive: false, space: none, followers: 0, founded: false });
    }
    const hold = turn.religiousHold;
    return {
        turnNumber: turn.turnNumber, turnLimit: getActiveTurnLimit(), aliveCount: aliveIds.length, civs,
        hold: hold ? { id: hold.id, turnsLeft: Math.max(0, getReligiousWinTurn(hold.since) - turn.turnNumber) } : null,
        allianceAllowed: turn.playerOrder.length >= ALLIANCE_VICTORY_MIN_CIVS && aliveIds.length >= 2,
    };
}

export function checkAndAnnounceVictory(tiles){const turn=getTurnState();if(!turn.started||!Array.isArray(turn.playerOrder)||turn.playerOrder.length<2)return false;const allTiles=tiles??getTiles(),aliveIds=getAliveCivIds(turn,allTiles);if(!aliveIds.length)return false;if(turn.playerOrder.some(id=>!turn.foundedCapitals?.[id]&&!aliveIds.includes(id)&&!hasEverFoundedCapital(id)))return false;if(aliveIds.length===1){const n=resolveCivName(aliveIds[0])??tr("不明な国家", "Unknown civ");awardVictoryPoints(aliveIds);broadcastLocalized(tr(`§6*** 勝利！ §a【${n}】§6が唯一残った国家となりました！(ソロ勝利、勝利ポイント+1) ***`, `§6*** Victory! §a[${n}]§6 is the last civ standing! (Solo victory, +1 victory point) ***`));resetGameState();return true;}const spaceWinnerId=getSpaceWinner(turn,allTiles);if(spaceWinnerId){const n=resolveCivName(spaceWinnerId)??tr("不明な国家", "Unknown civ");awardVictoryPoints([spaceWinnerId]);broadcastLocalized(tr(`§6*** 勝利！ §b【${n}】§6の火星移住船が到着しました！(科学勝利、勝利ポイント+1) ***`, `§6*** Victory! §b[${n}]§6's Mars Colony Ship has arrived! (Science victory, +1 victory point) ***`));resetGameState();return true;}const religiousWinnerId=updateReligiousHold(aliveIds,allTiles);if(religiousWinnerId){const n=resolveCivName(religiousWinnerId)??tr("不明な国家", "Unknown civ"),h=getCivStorageHandle(religiousWinnerId),r=getReligionName(h)??tr("その宗教", "that religion");awardVictoryPoints([religiousWinnerId]);broadcastLocalized(tr(`§6*** 勝利！ §d【${n}】§6の【${r}】が全世界に広まりました！(宗教勝利、勝利ポイント+1) ***`, `§6*** Victory! §d[${n}]§6's [${r}] has spread across the whole world! (Religious victory, +1 victory point) ***`));resetGameState();return true;}if(turn.playerOrder.length>=ALLIANCE_VICTORY_MIN_CIVS&&areAllMutuallyAllied(aliveIds)){const n=aliveIds.map(id=>resolveCivName(id)??tr("不明な国家", "Unknown civ")).join(tr("、", ", "));awardVictoryPoints(aliveIds);broadcastLocalized(tr(`§6*** 勝利！ §b【${n}】§6の同盟が、他のすべての国家を退けました！(同盟勝利、勝利ポイント+1) ***`, `§6*** Victory! §bThe alliance of [${n}]§6 has defeated all other civs! (Alliance victory, +1 victory point) ***`));resetGameState();return true;}return false;}

// 💡 対空砲(city.antiAir)による迎撃判定: 着弾地点/攻撃先地点(自身を含む)からマス距離1以内に、
//    攻撃側と戦争状態にある(=敵対空砲)、今ターンまだ迎撃を使っていない対空砲を持つ都市が
//    あれば撃墜する(爆発演出・都市破壊は発生しない)。見つかった最初の1つを使用済みにして
//    返す(呼び出し元でtilesを保存させる)。ミサイル(resolveMissileImpact、下記)だけでなく、
//    空軍ユニットの攻撃(commands.jsのcmdAttackCombatUnit/cmdAttackCity)からも呼ばれる
//    共通のヘルパー。
// 💡 (バグ修正) attackerOwnerIdとの外交関係(isAtWar)を見ずに「周囲1マス以内の対空砲」を
//    無条件に敵とみなしていたため、自国や無関係な第三国の対空砲にまで攻撃側の空軍ユニットが
//    誤って撃墜されてしまっていた(README§17が明記する「敵対空砲」の条件を満たしていなかった)。
export function findInterceptingAntiAirCity(tiles,targetTx,targetTz,attackerOwnerId){for(const key in tiles){const t=tiles[key];if(!t.city?.antiAir||t.city.antiAirUsedThisTurn)continue;if(!t.ownerId||t.ownerId===attackerOwnerId||!isAtWar(attackerOwnerId,t.ownerId))continue;const[dtx,dtz]=key.split(",").map(Number);if(Math.max(Math.abs(dtx-targetTx),Math.abs(dtz-targetTz))>1)continue;return{key,city:t.city};}return null;}

/**
 * ミサイルの着弾処理(§17)。都市は消えず、都心のHP・防壁の耐久・人口が減る。奪うには陸軍が要る。
 * destroysCity: チート「.nuke」用。着弾した都市を完全に消滅させる。
 */
export function resolveMissileImpact(config,targetTx,targetTz,attackerOwnerId,{destroysCity=false}={}){const tiles=getTiles();const interceptor=findInterceptingAntiAirCity(tiles,targetTx,targetTz,attackerOwnerId);if(interceptor){interceptor.city.antiAirUsedThisTurn=true;setTiles(tiles);return tr(`§b[AntiAir]【${interceptor.city.name}】の対空砲が (${targetTx}, ${targetTz}) へのミサイルを迎撃しました！`, `§b[AntiAir] The Anti-Air Gun of [${interceptor.city.name}] intercepted a missile aimed at (${targetTx}, ${targetTz})!`);}const dimension=world.getDimension("overworld"),centerX=config.originX+targetTx*TILE_SIZE+2,centerZ=config.originZ+targetTz*TILE_SIZE+2,centerY=config.ySurface+2;try{dimension.spawnParticle("minecraft:huge_explosion_emitter",{x:centerX,y:centerY,z:centerZ});}catch(e){}try{dimension.playSound("random.explode",{x:centerX,y:centerY,z:centerZ},{volume:4,pitch:0.8});}catch(e){}const targetKey=`${targetTx},${targetTz}`,targetTile=tiles[targetKey];if(!targetTile?.city)return tr(`§7[Missile] (${targetTx}, ${targetTz}) に着弾しましたが、そこに都市はありませんでした。`, `§7[Missile] A missile landed at (${targetTx}, ${targetTz}), but there was no city there.`);const cityName=targetTile.city.name,ownerName=targetTile.ownerName??tr("不明", "Unknown");
    if(destroysCity){destroyCity(tiles,targetKey,config,dimension);setTiles(tiles);checkAndAnnounceVictory(tiles);return tr(`§c[Impact] 【${cityName}】(${ownerName})がミサイル攻撃により破壊されました！`, `§c[Impact] [${cityName}] (${ownerName}) was destroyed by a missile strike!`);}
    const city=targetTile.city;
    city.hp=Math.max(0,(city.hp??CITY_MAX_HP)-MISSILE_CITY_DAMAGE);
    if(city.wall)city.wallHp=0;
    city.population=Math.max(1,Math.floor(city.population/2));
    // 通常の攻撃(combat.js)と同じ印。防壁の修理を、次の自分の手番が終わるまで止める。
    city.attackedRecently=true;city.attackedSinceOwnerTurn=true;
    setTiles(tiles);
    return tr(`§c[Impact] 【${cityName}】(${ownerName})にミサイルが命中しました！ (都心HP: ${city.hp}/${CITY_MAX_HP}、人口: ${city.population})`, `§c[Impact] A missile hit [${cityName}] (${ownerName})! (City center HP: ${city.hp}/${CITY_MAX_HP}, population: ${city.population})`);
}

// 💡 (バグ修正) 呼び出し元(startGame/endTurn/forceEndTurn)は、advanceToNextControllablePlayerが
//    false(=参加者全員がオフラインで誰も操作できない)を返した場合、この関数を呼んではいけない。
//    getCivStorageHandle(playerId)がnullになり(playerCitiesが非空なら早期returnされないため)、
//    tickProduction経由の資源消費チェック(production.js)がnullのプレイヤーハンドルを在庫0として
//    誤って生産を「資源不足」でキャンセルしてしまう。
function processPlayerTurnStart(playerId){const config=getMapConfig();if(!config)return;const tiles=getTiles();if(checkAndAnnounceVictory(tiles)||checkTimeLimit(tiles))return;const player=getCivStorageHandle(playerId);const playerCities=[];let movementRefreshed=false;for(const key in tiles){const t=tiles[key],unit=t.combatUnit;if(unit?.ownerId===playerId){unit.movementRemaining=unit.movement??0;movementRefreshed=true;}const religiousUnit=t.religiousUnit;if(religiousUnit?.ownerId===playerId){religiousUnit.movementRemaining=religiousUnit.movement??0;religiousUnit.hasProselytizedThisTurn=false;religiousUnit.hasAttackedThisTurn=false;movementRefreshed=true;}if(t.ownerId===playerId&&t.city){t.city.missileLaunchedThisTurn=false;t.city.antiAirUsedThisTurn=false;t.city.rangedAttackUsedThisTurn=false;const[ctx,ctz]=key.split(",").map(Number);if(!isCityBesieged(ctx,ctz,playerId,tiles)&&(t.city.hp??CITY_MAX_HP)<CITY_MAX_HP)t.city.hp=Math.min(CITY_MAX_HP,(t.city.hp??CITY_MAX_HP)+CITY_HP_REGEN_PER_TURN);t.city.attackedRecently=!!t.city.attackedSinceOwnerTurn;t.city.attackedSinceOwnerTurn=false;playerCities.push({key,tile:t});}}if(!playerCities.length){if(movementRefreshed)setTiles(tiles);return;}
    // 💡 §航空戦。航空ユニットはtile.combatUnitではなくcity.airbase.unitsに配置されるため、
    //    上のプレイヤー所有タイルのループでは触れられない。専用のヘルパー(airbase.js)で
    //    ターン開始時の回復(前ターン行動しなかったユニットのみ)とactedThisTurn等のリセットを行う。
    resetAndHealBasedAirUnitsForTurn(playerId, tiles);
    const summaryReport=[],dimension=world.getDimension("overworld"),cityFoodIncomes={},cityProductionIncomes={},cityFaithIncomes={};const strategicIncomes={};for(const r of STRATEGIC_RESOURCES)strategicIncomes[r.key]=0;
    // 💡 キャンパス(区域)由来の科学力は、都市の産出量パイプライン(getCityCurrentYields)経由で
    //    計算されるが、他のyieldと違って都市には蓄積されず、人口由来の科学力(totalPop)と
    //    合算して国家全体の技術ポイントとしてgrantProgressPointsへ直接渡す(下記参照)。
    let totalDistrictScience=0;
    for(const c of playerCities){const y=getCityCurrentYields(c.key,tiles);cityFoodIncomes[c.key]=y.food;cityProductionIncomes[c.key]=y.production;cityFaithIncomes[c.key]=y.faith??0;totalDistrictScience+=y.science??0;for(const r of STRATEGIC_RESOURCES)strategicIncomes[r.key]+=y[r.key]??0;c.tile.city.currentTurnProduction=y.production;}
    // 💡 工業地帯の工場・発電所(§24)。cityProductionIncomesをその場で書き換え、燃料消費/CO2蓄積/
    //    原子炉の老朽化も1ターンに1回だけここで処理する(自国の都市にのみ影響)。
    totalDistrictScience+=applyIndustrialInfrastructure(playerId,player,tiles,playerCities,cityProductionIncomes,summaryReport);
    applyClimateDisasters(playerId,player,playerCities,summaryReport);
    // 💡 交易路の食料・ゴールドボーナスは getCityTradeBonus 経由で getCityCurrentYields の
    //    food/goldに既に織り込み済み(上のループのy.food/y.goldが正)なので、ここでは
    //    二重加算しない。科学力だけは都市に蓄積されない国家直属の技術ポイントのため
    //    (getCityCurrentYieldsのscienceには乗らない)、ここで直接合算する。
    //    (バグ修正: 以前はここでも食料・ゴールドを直接加算していたため、HUD/ゴールド内訳
    //    (getCityCurrentYields/getCityGoldBreakdown)には交易収入が一切反映されていなかった)
    let totalTradeScience=0;
    // 💡 remainingTurnsの減算・期限切れ時の再接続(connectTradeRoutes再実行)は、自国の交易所に
    //    ついてのみ行う(t.ownerId===playerId)。他プレイヤーのターン開始時に同じルートが
    //    二重に減算されるのを防ぐため。科学力ボーナス自体は接続元・接続先どちらの所有者にも配られる。
    for(const key in tiles){const t=tiles[key];if(t.city?.tradingPost?.status==="active"&&t.city.tradingPost.routes){for(const route of t.city.tradingPost.routes){if(t.ownerId===playerId)totalTradeScience+=route.scienceBonus??0;if(tiles[route.targetKey]?.ownerId===playerId)totalTradeScience+=route.scienceBonus??0;}
        if(t.ownerId===playerId){for(const route of t.city.tradingPost.routes)route.remainingTurns--;if(!t.city.tradingPost.routes.length||t.city.tradingPost.routes.some(r=>r.remainingTurns<=0))connectTradeRoutes(key,t.city,tiles);}
    }}
    // 💡 余った生産力の使い道(§8、§23)。この手番で完成する都市は含めないよう、生産を進める前に数える。
    let idleGold=0,idleScience=0,idleFaith=0;
    for(const c of playerCities){
        const idle=getIdleOutput(c.key,tiles,cityProductionIncomes[c.key]??0);
        idleGold+=idle.gold;idleScience+=idle.research;idleFaith+=idle.prayer;
        cityFaithIncomes[c.key]=(cityFaithIncomes[c.key]??0)+idle.prayer;
    }
    totalDistrictScience+=idleScience;
    if(idleScience>0)summaryReport.push(tr(`§b[Science] 空いた都市の「研究」で科学力+${idleScience}`, `§b[Science] Research in idle cities: Science +${idleScience}`));
    if(idleFaith>0)summaryReport.push(tr(`§d[Faith] 空いた都市の「祈り」で信仰力+${idleFaith}(下の都市ごとの信仰力に含む)`, `§d[Faith] Prayer in idle cities: Faith +${idleFaith} (included in each city's faith below)`));
    if(idleGold>0){strategicIncomes.gold+=idleGold;summaryReport.push(tr(`§6[Gold] 何も作っていない都市の生産力がゴールドになりました: +${idleGold}`, `§6[Gold] Unused city production was turned into gold: +${idleGold}`));}
    for(const c of playerCities){const city=c.tile.city;if(!city.production)continue;const r=tickProduction(city,cityProductionIncomes[c.key]??0,{cityKey:c.key,tiles,connectTradeRoutes,isAllied:isAlliedOrSameCiv,player});if(r)summaryReport.push(r.message);}
    for(const c of playerCities){const city=c.tile.city;if(!city.districtConstruction)continue;const r=tickDistrictConstruction(city,cityProductionIncomes[c.key]??0,tiles,c.tile.ownerId);if(r)summaryReport.push(r.message);}
    for(const c of playerCities){const tile=tiles[c.key],city=tile.city,income=cityFoodIncomes[c.key]??0,faithIncome=cityFaithIncomes[c.key]??0;if(faithIncome){city.faithStorage=(city.faithStorage??0)+faithIncome;summaryReport.push(tr(`§d[Faith]【${city.name}】信仰力+${faithIncome}(累計: ${city.faithStorage})`, `§d[Faith] [${city.name}] Faith +${faithIncome} (Total: ${city.faithStorage})`));}const consumption=getFoodConsumption(city);city.foodStorage=(city.foodStorage??0)+income-consumption;let grow=false,blocked=false;if(city.foodStorage<0){city.starvationTurns=(city.starvationTurns??0)+1;city.foodStorage=0;if(city.starvationTurns>=3){city.population--;city.starvationTurns=0;if(city.population<=0){destroyCity(tiles,c.key,config,dimension);summaryReport.push(tr(`§c[Fail]【${city.name}】が食料不足により崩壊しました！`, `§c[Fail] [${city.name}] collapsed due to lack of food!`));continue;}summaryReport.push(tr(`§c[Warning]【${city.name}】食料飢餓により人口が ${city.population} に減少！`, `§c[Warning] [${city.name}] Starvation reduced population to ${city.population}!`));}else summaryReport.push(tr(`§c[Warning]【${city.name}】食料不足！(あと ${3-city.starvationTurns} ターンで人口減少)`, `§c[Warning] [${city.name}] Food shortage! (Population drops in ${3-city.starvationTurns} turns)`));}else{city.starvationTurns=0;const threshold=getGrowthThreshold(city);if(city.foodStorage>=threshold){if(city.population<city.housing){city.population++;city.foodStorage-=threshold;grow=true;}else{city.foodStorage=threshold-1;blocked=true;}}let msg=tr(`§7[${city.name}]§f 選択マスからの収穫:+${income} [Food] | 消費:-${consumption} [Food] | 貯留: ${city.foodStorage}/${threshold}`, `§7[${city.name}]§f Harvest from worked tiles: +${income} [Food] | Consumed: -${consumption} [Food] | Stored: ${city.foodStorage}/${threshold}`);if(grow)msg+=tr(` [Complete]§a人口が ${city.population} に増加！`, ` [Complete]§aPopulation grew to ${city.population}!`);else if(blocked)msg+=tr(` [Warning]§e住宅制限(上限:${city.housing})のため成長停止！ (増やす方法: ${getHousingTips(city)})`, ` [Warning]§eGrowth halted by housing limit (max: ${city.housing})! (Raise it by: ${getHousingTips(city)})`);summaryReport.push(msg);}tiles[c.key]=tile;}
    // 💡 食料不足で崩壊した都市は、この時点でc.tile.cityがnullになっている(人口の合計から除く)。
    setTiles(tiles);if(checkAndAnnounceVictory(tiles))return;if(player){if(hasFoundedReligion(player))for(const key in tiles){const t=tiles[key];if(!isSacredSiteTile(t,playerId))continue;const cityTile=t.belongsToCityKey?tiles[t.belongsToCityKey]:null;if(cityTile?.city)applySacredSitePressure(cityTile.city,playerId);}let totalPop=0;for(const c of playerCities)totalPop+=c.tile.city?.population??0;const techMessage=grantProgressPoints(player,"technology",totalPop+totalDistrictScience+totalTradeScience),civicMessage=grantProgressPoints(player,"civic",totalPop);if(techMessage)summaryReport.unshift(techMessage);if(civicMessage)summaryReport.unshift(civicMessage);recordProgressCount(playerId);addGreatPersonPoints(player,totalPop+totalDistrictScience+totalTradeScience,totalPop,Object.values(cityFaithIncomes).reduce((a,b)=>a+b,0));for(const r of STRATEGIC_RESOURCES){const income=strategicIncomes[r.key];if(income>0){const stock=(player.getDynamicProperty(r.prop)??0)+income;player.setDynamicProperty(r.prop,stock);summaryReport.unshift(tr(`${r.prefix}${r.label}収入: +${income} 個を獲得！ (現在の在庫: ${stock} 個)`, `${r.prefix}${r.label} income: +${income}! (Current stock: ${stock})`));}}const goldUpkeep=calculateGoldUpkeep(playerId,tiles);const goldAfterUpkeep=(player.getDynamicProperty("strategic_gold")??0)-goldUpkeep;if(goldUpkeep>0){player.setDynamicProperty("strategic_gold",goldAfterUpkeep);summaryReport.push(tr(`§6[Gold] 維持費: -${goldUpkeep}(残高: ${goldAfterUpkeep})`, `§6[Gold] Upkeep: -${goldUpkeep} (Balance: ${goldAfterUpkeep})`));}const disbandedUnits=applyGoldBankruptcy(playerId,goldAfterUpkeep,tiles);if(disbandedUnits.length){setTiles(tiles);for(const d of disbandedUnits){const[dtx,dtz]=d.key.split(",").map(Number);refreshUnitLabelAt(dtx,dtz);summaryReport.push(tr(`§4[Bankruptcy]【${d.unit.label??d.unit.id}】が財政破綻(残高: ${goldAfterUpkeep})により強制解散されました！`, `§4[Bankruptcy] [${d.unit.label??d.unit.id}] was forcibly disbanded due to bankruptcy (Balance: ${goldAfterUpkeep})!`));}}if(getMatchSettings().logsEnabled){sendLocalized(player, tr("§6=== [Report] 都市のターン報告 ===", "§6=== [Report] City Turn Report ==="));summaryReport.forEach(m=>sendLocalized(player, m));sendLocalized(player, "§6========================");}}}

export function joinGame(player){const turn=getTurnState();if(turn.started)return{ok:false,message:tr("§cゲーム進行中です。", "§cThe game is in progress.")};if(turn.playerOrder.includes(player.id))return{ok:false,message:tr("§c参加済みです。", "§cAlready joined.")};turn.playerOrder.push(player.id);setTurnState(turn);return{ok:true,message:tr(`§a${player.name} がゲームに参加しました！`, `§a${player.name} joined the game!`)};}
export function startGame(){const turn=getTurnState();if(turn.started)return{ok:false,message:tr("§c既に開始されています。", "§cAlready started.")};if(!getMapConfig())return{ok:false,message:tr("§cマップが無いため開始できません。先に /civ:generate <幅> <高さ> でマップを作り、そのあとで参加し直してください(Botの追加も)。", "§cCannot start without a map. Run /civ:generate <width> <height> first, then join again (and re-add any Bots).")};if(!turn.playerOrder.length)return{ok:false,message:tr("§c参加者がいません。", "§cNo participants.")};turn.started=true;turn.currentIndex=0;turn.turnNumber=1;turn.playerRights={};turn.foundedCapitals={};turn.progressCounts={};turn.religiousHold=undefined;turn.playerColors={};turn.playerOrder.forEach((id,i)=>turn.playerColors[id]=PLAYER_COLORS[i%PLAYER_COLORS.length]);for(const id of turn.playerOrder){const h=getCivStorageHandle(id);if(!h)continue;resetProgress(h,"technology");resetProgress(h,"civic");resetDiplomacy(h);resetReligion(h);h.setDynamicProperty("civ:hasFoundedCapital",false);for(const r of STRATEGIC_RESOURCES)h.setDynamicProperty(r.prop,undefined);h.setDynamicProperty("strategic_co2",undefined);h.setDynamicProperty("civ:greatPersonPoints",undefined);}setTurnState(turn);const t=getTurnState(),found=advanceToNextControllablePlayer(t);setTurnState(t);const id=t.playerOrder[t.currentIndex];if(found)processPlayerTurnStart(id);const name=getPlayerNameById(id)??tr("不明(オフライン)", "Unknown (offline)");broadcast(found?tr(`§e=== ゲームが開始されました！ 手番: §a${name}§e ===`, `§e=== The game has started! Turn: §a${name}§e ===`):tr(`§e=== ゲームが開始されました！ §c参加者全員がオフラインのため待機中 ===`, `§e=== The game has started! §cWaiting because all participants are offline ===`));return{ok:true,message:tr("ゲーム開始", "Game started")};}
// 💡 操作できる国が無ければfalseを返し、ターン数は進めない。そのときは待機中の印(waitingForPlayers)を付け、
//    参加者が戻ったときにresumeWaitingTurnで再開する(§4)。印は試合の状態と一緒に保存される。
function advanceToNextControllablePlayer(turn){const total=turn.playerOrder.length,startTurnNumber=turn.turnNumber;if(!total)return false;for(let i=0;i<total;i++){const id=turn.playerOrder[turn.currentIndex];if(isCivControllable(id)){turn.waitingForPlayers=undefined;return true;}turn.currentIndex=(turn.currentIndex+1)%total;if(turn.currentIndex===0)turn.turnNumber++;}turn.turnNumber=startTurnNumber;turn.waitingForPlayers=true;return false;}
export function endTurn(player){const turn=getTurnState();if(!turn.started)return{ok:false,message:tr("§cゲーム未開始です。", "§cThe game has not started.")};if(player.id!==turn.playerOrder[turn.currentIndex])return{ok:false,message:tr("§c手番ではありません。", "§cIt's not your turn.")};const previousTurn=turn.turnNumber;turn.currentIndex=(turn.currentIndex+1)%turn.playerOrder.length;if(turn.currentIndex===0)turn.turnNumber++;const found=advanceToNextControllablePlayer(turn);setTurnState(turn);const id=turn.playerOrder[turn.currentIndex];if(found)processPlayerTurnStart(id);if(!getTurnState().started)return{ok:true,message:tr("ターン終了", "Turn ended")};const name=getPlayerNameById(id)??tr("不明(オフライン)", "Unknown (offline)");broadcast(found?tr(`§e>>> ターン ${formatTurnCount(turn.turnNumber)}: §a${name}§e のターン <<<`, `§e>>> Turn ${formatTurnCount(turn.turnNumber)}: §a${name}§e's turn <<<`):tr(`§e>>> ターン ${formatTurnCount(turn.turnNumber)}: §c参加者全員がオフラインのため待機中(誰かが戻ると再開します) <<<`, `§e>>> Turn ${formatTurnCount(turn.turnNumber)}: §cWaiting because all participants are offline (resumes when someone returns) <<<`));announceTurnLimit(previousTurn);announceSpaceArrivals(previousTurn);return{ok:true,message:tr("ターン終了", "Turn ended")};}
/** 手番を次へ進める。skipped: 飛ばした手番かどうか(Botが普通に終えたときはfalse。お知らせの文だけが変わる。§4)。 */
/** 参加者全員がオフラインで待機していた試合を、操作できる国の手番から再開する(§4)。待機中でないか、まだ誰も戻っていなければ何もしない。 */
export function resumeWaitingTurn() {
    const turn = getTurnState();
    if (!turn.started || !turn.waitingForPlayers) return { ok: false };
    const previousTurn = turn.turnNumber;
    if (!advanceToNextControllablePlayer(turn)) return { ok: false };
    setTurnState(turn);
    const id = turn.playerOrder[turn.currentIndex];
    processPlayerTurnStart(id);
    if (!getTurnState().started) return { ok: true };
    const name = getPlayerNameById(id) ?? tr("不明(オフライン)", "Unknown (offline)");
    broadcast(tr(`§e>>> 参加者が戻ったため再開します。ターン ${formatTurnCount(turn.turnNumber)}: §a${name}§e のターン <<<`, `§e>>> A participant returned, so the game resumes. Turn ${formatTurnCount(turn.turnNumber)}: §a${name}§e's turn <<<`));
    announceTurnLimit(previousTurn);
    announceSpaceArrivals(previousTurn);
    return { ok: true };
}

export function forceEndTurn({skipped=true}={}){const turn=getTurnState();if(!turn.started)return{ok:false,message:tr("§cゲーム未開始です。", "§cThe game has not started.")};if(!turn.playerOrder.length)return{ok:false,message:tr("§c参加者がいません。", "§cNo participants.")};const previousTurn=turn.turnNumber;turn.currentIndex=(turn.currentIndex+1)%turn.playerOrder.length;if(turn.currentIndex===0)turn.turnNumber++;const found=advanceToNextControllablePlayer(turn);setTurnState(turn);const id=turn.playerOrder[turn.currentIndex];if(found)processPlayerTurnStart(id);if(!getTurnState().started)return{ok:true,message:tr("ターンを強制終了しました。", "Turn force-ended.")};const name=getPlayerNameById(id)??tr("不明(オフライン)", "Unknown (offline)");const jaTag=skipped?"(ターンを強制的にスキップ) ":"",enTag=skipped?"(Turn force-skipped) ":"";broadcast(found?tr(`§e>>> ${jaTag}ターン ${formatTurnCount(turn.turnNumber)}: §a${name}§e のターン <<<`, `§e>>> ${enTag}Turn ${formatTurnCount(turn.turnNumber)}: §a${name}§e's turn <<<`):tr(`§e>>> ${jaTag}ターン ${formatTurnCount(turn.turnNumber)}: §c参加者全員がオフラインのため待機中 <<<`, `§e>>> ${enTag}Turn ${formatTurnCount(turn.turnNumber)}: §cWaiting because all participants are offline <<<`));announceTurnLimit(previousTurn);announceSpaceArrivals(previousTurn);return{ok:true,message:tr("ターンを強制終了しました。", "Turn force-ended.")};}
export function isPlayersTurn(player){const turn=getTurnState();return!!turn.started&&player.id===turn.playerOrder[turn.currentIndex];}
export function turnInfoText(){const turn=getTurnState();if(!turn.started)return tr("§7ゲーム開始前 (待機中...)", "§7Before game start (waiting...)");return tr(`§eターン: ${formatTurnCount(turn.turnNumber)} | 手番: §a${getPlayerNameById(turn.playerOrder[turn.currentIndex])??"未知"}`, `§eTurn: ${formatTurnCount(turn.turnNumber)} | Current: §a${getPlayerNameById(turn.playerOrder[turn.currentIndex])??"Unknown"}`);}
/**
 * ゲーム終了(手動リセット・勝利)時の共通後片付け。マップ/ターン状態のリセット・
 * ユニットラベルのクリアに加えて、Bot(isBot:trueの仮想国家)を自動的に削除する
 * (次の対戦のたびにOPが手動でBotを片付ける手間を省くため。手動追加したテスト国家は
 * OPが意図的に残している可能性があるため対象外。civs.jsのremoveAllBots参照)。
 */
function resetGameState() {
    resetAll();
    clearAllUnitLabels();
    clearAllUnitModels();
    removeAllBots();
}

export function endGame(playerName){if(!getTurnState().started)return{ok:false,message:tr("§c未開始です。", "§cNot started.")};resetGameState();return{ok:true,message:tr(`§c=== ゲームがリセットされました (実行: ${playerName??"不明"}) ===`, `§c=== The game has been reset (by: ${playerName??"Unknown"}) ===`)};}

/**
 * OP専用デバッグ機能: 通常の勝利条件(唯一生存/宗教/同盟)を一切判定せず、指定した国家を
 * 即座に勝利させる。civIds を1つだけ渡せば単独勝利、複数渡せば同盟勝利として扱う。
 * 動作確認・デモ用のショートカットであり、勝利ポイント付与とゲームリセットは通常の
 * 勝利処理(checkAndAnnounceVictory)と同じ挙動にする。
 */
export function debugForceVictory(civIds){
    const turn=getTurnState();
    if(!turn.started)return{ok:false,message:tr("§cゲーム未開始です。", "§cThe game has not started.")};
    const ids=(Array.isArray(civIds)?civIds:[civIds]).filter(id=>turn.playerOrder.includes(id));
    if(!ids.length)return{ok:false,message:tr("§c有効な国家が指定されていません。", "§cNo valid civ was specified.")};
    const names=ids.map(id=>resolveCivName(id)??tr("不明な国家", "Unknown civ")).join(tr("、", ", "));
    awardVictoryPoints(ids);
    broadcastLocalized(tr(`§6***【デバッグ】§a【${names}】§6が管理者操作により即座に勝利しました！(勝利ポイント+1) ***`, `§6*** [Debug] §a[${names}]§6 won instantly by admin action! (+1 victory point) ***`));
    resetGameState();
    return{ok:true,message:tr("§aデバッグ勝利を実行しました。", "§aDebug victory executed.")};
}
