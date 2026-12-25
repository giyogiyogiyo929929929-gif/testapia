// main.js
// アドオンのエントリポイント。

import { world, system, ItemStack } from "@minecraft/server";
import { registerScriptCommands, registerCustomCommands } from "./commands.js";
import { openMainMenu } from "./ui.js";
import { getTurnState, getTiles, getMapConfig, getStateVersion, broadcast } from "./state.js";
import { worldToTile, TERRAIN_TYPES, RESOURCE_TYPES } from "./mapGen.js";
import { canSeeCityDetails, getCityCurrentYields, getCityGoldBreakdown, formatGoldBreakdownText } from "./turns.js";
import { forceEndTurnAuto, resumeWaitingTurnAuto } from "./bots.js";
import { PRODUCTION_DEFS, getWorkerCount } from "./production.js";
import { getDistrictConstructionDef } from "./districts.js";
import { getEffectiveCombatStrength, getEffectiveRangedStrength, isRangedUnit, getUnitClassLabel, getUnitDomainLabel, CITY_MAX_HP, WALL_MAX_HP } from "./combat.js";
import { getActingPlayer, getActiveCivId, resolveCivName, getCivStorageHandle, getVirtualCivById } from "./civs.js";
import { buildShortHud, getMenuStyle, HOME_MENU_STYLE } from "./homeMenu.js";
import { syncUnitLabels } from "./unitLabels.js";
import { syncUnitModels } from "./unitModels.js";
import { BATON_ITEM_ID, finishBaton, isUsingBaton, startBaton } from "./unitBaton.js";
import { tr, localizeFor, sendLocalized, setActionBarLocalized } from "./i18n.js";

const MENU_ITEM_ID = "minecraft:compass";

// 都市産出量は0.5秒ごとに同じ計算を繰り返す必要がないため短時間キャッシュする。
// stateVersion が変化した場合は即座に無効化し、マップ状態の変更を反映する。
const cityYieldCache = new Map();
// 💡 ゴールドの内訳(getCityGoldBreakdown)はcityYieldCacheと同じ寿命(version/tickの組)で
//    有効なので、専用のキャッシュMapを別途持ち、同じ無効化タイミングで一緒に破棄する。
const cityGoldBreakdownCache = new Map();
// 💡 (バグ修正) HUDの保有ゴールド表示(civId単位、都市のマスとは無関係)は、以前はここの
//    キャッシュを経由せずgetDynamicPropertyを毎回(0.5秒ごと×オンラインプレイヤー数)直接
//    呼んでいた。cityYieldCache/cityGoldBreakdownCacheと同じ寿命で一緒にキャッシュ・破棄する。
const civGoldCache = new Map();
let cityYieldCacheVersion = -1;
let cityYieldCacheTick = -1;
const CITY_YIELD_CACHE_TICKS = 20; // 最大1秒。手動ブロック変更なども長時間古くならないようにする。

function refreshCityYieldCacheGeneration() {
    const version = getStateVersion();
    const currentTick = system.currentTick;

    if (cityYieldCacheVersion !== version || currentTick - cityYieldCacheTick >= CITY_YIELD_CACHE_TICKS) {
        cityYieldCache.clear();
        cityGoldBreakdownCache.clear();
        civGoldCache.clear();
        cityYieldCacheVersion = version;
        cityYieldCacheTick = currentTick;
    }
}

function getCachedCityCurrentYields(cityKey, tiles) {
    refreshCityYieldCacheGeneration();

    const cached = cityYieldCache.get(cityKey);
    if (cached) return cached;

    const yields = getCityCurrentYields(cityKey, tiles);
    cityYieldCache.set(cityKey, yields);
    return yields;
}

/** getCityGoldBreakdown()と同じ結果を、cityYieldCacheと共通の寿命でキャッシュして返す。 */
function getCachedCityGoldBreakdown(cityKey, tiles) {
    refreshCityYieldCacheGeneration();

    const cached = cityGoldBreakdownCache.get(cityKey);
    if (cached) return cached;

    const breakdown = getCityGoldBreakdown(cityKey, tiles);
    cityGoldBreakdownCache.set(cityKey, breakdown);
    return breakdown;
}

/** viewerCivIdの保有ゴールドを、cityYieldCacheと共通の寿命でキャッシュして返す。 */
function getCachedCivGold(viewerCivId, viewerHandle) {
    refreshCityYieldCacheGeneration();

    if (civGoldCache.has(viewerCivId)) return civGoldCache.get(viewerCivId);

    const gold = viewerHandle?.getDynamicProperty("strategic_gold") ?? 0;
    civGoldCache.set(viewerCivId, gold);
    return gold;
}

/** キャッシュを明示的に破棄する。 */
function clearCityYieldCache() {
    cityYieldCache.clear();
    cityGoldBreakdownCache.clear();
    civGoldCache.clear();
    cityYieldCacheVersion = -1;
    cityYieldCacheTick = -1;
}

// 修正①：イベント登録は worldLoad に入れず、最初から直接実行する
registerScriptCommands();
// 💡 カスタムスラッシュコマンド(/civ:settle など)の登録。system.beforeEvents.startup は
//    スクリプト読み込み時に同期的に購読する必要があるため、registerScriptCommands() と同様に
//    ここで直接呼び出す(イベントハンドラの中などから遅延して呼ぶと登録できない)。
registerCustomCommands();

/**
 * 💡 プレイヤーIDから現在のプレイヤー名を取得するヘルパー関数
 */
function getPlayerNameById(id) {
    return resolveCivName(id) ?? tr("オフライン", "Offline");
}

/**
 * 💡 戦闘ユニットの戦闘力表示テキストを組み立てる。
 * 遠距離戦闘ユニットは「遠距離/近距離」の両方を、近距離戦闘ユニットは単一の値を表示する。
 */
function formatCombatStrengthText(unit) {
    if (isRangedUnit(unit)) {
        const rangedBase = unit.rangedCombatStrength ?? unit.combatStrength ?? 0;
        const meleeBase = unit.meleeCombatStrength ?? unit.combatStrength ?? 0;
        return tr(`遠距離${getEffectiveRangedStrength(unit)}(基本${rangedBase})/近距離${getEffectiveCombatStrength(unit)}(基本${meleeBase})`, `Ranged ${getEffectiveRangedStrength(unit)} (base ${rangedBase}) / Melee ${getEffectiveCombatStrength(unit)} (base ${meleeBase})`);
    }
    return tr(`${getEffectiveCombatStrength(unit)}(基本${unit.combatStrength ?? 0})`, `${getEffectiveCombatStrength(unit)} (base ${unit.combatStrength ?? 0})`);
}

// アイテム使用でメニューを開く(コンパスを使用)
world.afterEvents.itemUse.subscribe((eventData) => {
    if (eventData.itemStack?.typeId === MENU_ITEM_ID) {
        openMainMenu(getActingPlayer(eventData.source));
    }
});

// 指揮棒: 押したままで動けるマスを見せ、放すと部隊を動かす(§18)
world.afterEvents.itemStartUse.subscribe((eventData) => {
    if (eventData.itemStack?.typeId === BATON_ITEM_ID) startBaton(eventData.source);
});
// 💡 放したときにどちらの通知が来ても動くようにする。両方来ても、先に来たほうだけが働く。
world.afterEvents.itemReleaseUse.subscribe((eventData) => { finishBaton(eventData.source); });
world.afterEvents.itemStopUse.subscribe((eventData) => { finishBaton(eventData.source); });

// プレイヤー参加時にメニュー用アイテムを渡す
world.afterEvents.playerSpawn.subscribe((eventData) => {
    if (!eventData.initialSpawn) return;
    const player = eventData.player;
    
    // 修正②：プレイヤーが入ってきたときに、アドオン読み込みメッセージを表示する
    sendLocalized(player, tr("§6[Civ Tactics] §aアドオンを読み込みました。 /civ:help でコマンド一覧を表示します。", "§6[Civ Tactics] §aAdd-on loaded. Use /civ:help to list commands."));

    system.run(() => {
        try {
            const inv = player.getComponent("minecraft:inventory")?.container;
            if (inv) {
                // すでに持っているか確認（インベントリがコンパスで埋まるのを防ぐ）
                const has = (typeId) => Array.from({ length: inv.size }).some((_, i) => inv.getItem(i)?.typeId === typeId);
                
                if (!has(MENU_ITEM_ID)) {
                    const compass = new ItemStack(MENU_ITEM_ID, 1);
                    compass.nameTag = "§bCiv Menu";
                    inv.addItem(compass);
                }
                if (!has(BATON_ITEM_ID)) {
                    const baton = new ItemStack(BATON_ITEM_ID, 1);
                    baton.nameTag = localizeFor(player, tr("§b部隊の指揮棒", "§bUnit Baton"));
                    baton.setLore([localizeFor(player, tr("§7部隊を見て押したまま、行き先で放す", "§7Hold on a unit, release on a tile"))]);
                    inv.addItem(baton);
                }
            }
        } catch (e) {
            // インベントリ操作に失敗しても致命的ではないため無視する
        }
    });

    // 💡 参加者が全員オフラインで待機していた試合を、参加者が戻った時点で再開する(§4)。
    system.run(() => {
        if (resumeWaitingTurnAuto().ok) clearCityYieldCache();
    });
});

// 💡 プレイヤーが退出した瞬間、それがちょうどそのプレイヤーの手番だった場合は
//    自動的にターンをスキップする(誰も !civ endturn を呼べる人がいなくなり、
//    ゲームの進行が止まってしまう事故を防ぐ)。退出者が操作していたテスト国家の手番も同じ。
world.afterEvents.playerLeave.subscribe((eventData) => {
    const { playerId, playerName } = eventData;
    const turn = getTurnState();
    if (!turn?.started || !Array.isArray(turn.playerOrder)) return;
    const currentCivId = turn.playerOrder[turn.currentIndex];
    const currentVirtualCiv = getVirtualCivById(currentCivId);
    const isOwnTestCiv = !!currentVirtualCiv && !currentVirtualCiv.isBot && currentVirtualCiv.controllerId === playerId;
    if (currentCivId !== playerId && !isOwnTestCiv) return;

    system.run(() => {
        const result = forceEndTurnAuto();
        if (result.ok) {
            clearCityYieldCache();
            broadcast(tr(`§7(${playerName} が退出したため、自動的にターンをスキップしました)`, `§7(${playerName} left, so their turn was skipped automatically)`));
        }
    });
});

// ⏳ 0.5秒（10 ticks）ごとに全プレイヤーの画面表示を更新
system.runInterval(() => {
    const turn = getTurnState();
    const config = getMapConfig();
    const tiles = getTiles();

    // 💡 マスにいる戦闘ユニット(陸軍/海軍)をワールド内ラベルとして同期表示する。
    //    内部で間引き実行されるため、ここで毎tick呼んでもコストは小さい。
    syncUnitLabels();
    // 💡 見た目モデルが用意されているユニット(現状は戦車・戦士・飛行船・戦艦)を実際のエンティティとして
    //    マスの上に配置・同期する(unitLabels.jsと同じ間引き設計、unitModels.js参照)。
    //    航空基地に配置中の機体(戦闘機)も同じ呼び出しで拠点上空の旋回に同期される。
    syncUnitModels();

    for (const player of world.getAllPlayers()) {
        if (isUsingBaton(player)) continue; // 指揮棒の案内を上書きしない
        // ==========================================
        // 1. ゲーム開始前：参加者の名前を一覧表示
        // ==========================================
        if (!turn || !turn.started) {
            if (turn && turn.playerOrder && turn.playerOrder.length > 0) {
                const names = turn.playerOrder.map(id => getPlayerNameById(id)).join(", ");
                setActionBarLocalized(player, tr(`§e[Pop] 待機中プレイヤー: §f[ ${names} ]`, `§e[Pop] Waiting players: §f[ ${names} ]`));
            } else {
                setActionBarLocalized(player, tr("§7[Pop] 参加者がいません。メニューから参加してください。", "§7[Pop] No participants. Join from the menu."));
            }
            continue; // 次のプレイヤーの処理へ
        }

        // ==========================================
        // 2. ゲーム中：足元のマスの詳細情報を表示
        // ==========================================
        if (!config || !tiles) {
            setActionBarLocalized(player, tr("§c[Warning] マップデータが読み込めません", "§c[Warning] Could not load map data"));
            continue;
        }

        // プレイヤーの現在地からマスの座標（tx, tz）を算出
        const pos = player.location;
        const { tx, tz } = worldToTile(config, pos.x, pos.z);
        const key = `${tx},${tz}`;
        const tile = tiles[key];

        if (tile) {
            // 💡 このプレイヤーが今操作している国家(ソロテストで仮想国家を操作中の場合はそちらのID)。
            //    自国・同盟国以外の都市については、内部管理情報(人口・生産・備蓄など)を
            //    見えないようにする(相手を偵察して有利になる情報を与えないため)。
            //    ただし、このゲームに参加していない(turn.playerOrderに含まれない)純粋な
            //    観戦者には、偵察による有利不利が生じ得ないため、この制限自体を適用しない
            //    (誰の都市でも詳細情報を見られる)。
            const viewerCivId = getActiveCivId(player);
            const isFriendlyOwner = (ownerId) => canSeeCityDetails(viewerCivId, ownerId, turn);

            // 💡 保有ゴールド(§23)。マスの所有者に関係なく、今操作している国家(ソロテストで
            //    仮想国家を操作中ならそちら)の残高を常に表示する。
            const viewerHandle = viewerCivId ? getCivStorageHandle(viewerCivId) : null;
            // 💡 新しいメニューを使っている人には、短い表示を出す(§18)。
            if (getMenuStyle(player) === HOME_MENU_STYLE) {
                setActionBarLocalized(player, buildShortHud({ viewerId: viewerCivId, handle: viewerHandle, tile, tx, tz, tiles, turn }));
                continue;
            }
            const gold = viewerHandle ? getCachedCivGold(viewerCivId, viewerHandle) : 0;
            const goldLine = viewerHandle ? tr(`\n§6[Gold]x${gold}${gold < 0 ? " §c(破産中！)" : ""}`, `\n§6[Gold]x${gold}${gold < 0 ? " §c(Bankrupt!)" : ""}`) : "";

            // 地形ラベルの取得
            const terrainLabel = TERRAIN_TYPES[tile.type]?.label ?? tr("未知の地形", "Unknown terrain");

            // 資源ラベルの取得（石油も含めて表示）
            let resourceLabel = tr("なし", "None");
            if (tile.resource && RESOURCE_TYPES[tile.resource]) {
                const res = RESOURCE_TYPES[tile.resource];
                const icon = tile.resource === "oil" ? "[Oil] " : "";
                resourceLabel = `${icon}${res.label} (${res.category})`;
            }

            // 領有プレイヤー名と都市名の整形(人口は自国・同盟国の都市のみ表示)
            const ownerText = tile.ownerName ? `§a${tile.ownerName}` : tr("§7中立", "§7Neutral");
            // 💡 都心のHP/防壁シールドは、人口などと違い敵国の都市でも常に表示する
            //    (攻め落とせるかどうかの判断に直結する軍事情報のため。§13)。
            const cityHpText = tile.city
                ? ` §c[HP]${Math.max(0, Math.round(tile.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}${tile.city.wall ? ` §b[Wall]${Math.max(0, Math.round(tile.city.wallHp ?? WALL_MAX_HP))}/${WALL_MAX_HP}` : ""}`
                : "";
            const cityText = tile.city
                ? (isFriendlyOwner(tile.ownerId) ? tr(` §e[都市: ${tile.city.name} ([Pop]x${tile.city.population})]${cityHpText}`, ` §e[City: ${tile.city.name} ([Pop]x${tile.city.population})]${cityHpText}`) : tr(` §e[都市: ${tile.city.name}]${cityHpText}`, ` §e[City: ${tile.city.name}]${cityHpText}`))
                : "";
            const facilityText = tile.facility ? tr(` §7[施設: ${tile.facility.label ?? tile.facility.id}]`, ` §7[Facility: ${tile.facility.label ?? tile.facility.id}]`) : "";
            const districtText = tile.district
                ? tr(` §5[区域: ${tile.district.label ?? tile.district.id}]`, ` §5[District: ${tile.district.label ?? tile.district.id}]`)
                : (tile.underDistrictConstruction ? tr(" §5[区域: 建設中...]", " §5[District: under construction...]") : "");
            const combatUnit = tile.combatUnit;
            const combatUnitText = combatUnit
                ? tr(`§c[${getUnitDomainLabel(combatUnit.domain)}] ${combatUnit.label ?? combatUnit.id} §7(${getUnitClassLabel(combatUnit.unitClass)})§r | HP: ${combatUnit.hp ?? 0}/${combatUnit.maxHp ?? 100} | 戦闘力: ${formatCombatStrengthText(combatUnit)} | 移動力: ${combatUnit.movementRemaining ?? combatUnit.movement ?? 0}/${combatUnit.movement ?? 0} | 攻撃距離: ${combatUnit.attackRange ?? combatUnit.movement ?? 0}`, `§c[${getUnitDomainLabel(combatUnit.domain)}] ${combatUnit.label ?? combatUnit.id} §7(${getUnitClassLabel(combatUnit.unitClass)})§r | HP: ${combatUnit.hp ?? 0}/${combatUnit.maxHp ?? 100} | Strength: ${formatCombatStrengthText(combatUnit)} | Move: ${combatUnit.movementRemaining ?? combatUnit.movement ?? 0}/${combatUnit.movement ?? 0} | Range: ${combatUnit.attackRange ?? combatUnit.movement ?? 0}`)
                : tr("§7戦闘ユニット: なし", "§7Combat unit: None");
            const religiousUnit = tile.religiousUnit;
            const religiousUnitText = religiousUnit
                ? tr(`\n§d[Faith] ${religiousUnit.label ?? religiousUnit.id} | HP: ${religiousUnit.hp ?? 0}/${religiousUnit.maxHp ?? 100} | 宗教戦闘力: ${religiousUnit.religiousCombatStrength ?? 0} | 布教力: ${religiousUnit.evangelismPower ?? 0} | 移動力: ${religiousUnit.movementRemaining ?? religiousUnit.movement ?? 0}/${religiousUnit.movement ?? 0}${religiousUnit.hasProselytizedThisTurn ? " | §7(今ターン布教済み)" : ""}${religiousUnit.hasAttackedThisTurn ? " | §7(今ターン攻撃済み)" : ""}`, `\n§d[Faith] ${religiousUnit.label ?? religiousUnit.id} | HP: ${religiousUnit.hp ?? 0}/${religiousUnit.maxHp ?? 100} | Religious Strength: ${religiousUnit.religiousCombatStrength ?? 0} | Spread: ${religiousUnit.evangelismPower ?? 0} | Move: ${religiousUnit.movementRemaining ?? religiousUnit.movement ?? 0}/${religiousUnit.movement ?? 0}${religiousUnit.hasProselytizedThisTurn ? " | §7(Already spread this turn)" : ""}${religiousUnit.hasAttackedThisTurn ? " | §7(Already attacked this turn)" : ""}`)
                : "";
            
            // 算出量の可視化 ([Food]食料 / [Prod]生産) ※マス自体が持つベース値
            const yieldText = `§a[Food]x${tile.foodYield ?? 0} §7| §6[Prod]x${tile.productionYield ?? 0}`;

            // 💡 このマスが帰属している都市（都市そのもの、または帰属先の都市）を特定
            const cityKey = tile.city ? key : tile.belongsToCityKey;
            const cityTile = cityKey ? tiles[cityKey] : null;

            let currentYieldLine = "";
            let cityInfoLine = "";

            if (cityTile && cityTile.city) {
                const c = cityTile.city;
                if (isFriendlyOwner(cityTile.ownerId)) {
                    // 💡 市民配置ロジックを考慮した「今」実際に出ている産出量
                    const yields = getCachedCityCurrentYields(cityKey, tiles);
                    const oilText = yields.oil > 0 ? ` §7| §b[Oil]x${yields.oil}` : "";
                    const ironText = yields.iron > 0 ? ` §7| §7[Iron]x${yields.iron}` : "";
                    const faithText = (yields.faith ?? 0) > 0 ? ` §7| §d[Faith]x${yields.faith}` : "";
                    // 💡 ゴールド産出の内訳(§23)。都心の基礎値だけの都市も多いため、内訳が
                    //    1件だけ(都心のみ)でもそのまま表示する(何もない訳ではないため)。
                    const goldText = (yields.gold ?? 0) > 0
                        ? ` §7| §6[Gold]x${getCachedCityGoldBreakdown(cityKey, tiles).total} §7(${formatGoldBreakdownText(getCachedCityGoldBreakdown(cityKey, tiles))})`
                        : "";
                    currentYieldLine = tr(`\n§f今の産出(都市全体): §a[Food]x${yields.food} §7| §6[Prod]x${yields.production}${oilText}${ironText}${faithText}${goldText}`, `\n§fCurrent yield (whole city): §a[Food]x${yields.food} §7| §6[Prod]x${yields.production}${oilText}${ironText}${faithText}${goldText}`);

                    // 💡 進行中の生産(ユニット/建造物)を汎用的に表示。新しい生産物が増えても自動で対応。
                    let productionText = "";
                    if (c.production) {
                        const def = PRODUCTION_DEFS[c.production.id];
                        if (def) {
                            const progressText = Math.floor(c.production.progress * 10) / 10;
                            productionText = tr(` §7| ${def.icon}${def.label}生産中(${progressText}/${def.cost})`, ` §7| Producing ${def.icon}${def.label} (${progressText}/${def.cost})`);
                        }
                    }

                    const tpText = c.tradingPost?.status === "active" ? tr(" §7| §a[Trade]交易所稼働中", " §7| §a[Trade]Trading post active") : "";
                    const missileText = (c.missiles ?? 0) > 0 ? ` §7| §c[Missile]x${c.missiles}` : "";
                    const faithStorageText = (c.faithStorage ?? 0) > 0 ? tr(` §7| §d[Faith]信仰力${c.faithStorage}`, ` §7| §d[Faith]Faith ${c.faithStorage}`) : "";
                    let districtProductionText = "";
                    if (c.districtConstruction) {
                        const districtDef = getDistrictConstructionDef(c.districtConstruction);
                        const isBuilding = c.districtConstruction.kind === "building";
                        const districtProgressText = Math.floor(c.districtConstruction.progress * 10) / 10;
                        districtProductionText = tr(` §7| §5${districtDef?.icon ?? "[Sacred]"}${districtDef?.label ?? c.districtConstruction.id}${isBuilding ? "" : "区域"}建設中(${districtProgressText}/${c.districtConstruction.cost})`, ` §7| §5Building ${districtDef?.icon ?? "[Sacred]"}${districtDef?.label ?? c.districtConstruction.id}${isBuilding ? "" : " district"} (${districtProgressText}/${c.districtConstruction.cost})`);
                    }
                    // 💡 電力(§24)。受電量が1以上か工場を持つ都市に限って表示する。
                    const powerText = ((c.powerReceived ?? 0) > 0 || c.factory)
                        ? ` §7| §b[Power]x${c.powerReceived ?? 0}`
                        : "";
                    cityInfoLine = tr(`\n§6【${c.isCapital ? "首都" : "都市"}: ${c.name}】§f 人口:§a${c.population}§f/§e${c.housing} §f| [Worker]${getWorkerCount(c)}人 §f| [Food]貯留${c.foodStorage ?? 0} §f| §c飢餓${c.starvationTurns ?? 0}/3${productionText}${tpText}${missileText}${faithStorageText}${districtProductionText}${powerText}`, `\n§6[${c.isCapital ? "Capital" : "City"}: ${c.name}]§f Pop:§a${c.population}§f/§e${c.housing} §f| [Worker]x${getWorkerCount(c)} §f| [Food]Stored ${c.foodStorage ?? 0} §f| §cStarving ${c.starvationTurns ?? 0}/3${productionText}${tpText}${missileText}${faithStorageText}${districtProductionText}${powerText}`);
                } else {
                    // 💡 自国・同盟国以外の都市は、偵察による有利化を防ぐため詳細情報を表示しない
                    //    (存在・所有者・都市名までは領有表示で分かるが、それ以上は隠す)。
                    cityInfoLine = tr(`\n§6【${c.isCapital ? "首都" : "都市"}: ${c.name}】 §7(他国の都市のため詳細情報は非表示)`, `\n§6[${c.isCapital ? "Capital" : "City"}: ${c.name}] §7(Details hidden for foreign cities)`);
                }
            }

            // アクションバーへ出力
            setActionBarLocalized(player,
                tr(`§b[Map] 補正座標: [${tx}, ${tz}] §7| §f地形: §b${terrainLabel} §7| §f資源: §e${resourceLabel}\n`, `§b[Map] Tile: [${tx}, ${tz}] §7| §fTerrain: §b${terrainLabel} §7| §fResource: §e${resourceLabel}\n`) +
                tr(`§f領有: ${ownerText}${cityText}${facilityText}${districtText}\n`, `§fOwner: ${ownerText}${cityText}${facilityText}${districtText}\n`) +
                tr(`§fベース産出: ${yieldText}\n${combatUnitText}${religiousUnitText}`, `§fBase yield: ${yieldText}\n${combatUnitText}${religiousUnitText}`) +
                currentYieldLine +
                cityInfoLine +
                goldLine
            );
        } else {
            // 生成されたグリッドの範囲外にプレイヤーがいる場合
            setActionBarLocalized(player, tr("§7[Warning] 国境線の外（未開の地）にいます", "§7[Warning] You are outside the borders (uncharted land)"));
        }
    }
}, 10);