import { world, Player, PlayerPermissionLevel } from "@minecraft/server";
// 💡 表示言語対応のため、フォームは i18n.js のラッパー(show時にプレイヤーの言語へ解決する)を使う。
import { ActionFormData, ModalFormData, MessageFormData } from "./i18n.js";
import { ChestFormData } from "./chestForms.js";
import { getMapConfig, getTile, getTiles, setTiles, getMatchSettings, setMatchSettings, getMapGenSettings, setMapGenSettings, resetMapGenSettings, broadcast } from "./state.js";
import { worldToTile, TERRAIN_TYPES, RESOURCE_TYPES } from "./mapGen.js"
import { CITY_PROJECTS, canUseCityProject, getCityProject, getProjectAmount, turnInfoText, isPlayersTurn, joinGame, endGame, getTurnState, setTurnState, calculateCityFoodIncomes, getCityCurrentYields, getCityGoldBreakdown, formatGoldBreakdownText, debugForceVictory, connectTradeRoutes, getPlayerColor, isLuxuryResource, GOLD_PER_LUXURY_RESOURCE, STRATEGIC_RESOURCES, getCivScores, getActiveTurnLimit, getMeltdownRisk } from "./turns.js";
import { PRODUCTION_DEFS, canStartProduction, getTotalWorkerActionsRemaining, WORKER_ACTIONS_PER_UNIT, getWorkerCount, RUSH_BUY_GOLD_PER_PRODUCTION, getUnitUpgrade, getSpaceStage, getSpaceTurnsLeft } from "./production.js";
import { getFacilityIds, getFacilityDef, canInstallFacility } from "./facilities.js";
import { getDistrictIds, getDistrictDef, getDistrictConstructionDef, canStartDistrict, getDistrictBuildingIds, getDistrictBuildingDef, canStartDistrictBuilding, isSacredSiteTile, hasCityDistrict, findPillageTarget } from "./districts.js";
import {
    getReligiousUnitIds, getReligiousUnitDef, hasFoundedReligion, getReligionName,
    canFoundReligion, getTotalCivFaith, getNationalDominantReligion,
    getCityFollowers, getCityDominantReligion, getReligiousUnitCost, hasStartedInquisition,
} from "./religion.js";
import { getDefinitions, getKindLabel, getPointsLabel, getProgressState, saveProgressState, hasCompletedProgress, getDefinition, getGreatPersonPoints, GREAT_PERSON_THRESHOLD, hasCompletedAll, CULTURE_TO_SCIENCE_SHARE } from "./progression.js";
import { getRelation, sendRequest, getRequestsFor, acceptRequest, rejectRequest, breakRelation, declareWar, isAtWar, hasDiplomaticAgreement, getRelationTypeLabel, getTruceRemaining, getActiveAllianceCount, getAllianceLimit } from "./diplomacy.js";
import {
    getAttackRange, getAttackableTargets, getAttackableCityTargets, getEffectiveCombatStrength,
    isRangedUnit, getEffectiveRangedStrength, getReachablePositions, getUnitClassLabel, tileDistance,
    CITY_MAX_HP, WALL_MAX_HP, CITY_RANGED_ATTACK_RANGE, getBestRangedCombatStrength, UNIT_CLASS_LABELS,
} from "./combat.js";
import { resolveOwningCityKey, getAdjacentTileEntries } from "./adjacency.js";
import { MIN_CITY_SPACING, isFarEnoughFromCities, listCityPositions } from "./citySpacing.js";
import { getAirbaseCapacity, getBasedAirUnits, PILLAGE_MIN_HP_RATIO, canAirUnitPatrol } from "./airbase.js";
import { getRealPlayer, getActingPlayer, getControllableCivs, getActiveCivId, setActiveCivId, addVirtualCiv, removeVirtualCiv, getCivStorageHandle, resolveCivName, getVirtualCivById } from "./civs.js";
import { refreshUnitLabelAt } from "./unitLabels.js";
import { openMapMonitorMenu, describeMonitorTile } from "./mapMonitor.js";
import { MonitorFormData, MONITOR_COLS, MONITOR_ROWS } from "./monitorForm.js";
import { openProgressTreeMenu } from "./progressTree.js";
import { openBattleView } from "./battleView.js";
import { openRaceView } from "./raceView.js";
import { openCityView } from "./cityView.js";
import { getMenuStyle, setMenuStyle, showHomeMenu, showProductionPicker, showUnitsPicker, showDiplomacyPicker, showCivPicker, showListPicker, standInAt, HOME_MENU_STYLE, PICK_CIV_PREFIX, PICK_REQUEST_PREFIX, PRODUCE_AT_PREFIX, PICK_UNIT_PREFIX } from "./homeMenu.js";
import { tr, sendLocalized, broadcastLocalized, getPlayerLang, setPlayerLang, LANG_EN, LANG_JA } from "./i18n.js";

function isOperator(player) {
    return player.playerPermissionLevel === PlayerPermissionLevel.Operator;
}

// 💡 ユニットの移動・攻撃UI(候補マスの文字リスト / mapMonitor風のグリッドから選ぶ)も、
//    メニューの見た目(homeMenu.js の getMenuStyle)と同じくプレイヤー個人の好みなのでDynamic Propertyに保存する。
//    戦闘ユニット・宗教ユニットの「移動」「攻撃」、航空ユニットの「出撃」「略奪」「移設」
//    すべてをこの1つの設定で切り替える。
const UNIT_ACTION_UI_STYLE_KEY = "civ:unitActionUiStyle";

function getUnitActionUiStyle(realPlayer) {
    const style = realPlayer.getDynamicProperty(UNIT_ACTION_UI_STYLE_KEY);
    // 💡 新しいメニュー(§18)では、自分で選んでいなければスクロールのないモニター版にする。
    if (style === undefined && getMenuStyle(realPlayer) === HOME_MENU_STYLE) return "monitor";
    return style === "monitor" ? "monitor" : "list";
}

function setUnitActionUiStyle(realPlayer, style) {
    realPlayer.setDynamicProperty(UNIT_ACTION_UI_STYLE_KEY, style);
}

// 💡 チェストUIでメインメニューの各ボタンに付けるアイコン(バニラのアイテム/ブロックの
//    typeId。chestForms.js の ChestFormData.button 参照)。ここに無いactionは
//    MAIN_MENU_DEFAULT_ICON にフォールバックする。見た目の分かりやすさのための対応付けであり、
//    ゲームロジックには影響しない。
const MAIN_MENU_DEFAULT_ICON = "minecraft:paper";
const MAIN_MENU_ACTION_ICONS = {
    help: "minecraft:book",
    start: "minecraft:bell",
    join: "minecraft:name_tag",
    joinall: "minecraft:name_tag",
    claim: "minecraft:grass_block",
    buyrights: "minecraft:emerald",
    settle: "minecraft:brick",
    chop: "minecraft:iron_axe",
    installfacility: "minecraft:crafting_table",
    startdistrict: "minecraft:brick",
    startdistrictbuilding: "minecraft:brick",
    buyreligious: "minecraft:nether_star",
    movereligious: "minecraft:nether_star",
    proselytize: "minecraft:nether_star",
    technology: "minecraft:iron_ingot",
    civic: "minecraft:writable_book",
    diplomacy: "minecraft:white_banner",
    myunits: "minecraft:iron_sword",
    religion: "minecraft:nether_star",
    moveunit: "minecraft:arrow",
    attackunit: "minecraft:iron_sword",
    capturecity: "minecraft:white_banner",
    purgeheretic: "minecraft:barrier",
    healunit: "minecraft:golden_apple",
    production: "minecraft:furnace",
    launchmissile: "minecraft:tnt",
    renamecity: "minecraft:name_tag",
    endturn: "minecraft:clock",
    forceendturn: "minecraft:clock",
    endgame: "minecraft:barrier",
    matchsettings: "minecraft:redstone",
    mapgensettings: "minecraft:oak_sapling",
    debugvictory: "minecraft:totem_of_undying",
    debugtile: "minecraft:command_block",
    debugallcivs: "minecraft:spyglass",
    debugresources: "minecraft:gold_ingot",
    civmanage: "minecraft:player_head",
    togglemenustyle: "minecraft:compass",
    toggleunitactionuistyle: "minecraft:arrow",
    togglelanguage: "minecraft:book",
    mapview: "minecraft:filled_map",
    mapmonitor: "minecraft:observer",
    close: "minecraft:barrier",
};

// 💡 チェストUIの1行あたりのマス数(9×6マスの「大チェスト」前提。ChestFormData("large")参照)。
//    メインメニューの行分けはこの幅を基準に「次の行の先頭」を計算する。
const MAIN_MENU_ROW_WIDTH = 9;

/**
 * メインメニューをチェストUI(development_resource_packs/testapia_ui、§18参照)風に表示する。
 * buttons配列は各要素に任意で `group`(例: "game"/"op"/"system")を持たせられ、直前のボタンと
 * groupが変わるたびに、詰まっていた行の途中であっても次の行の先頭マスまでスロットを送る
 * ("試合に関係する操作"と"OP専用の操作"などが見た目上も行で分かれるようにするため)。
 * groupを省略した要素は既定で"game"扱い。この行送りによりスロット番号とbuttonsの
 * インデックスがずれるため、選ばれたスロット番号→buttonsインデックスの対応表を別途持つ。
 * ChestFormDataにはActionFormDataのようなbody欄が無いため、最後のマスが空いていれば
 * 「現在の状況」枠を置いてbody[](ターン情報・都市情報など)をそこへ載せる(選んでも
 * buttonsの範囲外なので何も起きず、メニューが閉じるだけ)。このリソースパックがワールド側で
 * 有効になっていない場合、マーカー文字列が付いた普通のフォームとして表示されてしまう
 * (見た目が崩れるだけで、動作自体は壊れない)。
 * @returns {Promise<number|undefined>} 選ばれたボタンの buttons 配列インデックス。
 *   キャンセルされた場合は undefined。
 */
async function showMainMenuChest(realPlayer, body, buttons) {
    const chest = new ChestFormData("large").title("Civ Tactics");
    const capacity = chest.slotCount;
    const slotToButtonIndex = [];
    let slot = 0;
    let prevGroup;
    let droppedCount = 0;
    for (let i = 0; i < buttons.length; i++) {
        const group = buttons[i].group ?? "game";
        if (prevGroup !== undefined && group !== prevGroup && slot % MAIN_MENU_ROW_WIDTH !== 0) {
            slot = Math.ceil(slot / MAIN_MENU_ROW_WIDTH) * MAIN_MENU_ROW_WIDTH;
        }
        prevGroup = group;
        // 💡 表示しきれないボタンが出た場合、無言で切り捨てず必ずプレイヤーに知らせる
        //    (チェストUIはボタン数がマスの空き状況によって54個の上限を超えうるため)。
        if (slot >= capacity) { droppedCount = buttons.length - i; break; }
        const icon = MAIN_MENU_ACTION_ICONS[buttons[i].action] ?? MAIN_MENU_DEFAULT_ICON;
        chest.button(slot, buttons[i].text, null, icon);
        slotToButtonIndex[slot] = i;
        slot++;
    }
    if (slotToButtonIndex[capacity - 1] === undefined) {
        chest.button(capacity - 1, tr("§e現在の状況", "§eCurrent Status"), body, "minecraft:writable_book");
    } else if (droppedCount === 0) {
        droppedCount = 1; // 最後のマスも通常のボタンで埋まり、「現在の状況」枠自体も表示できなかった
    }
    if (droppedCount > 0) {
        sendLocalized(realPlayer, tr(`§c[Warning] メニュー項目が多すぎて ${droppedCount} 個表示できませんでした。他の操作を先に済ませるか、状況を変えてから開き直してください。`, `§c[Warning] Too many menu items; ${droppedCount} could not be shown. Finish other actions first, or reopen after the situation changes.`));
    }
    const res = await chest.show(realPlayer);
    if (res.canceled) return undefined;
    return slotToButtonIndex[res.selection];
}

// 💡 マップビューア(§18参照)。チェストUI(9×6マス)のうち、下段1行(9マス)は
//    上下左右移動・閉じるなどの操作専用に固定し、残り5行(9×5=45マス)を実際のマップ表示に使う。
const MAP_VIEW_WIDTH = 9;
const MAP_VIEW_HEIGHT = 5;

// 💡 未所有・都市無しのマスに表示する、地形ごとのアイコン(バニラのアイテム/ブロックのtypeId)。
//    実際に地形生成(mapGen.js)で使っているブロックとできるだけ揃え、見た目から地形が
//    推測しやすいようにしている。
const MAP_VIEW_TERRAIN_ICONS = {
    grassland: "minecraft:grass_block",
    forest: "minecraft:oak_leaves",
    rainforest: "minecraft:jungle_leaves",
    desert: "minecraft:sand",
    mountain: "minecraft:stone",
    mountainRange: "minecraft:obsidian",
    cold: "minecraft:packed_ice",
    sea: "minecraft:prismarine",
    river: "minecraft:water_bucket",
    pond: "minecraft:ice",
    lake: "minecraft:blue_ice",
};
const MAP_VIEW_DEFAULT_TERRAIN_ICON = "minecraft:grass_block";

/**
 * 1マス分のタイルを、マップビューアのチェストスロット1つの見た目(アイコン・名前・説明文)に
 * 変換する。見やすさのため、意味のある情報ほど優先してアイコンに反映する:
 * 都市があれば所有者の色の旗(一目で「誰の都市か」がわかる) > 所有マスなら所有者の色の羊毛
 * (国境線・領土がひと目で色分けされる、Risk風の見た目を狙っている) > それ以外は地形そのものの
 * アイコン(資源の有無ではアイコンを変えない。資源はどのバイオームにも乗り得るため、
 * バイオームのアイコンを優先して地形の見分けやすさを保つ)。座標・地形・基礎産出量
 * (foodYield/productionYield)・資源・所有者・**戦闘ユニット/宗教ユニットの有無**は、
 * アイテムの説明欄(lore)に文字情報として必ず残すため、カーソルを合わせれば正確な情報を
 * 確認できる(ユニットの有無ではアイコンは変えない。地形/所有者の色分けの見分けやすさを
 * 優先するため)。
 */
function describeMapViewTile(tx, tz, tile) {
    const terrainLabel = TERRAIN_TYPES[tile.type]?.label ?? tile.type;
    const lore = [
        tr(`§7座標: (${tx}, ${tz})`, `§7Coords: (${tx}, ${tz})`),
        tr(`§7地形: ${terrainLabel}`, `§7Terrain: ${terrainLabel}`),
        `§6[Food]x${tile.foodYield ?? 0} §e[Prod]x${tile.productionYield ?? 0}`,
    ];
    if (tile.resource) {
        const resourceLabel = RESOURCE_TYPES[tile.resource]?.label ?? tile.resource;
        // 💡 高級資源(§23)は労働時に毎ターンゴールド+GOLD_PER_LUXURY_RESOURCEになるため、マス情報にも表示しておく。
        const goldNote = isLuxuryResource(tile.resource) ? ` §6[Gold]x${GOLD_PER_LUXURY_RESOURCE}` : "";
        lore.push(tr(`§6資源: ${resourceLabel}${goldNote}`, `§6Resource: ${resourceLabel}${goldNote}`));
    }
    if (tile.ownerId) lore.push(tr(`§b所有: ${resolveCivName(tile.ownerId) ?? "?"}`, `§bOwner: ${resolveCivName(tile.ownerId) ?? "?"}`));
    if (tile.combatUnit) {
        const u = tile.combatUnit;
        lore.push(tr(`§c[Unit] ${resolveCivName(u.ownerId) ?? "?"}の${u.label ?? u.id ?? "戦闘ユニット"} (HP ${u.hp ?? u.maxHp ?? 0}/${u.maxHp ?? 0})`, `§c[Unit] ${resolveCivName(u.ownerId) ?? "?"}'s ${u.label ?? u.id ?? "combat unit"} (HP ${u.hp ?? u.maxHp ?? 0}/${u.maxHp ?? 0})`));
    }
    if (tile.religiousUnit) {
        const u = tile.religiousUnit;
        lore.push(tr(`§d[Missionary] ${resolveCivName(u.ownerId) ?? "?"}の${u.label ?? "宗教ユニット"} (HP ${u.hp ?? u.maxHp ?? 0}/${u.maxHp ?? 0})`, `§d[Missionary] ${resolveCivName(u.ownerId) ?? "?"}'s ${u.label ?? "religious unit"} (HP ${u.hp ?? u.maxHp ?? 0}/${u.maxHp ?? 0})`));
    }

    if (tile.city) {
        const color = tile.ownerId ? getPlayerColor(tile.ownerId) : "white";
        lore.push(`§c[HP] ${Math.max(0, Math.round(tile.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}${tile.city.wall ? ` §b[Wall] ${Math.max(0, Math.round(tile.city.wallHp ?? WALL_MAX_HP))}/${WALL_MAX_HP}` : ""}`);
        return {
            icon: `minecraft:${color}_banner`,
            name: tr(`§e[City] ${tile.city.name ?? "都市"}${tile.city.isCapital ? " §6(首都)" : ""}`, `§e[City] ${tile.city.name ?? "City"}${tile.city.isCapital ? " §6(Capital)" : ""}`),
            lore,
        };
    }
    if (tile.ownerId) {
        const color = getPlayerColor(tile.ownerId);
        return { icon: `minecraft:${color}_wool`, name: `§f${terrainLabel}`, lore };
    }
    return { icon: MAP_VIEW_TERRAIN_ICONS[tile.type] ?? MAP_VIEW_DEFAULT_TERRAIN_ICON, name: `§8${terrainLabel}`, lore };
}

/**
 * OP専用(テスト機能): マップ全体をチェストUIで一覧できるビューア。マップ全体は54マスの
 * チェストに収まりきらないことが多いため、一度に9×5マス分だけを表示し、下段1行(9マス)の
 * 上下左右ボタンで表示範囲を1画面分ずつ(横9マス/縦5マス)動かしながら見ていく。
 * チェストUI専用の画面(§18参照。グリッド状の情報は通常のフォームでは表現しづらいため、
 * 通常フォーム版は用意していない)であり、補助リソースパックが無効な状態で開くと
 * 崩れた見た目になる(壊れはしない)。
 * @param {number} [viewX] 表示範囲の左上のタイルX座標(省略時はマップ中央)
 * @param {number} [viewZ] 表示範囲の左上のタイルZ座標(省略時はマップ中央)
 */
async function openMapViewMenu(realPlayer, viewX, viewZ) {
    const config = getMapConfig();
    if (!config) {
        sendLocalized(realPlayer, tr("§cマップがまだ生成されていません。", "§cThe map has not been generated yet."));
        await openAdminMenu(realPlayer);
        return;
    }

    const maxX = Math.max(0, config.width - MAP_VIEW_WIDTH);
    const maxZ = Math.max(0, config.height - MAP_VIEW_HEIGHT);
    const x = Math.max(0, Math.min(viewX ?? Math.floor((config.width - MAP_VIEW_WIDTH) / 2), maxX));
    const z = Math.max(0, Math.min(viewZ ?? Math.floor((config.height - MAP_VIEW_HEIGHT) / 2), maxZ));

    const tiles = getTiles();
    const chest = new ChestFormData("large").title(tr("Civ Tactics マップ", "Civ Tactics Map"));
    for (let row = 0; row < MAP_VIEW_HEIGHT; row++) {
        const tz = z + row;
        if (tz >= config.height) continue;
        for (let col = 0; col < MAP_VIEW_WIDTH; col++) {
            const tx = x + col;
            if (tx >= config.width) continue;
            const tile = tiles[`${tx},${tz}`];
            if (!tile) continue;
            const { icon, name, lore } = describeMapViewTile(tx, tz, tile);
            chest.button(row * MAP_VIEW_WIDTH + col, name, lore, icon);
        }
    }

    // 💡 下段(スロット45〜53)は操作専用。十字型に配置する(西=46, 北=48, 現在地=49,
    //    南=50, 東=52)。47・51は意図的に空白のままにして、方向ボタンの押し間違いを防ぐ。
    const controlRow = MAP_VIEW_HEIGHT * MAP_VIEW_WIDTH;
    chest.button(controlRow + 0, tr("§e使い方", "§eHelp"), [
        tr("§7下段のボタンで表示範囲を移動できます。", "§7Use the bottom buttons to move the view."),
        tr("§7マスの色は所有者(領土)、旗は都市を表します。", "§7Tile colors show owners (territory); banners show cities."),
    ], "minecraft:book");
    chest.button(controlRow + 1, tr("§b◀ 西へ移動", "§b◀ Move west"), null, "minecraft:arrow");
    chest.button(controlRow + 3, tr("§b▲ 北へ移動", "§b▲ Move north"), null, "minecraft:arrow");
    chest.button(controlRow + 4, tr("§a現在地", "§aCurrent location"), [
        tr(`§7X: ${x} 〜 ${Math.min(config.width, x + MAP_VIEW_WIDTH) - 1}`, `§7X: ${x} - ${Math.min(config.width, x + MAP_VIEW_WIDTH) - 1}`),
        tr(`§7Z: ${z} 〜 ${Math.min(config.height, z + MAP_VIEW_HEIGHT) - 1}`, `§7Z: ${z} - ${Math.min(config.height, z + MAP_VIEW_HEIGHT) - 1}`),
    ], "minecraft:compass");
    chest.button(controlRow + 5, tr("§b▼ 南へ移動", "§b▼ Move south"), null, "minecraft:arrow");
    chest.button(controlRow + 7, tr("§b▶ 東へ移動", "§b▶ Move east"), null, "minecraft:arrow");
    chest.button(controlRow + 8, tr("§c戻る", "§cBack"), null, "minecraft:barrier");

    const res = await chest.show(realPlayer);
    if (res.canceled || res.selection === undefined) return;

    switch (res.selection) {
        case controlRow + 1: await openMapViewMenu(realPlayer, x - MAP_VIEW_WIDTH, z); return;
        case controlRow + 3: await openMapViewMenu(realPlayer, x, z - MAP_VIEW_HEIGHT); return;
        case controlRow + 5: await openMapViewMenu(realPlayer, x, z + MAP_VIEW_HEIGHT); return;
        case controlRow + 7: await openMapViewMenu(realPlayer, x + MAP_VIEW_WIDTH, z); return;
        case controlRow + 8: await openAdminMenu(realPlayer); return;
        default: await openMapViewMenu(realPlayer, x, z); return; // マスや情報欄をタップした場合は同じ範囲を再表示
    }
}

/** 「管理者」から開いた画面の戻り先。操作中の国のメニューとして、管理者の一覧を開き直す(§18)。 */
const openAdminMenu = (realPlayer) => openMainMenu(getActingPlayer(realPlayer), "homeadmin");

/**
 * @param {Player} player
 * @param {"homesettings"|"homeadmin"} [submenu] 新しいメニュー(§18)で、最初の画面の代わりに開く一覧。そこから開いた画面の戻り先に使う
 */
export async function openMainMenu(player, submenu = undefined) {
    const config = getMapConfig();
    const body = [turnInfoText()];
    const isOp = isOperator(player);
    const matchSettings = getMatchSettings();
    body.push(tr(`§7[Settings] 産出倍率: x${matchSettings.yieldMultiplier} | 不可侵条約・同盟: ${matchSettings.diplomacyEnabled ? "有効" : "無効"}`, `§7[Settings] Yield multiplier: x${matchSettings.yieldMultiplier} | Pacts/alliances: ${matchSettings.diplomacyEnabled ? "On" : "Off"}`));
    // 💡 操作できる国家が複数ある(=テスト国家を追加済みの)OPには、今どちらを操作中か明示する。
    if (getControllableCivs(getRealPlayer(player)).length > 1) {
        body.push(tr(`§d[Acting] 操作中の国家: ${player.name}`, `§d[Acting] Controlling civ: ${player.name}`));
    }
    const turn = getTurnState();
    const rights = (turn && turn.playerRights) ? (turn.playerRights[player.id] ?? 0) : 0;
    body.push(tr(`§e保有中の開拓権: ${rights} 回`, `§eSettling rights: ${rights}`));
    const science = player.getDynamicProperty("science") ?? 0;
    const culture = player.getDynamicProperty("culture") ?? 0;
    body.push(tr(`§a科学力: ${science} | §d文化力: ${culture}`, `§aScience: ${science} | §dCulture: ${culture}`));

    const technologyState = getProgressState(player, "technology");
    const civicState = getProgressState(player, "civic");
    const technologyDef = technologyState.activeId ? getDefinitions("technology")[technologyState.activeId] : null;
    const civicDef = civicState.activeId ? getDefinitions("civic")[civicState.activeId] : null;
    body.push(tr(`§a研究: ${technologyDef ? `${technologyDef.label} (${technologyState.progress}/${technologyDef.cost})` : "未選択"} | §d社会制度: ${civicDef ? `${civicDef.label} (${civicState.progress}/${civicDef.cost})` : "未選択"}`, `§aResearch: ${technologyDef ? `${technologyDef.label} (${technologyState.progress}/${technologyDef.cost})` : "None"} | §dCivic: ${civicDef ? `${civicDef.label} (${civicState.progress}/${civicDef.cost})` : "None"}`));

    // 💡 新機能: プレイヤーの石油保有量をDynamicPropertyから取得してUIに表示
    const oil = player.getDynamicProperty("strategic_oil") ?? 0;
    body.push(tr(`§b保有中の石油: ${oil} 個`, `§bOil: ${oil}`));
    const iron = player.getDynamicProperty("strategic_iron") ?? 0;
    body.push(tr(`§7保有中の鉄: ${iron} 個`, `§7Iron: ${iron}`));
    const horse = player.getDynamicProperty("strategic_horse") ?? 0;
    body.push(tr(`§6保有中の馬: ${horse} 個`, `§6Horses: ${horse}`));
    const gold = player.getDynamicProperty("strategic_gold") ?? 0;
    body.push(tr(`§6保有中のゴールド: ${gold}${gold < 0 ? " §c(破産中！毎ターン-10ごとに1体強制解散)" : ""}`, `§6Gold: ${gold}${gold < 0 ? " §c(Bankrupt! 1 unit is disbanded per -10 each turn)" : ""}`));
    const coal = player.getDynamicProperty("strategic_coal") ?? 0;
    const uranium = player.getDynamicProperty("strategic_uranium") ?? 0;
    body.push(tr(`§8保有中の石炭: ${coal} 個 §f| §a保有中のウラン: ${uranium} 個`, `§8Coal: ${coal} §f| §aUranium: ${uranium}`));

    // 💡 戦闘勝利ポイント(他ゲームでいうレート的なもの。ゲームを跨いで持続する)
    const victoryPoints = player.getDynamicProperty("civ:victoryPoints") ?? 0;
    body.push(tr(`§6[Victory] 勝利ポイント: ${victoryPoints}`, `§6[Victory] Victory points: ${victoryPoints}`));
    // 💡 ターン数の上限があるときだけ、時間切れの勝敗を決める得点と順位を出す(§16)。
    if (turn.started && getActiveTurnLimit() > 0) {
        const scores = getCivScores();
        const mine = scores.find(s => s.id === player.id);
        if (mine) body.push(tr(`§6[Score] 得点: ${mine.score} (${mine.rank}位/${scores.length}国)`, `§6[Score] Score: ${mine.score} (#${mine.rank} of ${scores.length})`));
    }

    let currentTile = null;
    let hasAnyCity = false;
    let capitalPopulation = 0;
    let tileLabel = null;
    let tx = 0;
    let tz = 0;

    const incomes = config ? calculateCityFoodIncomes(player.id) : {};
    const allTiles = config ? getTiles() : {};

    if (config) {
        for (const k in allTiles) {
            if (allTiles[k].ownerId === player.id && allTiles[k].city) {
                hasAnyCity = true;
                if (allTiles[k].city.isCapital) { capitalPopulation = allTiles[k].city.population; }
            }
        }

        const tilePos = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
        tx = tilePos.tx;
        tz = tilePos.tz;
        currentTile = getTile(tx, tz);
        
        if (currentTile) {
            const chopText = currentTile.isChopped ? tr("§d(伐採済)§b", "§d(chopped)§b") : "";
            tileLabel = `[${tx},${tz}] ${TERRAIN_TYPES[currentTile.type]?.label ?? currentTile.type}${chopText}`;
            
            let resLabel = tr("なし", "None");
            if (currentTile.resource && RESOURCE_TYPES[currentTile.resource]) {
                resLabel = `§e${RESOURCE_TYPES[currentTile.resource].label}§b`;
                // 💡 高級資源(§23)は労働時に毎ターンゴールド+GOLD_PER_LUXURY_RESOURCEになるため、マス情報にも表示しておく。
                if (isLuxuryResource(currentTile.resource)) resLabel += ` §6[Gold]x${GOLD_PER_LUXURY_RESOURCE}§b`;
            }

            body.push(tr(`\n§b現在地: ${tileLabel} | 資源: ${resLabel}`, `\n§bLocation: ${tileLabel} | Resource: ${resLabel}`));
            body.push(tr(`§bマス固有食料産出: §6[Food]x${currentTile.foodYield ?? 1} §b| 生産力: §e[Prod]x${currentTile.productionYield ?? 1}`, `§bTile food yield: §6[Food]x${currentTile.foodYield ?? 1} §b| Production: §e[Prod]x${currentTile.productionYield ?? 1}`));
            body.push(tr(`§b所有者: ${currentTile.ownerName ? "§f" + currentTile.ownerName : "§7未所有"}`, `§bOwner: ${currentTile.ownerName ? "§f" + currentTile.ownerName : "§7Unowned"}`));

            // 💡 このマスにいる戦闘ユニットの情報(自分のものでも、他国のものでも表示する)
            if (currentTile.combatUnit) {
                const unit = currentTile.combatUnit;
                const unitOwnerText = unit.ownerId === player.id ? tr("§a自分", "§aYou") : tr(`§c${unit.ownerName ?? "不明"}`, `§c${unit.ownerName ?? "Unknown"}`);
                const unitStrengthText = isRangedUnit(unit)
                    ? tr(`遠距離${getEffectiveRangedStrength(unit)}/近距離${getEffectiveCombatStrength(unit)}`, `Ranged ${getEffectiveRangedStrength(unit)} / Melee ${getEffectiveCombatStrength(unit)}`)
                    : `${getEffectiveCombatStrength(unit)}`;
                const unitRemaining = unit.movementRemaining ?? unit.movement ?? 0;
                body.push(tr(`§b戦闘ユニット: §f${unit.label ?? unit.id} §7(所有:${unitOwnerText}§7) HP:${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100} §f戦闘力:${unitStrengthText} §f移動:${unitRemaining}/${unit.movement ?? 0} §f攻撃距離:${getAttackRange(unit)}`, `§bCombat unit: §f${unit.label ?? unit.id} §7(Owner: ${unitOwnerText}§7) HP:${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100} §fStrength:${unitStrengthText} §fMove:${unitRemaining}/${unit.movement ?? 0} §fRange:${getAttackRange(unit)}`));
            } else {
                body.push(tr(`§7戦闘ユニット: なし`, `§7Combat unit: None`));
            }

            // 💡 このマスに施設が設置されている場合、その情報も表示する
            if (currentTile.facility) {
                const facilityOwnerText = currentTile.facility.ownerId === player.id ? tr("§a自分", "§aYou") : tr(`§c${currentTile.facility.ownerName ?? "不明"}`, `§c${currentTile.facility.ownerName ?? "Unknown"}`);
                body.push(tr(`§b施設: §f${currentTile.facility.label ?? currentTile.facility.id} §7(所有:${facilityOwnerText}§7)`, `§bFacility: §f${currentTile.facility.label ?? currentTile.facility.id} §7(Owner: ${facilityOwnerText}§7)`));
            }

            // 💡 このマスに区域が設置(または建設中)の場合、その情報も表示する
            if (currentTile.district) {
                const districtOwnerText = currentTile.district.ownerId === player.id ? tr("§a自分", "§aYou") : tr(`§c${currentTile.district.ownerName ?? "不明"}`, `§c${currentTile.district.ownerName ?? "Unknown"}`);
                body.push(tr(`§b区域: §f${currentTile.district.label ?? currentTile.district.id} §7(所有:${districtOwnerText}§7)`, `§bDistrict: §f${currentTile.district.label ?? currentTile.district.id} §7(Owner: ${districtOwnerText}§7)`));
            } else if (currentTile.underDistrictConstruction) {
                body.push(tr(`§b区域: §7建設中...`, `§bDistrict: §7Under construction...`));
            }

            // 💡 このマスに宗教ユニットがいる場合、その情報も表示する(戦闘ユニットとは別レイヤー)
            if (currentTile.religiousUnit) {
                const ru = currentTile.religiousUnit;
                const ruOwnerText = ru.ownerId === player.id ? tr("§a自分", "§aYou") : tr(`§c${ru.ownerName ?? "不明"}`, `§c${ru.ownerName ?? "Unknown"}`);
                body.push(tr(`§b宗教ユニット: §f${ru.label ?? ru.id} §7(所有:${ruOwnerText}§7) HP:${Math.max(0, Math.round(ru.hp ?? 0))}/${ru.maxHp ?? 100} 布教力:${ru.evangelismPower ?? 0} 移動:${ru.movementRemaining ?? ru.movement ?? 0}/${ru.movement ?? 0}`, `§bReligious unit: §f${ru.label ?? ru.id} §7(Owner: ${ruOwnerText}§7) HP:${Math.max(0, Math.round(ru.hp ?? 0))}/${ru.maxHp ?? 100} Spread:${ru.evangelismPower ?? 0} Move:${ru.movementRemaining ?? ru.movement ?? 0}/${ru.movement ?? 0}`));
            }

            if (currentTile.city) {
                const city = currentTile.city;
                // 💡 自国・同盟国以外の都市は、偵察による有利化を防ぐため詳細情報(人口・生産・
                //    備蓄・区域建設・交易路・宗教的圧力の内訳・ミサイル在庫等)を表示しない
                //    (存在・所有者・都市名までは他の箇所の表示で分かるが、それ以上は隠す)。
                //    ただし、このゲームに参加していない(turn.playerOrderに含まれない)純粋な
                //    観戦者には、偵察による有利不利が生じ得ないためこの制限を適用しない。
                const viewerIsParticipant = Array.isArray(turn.playerOrder) && turn.playerOrder.includes(player.id);
                const isFriendlyCity = !viewerIsParticipant
                    || currentTile.ownerId === player.id
                    || hasDiplomaticAgreement(player.id, currentTile.ownerId);

                // 💡 都心のHP/防壁シールドは「攻め落とせるかどうか」の判断に直結する軍事情報のため、
                //    人口・生産などとは違い、敵国の都市でも常に表示する(§13)。
                const cityHpText = `§c[HP] ${Math.max(0, Math.round(city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}` +
                    (city.wall ? ` §f| §b[Wall] ${Math.max(0, Math.round(city.wallHp ?? WALL_MAX_HP))}/${WALL_MAX_HP}` : tr(" §7(防壁なし)", " §7(no walls)"));

                // 💡 宇宙計画(§8)の進み具合は、止めに行く判断に使うので、敵国の都市でも表示する。
                const spaceText = formatSpaceProgramText(city);

                if (!isFriendlyCity) {
                    body.push(tr(`\n§6【${city.isCapital ? "首都" : "地方都市"}: ${city.name}】 §7(他国の都市のため詳細情報は非表示)`, `\n§6[${city.isCapital ? "Capital" : "City"}: ${city.name}] §7(Details hidden for foreign cities)`));
                    body.push(`§f  - ${cityHpText}`);
                    if (spaceText) body.push(spaceText);
                } else {
                const threshold = 10 + (city.population - 1) * 2;
                const totalIncome = incomes[`${tx},${tz}`] ?? 0;

                const currentYields = getCityCurrentYields(`${tx},${tz}`, allTiles);

                body.push(tr(`\n§6【${city.isCapital ? "首都" : "地方都市"}: ${city.name}】`, `\n§6[${city.isCapital ? "Capital" : "City"}: ${city.name}]`));
                body.push(`§f  - ${cityHpText}`);
                if (spaceText) body.push(spaceText);
                body.push(tr(`§f  - 人口: §a${city.population} §f/ 住宅上限: §e${city.housing} §f| [Worker] 労働者: §b${getWorkerCount(city)} 人 §7(残り行動:${getTotalWorkerActionsRemaining(city)})`, `§f  - Pop: §a${city.population} §f/ Housing: §e${city.housing} §f| [Worker] Workers: §b${getWorkerCount(city)} §7(Actions left: ${getTotalWorkerActionsRemaining(city)})`));
                body.push(tr(`§f  - [Yield] 現市民の選択総出力: §6[Food]x${currentYields.food} §f/ §e[Prod]x${currentYields.production} §f/ §d[Faith]x${currentYields.faith ?? 0} §f/ §7[Iron]x${currentYields.iron ?? 0}${currentYields.science ? ` §f/ §b[Science]x${currentYields.science}` : ""}`, `§f  - [Yield] Total from worked tiles: §6[Food]x${currentYields.food} §f/ §e[Prod]x${currentYields.production} §f/ §d[Faith]x${currentYields.faith ?? 0} §f/ §7[Iron]x${currentYields.iron ?? 0}${currentYields.science ? ` §f/ §b[Science]x${currentYields.science}` : ""}`));

                // 💡 ゴールド産出の内訳(§23)。
                if ((currentYields.gold ?? 0) > 0) {
                    const goldBreakdown = getCityGoldBreakdown(`${tx},${tz}`, allTiles);
                    body.push(tr(`§6  - [Gold] 今の産出: ${goldBreakdown.total} §7(${formatGoldBreakdownText(goldBreakdown)})`, `§6  - [Gold] Current yield: ${goldBreakdown.total} §7(${formatGoldBreakdownText(goldBreakdown)})`));
                }

                // 💡 電力(§24)。発電所からの受給量がある、またはこの都市が工場を持つ場合のみ表示する
                //    (工業地帯と無関係な都市の情報欄を電力0の行で埋めないため)。
                if ((city.powerReceived ?? 0) > 0 || city.factory) {
                    const sources = (city.powerSources ?? []).map(s => `${s.plantLabel}@${s.fromCityName} +${s.amount}`).join(tr("、", ", "));
                    body.push(tr(`§b  - [Power] 受電量: ${city.powerReceived ?? 0}${sources ? ` §7(内訳: ${sources})` : " §7(電力供給なし)"}`, `§b  - [Power] Power received: ${city.powerReceived ?? 0}${sources ? ` §7(Sources: ${sources})` : " §7(no power supply)"}`));
                }

                // 💡 進行中の生産(ユニット/建造物)を汎用的に表示。新しい生産物を増やしても自動で対応する。
                if (city.production) {
                    const def = PRODUCTION_DEFS[city.production.id];
                    if (def) {
                        const progressText = Math.floor(city.production.progress * 10) / 10;
                        body.push(tr(`§f  - ${def.icon} ${def.label}: §7生産中 (${progressText}/${city.production.cost})`, `§f  - ${def.icon} ${def.label}: §7Producing (${progressText}/${city.production.cost})`));
                    }
                } else {
                    body.push(tr(`§f  - §7現在生産中の物はありません`, `§f  - §7Nothing is being produced`));
                }
                const projectLabel = CITY_PROJECTS[getCityProject(`${tx},${tz}`, allTiles)].label;
                body.push(tr(`§f  - 空いたときの使い道: §a${projectLabel}`, `§f  - While idle: §a${projectLabel}`));

                // 💡 進行中の区域建設(city.production とは別枠)も表示する。
                if (city.districtConstruction) {
                    const districtDef = getDistrictConstructionDef(city.districtConstruction);
                    const isBuilding = city.districtConstruction.kind === "building";
                    const districtProgressText = Math.floor(city.districtConstruction.progress * 10) / 10;
                    body.push(tr(`§f  - ${districtDef?.icon ?? "[Sacred]"} ${districtDef?.label ?? city.districtConstruction.id}: §7${isBuilding ? "" : "区域"}建設中 (${districtProgressText}/${city.districtConstruction.cost})`, `§f  - ${districtDef?.icon ?? "[Sacred]"} ${districtDef?.label ?? city.districtConstruction.id}: §7${isBuilding ? "Under construction" : "District under construction"} (${districtProgressText}/${city.districtConstruction.cost})`));
                }

                if (city.tradingPost?.status === "active") {
                    body.push(tr(`§f  - [Trade] 交易所: §a稼働中`, `§f  - [Trade] Trading post: §aActive`));
                    if (city.tradingPost.routes && city.tradingPost.routes.length > 0) {
                        for (const r of city.tradingPost.routes) {
                            const targetName = allTiles[r.targetKey]?.city?.name ?? tr(`未知の都市(${r.targetKey})`, `Unknown city (${r.targetKey})`);
                            const scienceText = r.scienceBonus > 0 ? tr(` §b科学力+${r.scienceBonus}§7`, ` §bScience +${r.scienceBonus}§7`) : "";
                            const goldText = r.goldBonus > 0 ? tr(` §6ゴールド+${r.goldBonus}§7`, ` §6Gold +${r.goldBonus}§7`) : "";
                            body.push(tr(`    §7-> [Link] 【${targetName}】残:${r.remainingTurns}T (食料 §a+${r.bonus}§7${scienceText}${goldText})`, `    §7-> [Link] [${targetName}] ${r.remainingTurns}T left (Food §a+${r.bonus}§7${scienceText}${goldText})`));
                        }
                    } else {
                        body.push(tr(`    §7-> [Link] 交易路: 接続対象(他の都市)なし`, `    §7-> [Link] Trade route: no target city to connect`));
                    }
                } else {
                    body.push(tr(`§f  - [Trade] 交易所: §7未建設`, `§f  - [Trade] Trading post: §7Not built`));
                }

                body.push(tr(`§f  - 貯留食料: [Food] ${city.foodStorage ?? 0} / 成長まで: ${threshold}`, `§f  - Stored food: [Food] ${city.foodStorage ?? 0} / Growth at: ${threshold}`));
                body.push(tr(`§f  - 貯留信仰力: §d[Faith] ${city.faithStorage ?? 0}`, `§f  - Stored faith: §d[Faith] ${city.faithStorage ?? 0}`));

                // 💡 新機能: この都市の宗教的圧力の内訳(どの宗教が何%、信仰者は何人か)を表示する。
                const pressures = city.religiousPressure ?? {};
                const totalPressure = Object.values(pressures).reduce((sum, v) => sum + v, 0);
                if (totalPressure > 0) {
                    const dominantCivId = getCityDominantReligion(city);
                    const followers = getCityFollowers(city);
                    body.push(tr(`§f  - §d[Religion] 宗教的圧力の内訳 (合計: ${Math.floor(totalPressure)}):`, `§f  - §d[Religion] Religious pressure breakdown (Total: ${Math.floor(totalPressure)}):`));
                    const sortedCivIds = Object.keys(pressures).sort((a, b) => (pressures[b] ?? 0) - (pressures[a] ?? 0));
                    for (const civId of sortedCivIds) {
                        const pressure = pressures[civId] ?? 0;
                        if (pressure <= 0) continue;
                        const civName = resolveCivName(civId) ?? tr("不明な国家", "Unknown civ");
                        const religionName = getReligionName(getCivStorageHandle(civId)) ?? tr("無名の宗教", "Nameless Religion");
                        const percent = (pressure / totalPressure) * 100;
                        const followerCount = Math.floor(followers[civId] ?? 0);
                        const dominantMark = civId === dominantCivId ? "§a[Dominant]§7 " : "";
                        body.push(tr(`    §7-> ${dominantMark}【${religionName}】§7(${civName}) 圧力:${Math.floor(pressure)} (${percent.toFixed(1)}%) 信仰者:${followerCount}人`, `    §7-> ${dominantMark}[${religionName}]§7(${civName}) Pressure:${Math.floor(pressure)} (${percent.toFixed(1)}%) Followers:${followerCount}`));
                    }
                } else {
                    body.push(tr(`§f  - §d[Religion] 宗教的圧力: §7なし`, `§f  - §d[Religion] Religious pressure: §7None`));
                }

                body.push(tr(`§f  - 不足飢餓: §c${city.starvationTurns ?? 0} / 3 ターン`, `§f  - Starvation: §c${city.starvationTurns ?? 0} / 3 turns`));

                if ((city.missiles ?? 0) > 0) {
                    body.push(tr(`§f  - [Missile] 保有ミサイル: §c${city.missiles} 発`, `§f  - [Missile] Missiles: §c${city.missiles}`));
                }
                }
            } else {
                if (currentTile.ownerId === player.id && currentTile.belongsToCityKey) {
                    const belongsCityTile = allTiles[currentTile.belongsToCityKey];
                    if (belongsCityTile && belongsCityTile.city) {
                        body.push(tr(`\n§b帰属都市: 【${belongsCityTile.city.name}】`, `\n§bOwning city: [${belongsCityTile.city.name}]`));
                        body.push(tr(`§7(この領地で稼働できる労働者: [Worker]x${getWorkerCount(belongsCityTile.city)}、残り行動:${getTotalWorkerActionsRemaining(belongsCityTile.city)})`, `§7(Workers available for this territory: [Worker]x${getWorkerCount(belongsCityTile.city)}, actions left: ${getTotalWorkerActionsRemaining(belongsCityTile.city)})`));
                    }
                }
            }
        }
    }

    const buttons = [];
    buttons.push({ text: tr("§b[Help] ルール説明を見る", "§b[Help] View the rules"), action: "help" });
    if (!turn.started) {
        if (isOp) { buttons.push({ text: tr("ゲームを開始する", "Start the game"), action: "start" });  }
        buttons.push({ text: tr("ゲームに参加する", "Join the game"), action: "join" });
        if (isOp) buttons.push({ text: tr("§d[Join] 【管理者】全プレイヤーを参加待機状態にする", "§d[Join] [Admin] Put all players on the waiting list"), action: "joinall" });
    } else {
        buttons.push({ text: tr("§a[Tech] 研究ツリー", "§a[Tech] Technology tree"), action: "technology" });
        buttons.push({ text: tr("§d[Civic] 社会制度ツリー", "§d[Civic] Civic tree"), action: "civic" });
    }
    // 💡 外交メニューはゲーム中(ターン制開始後)ならいつでも開けるようにする。
    //    ("使節団"civicの完了を条件にしていたが、ゲーム参加者との関係確認自体は常にできてよいため撤廃)
    if (turn.started) {
        buttons.push({ text: tr("§b[Diplomacy] 外交メニュー", "§b[Diplomacy] Diplomacy menu"), action: "diplomacy" });
        buttons.push({ text: tr("§f[Combat] 自分の戦闘ユニット一覧", "§f[Combat] My combat units"), action: "myunits" });
        buttons.push({ text: tr("§9[Airbase] 航空部隊一覧", "§9[Airbase] Air units"), action: "airunits" });
        buttons.push({ text: tr("§d[Religion] 宗教", "§d[Religion] Religion"), action: "religion" });
        // 💡 新機能: 偉人システム。3種別(科学/文化/信仰)のいずれか1つでも閾値に達していれば
        //    メニューに表示する(閾値未満のときは招聘できる偉人がいないため表示しない)。
        const greatPersonPoints = getGreatPersonPoints(player);
        if (Object.values(greatPersonPoints).some((v) => v >= GREAT_PERSON_THRESHOLD)) {
            buttons.push({ text: tr("§b[Great] 偉人を招聘する", "§b[Great] Recruit a great person"), action: "greatperson" });
        }
    }
    
    if (currentTile && !currentTile.ownerId) {
        buttons.push({ text: tr("このマスを領有する (人口1消費)", "Claim this tile (costs 1 population)"), action: "claim" });
    }
    if (hasAnyCity && capitalPopulation >= 3) {
        buttons.push({ text: tr(`§a開拓権を獲得する (首都人口-2)`, `§aAcquire a settling right (capital population -2)`), action: "buyrights" });
    }
    if (currentTile && !currentTile.city && (!currentTile.ownerId || currentTile.ownerId === player.id) && isFarEnoughFromCities(tx, tz, listCityPositions(getTiles()))) {
        const label = !hasAnyCity ? tr("最初の都市(首都)を建てる", "Found your first city (capital)") : tr("新都市を建設 (開拓権x1消費)", "Found a new city (uses 1 settling right)");
        buttons.push({ text: `§6${label}`, action: "settle" });
    }

    // 💡 新機能: 今立っているマスが自分の都市なら「名前変更ボタン」を表示
    if (currentTile && currentTile.city && currentTile.ownerId === player.id) {
        buttons.push({ text: tr("[Rename] 都市の名前を変更する", "[Rename] Rename this city"), action: "renamecity" });
    }

    // 💡 新機能: 生産(ユニット/建造物)をまとめたサブメニューへの入口
    if (currentTile && currentTile.city && currentTile.ownerId === player.id) {
        buttons.push({ text: tr("§b[Production] 生産メニューを開く", "§b[Production] Open the production menu"), action: "production" });

        if ((currentTile.city.missiles ?? 0) > 0) {
            buttons.push({ text: tr(`§c[Missile] ミサイルを発射する (在庫:${currentTile.city.missiles})`, `§c[Missile] Launch a missile (stock: ${currentTile.city.missiles})`), action: "launchmissile" });
        }

        if (currentTile.city.production) {
            const remaining = Math.max(0, currentTile.city.production.cost - currentTile.city.production.progress);
            const goldCost = Math.ceil(remaining * RUSH_BUY_GOLD_PER_PRODUCTION);
            buttons.push({ text: tr(`§6[Gold] ゴールドで即時完成 (必要:${goldCost})`, `§6[Gold] Complete instantly with gold (cost: ${goldCost})`), action: "rushbuy" });
        }
    }

    // 💡 都市の地図(§18)は専用の画面なので、新しいメニューにだけ出す。都市があれば、どこに立っていても開ける。
    if (hasAnyCity && getMenuStyle(getRealPlayer(player)) === HOME_MENU_STYLE) {
        buttons.push({ text: tr("都市の地図を見る", "View the city map"), action: "cityview" });
    }
    // 💡 勝利レース(§18)も専用の画面。相手がいない試合には勝敗が無いので出さない。
    if (turn.started && turn.playerOrder.length >= 2 && getMenuStyle(getRealPlayer(player)) === HOME_MENU_STYLE) {
        buttons.push({ text: tr("勝利レースを見る", "View the victory race"), action: "victoryrace" });
    }

    if (currentTile && currentTile.ownerId === player.id && (currentTile.type === "forest" || currentTile.type === "rainforest") && !currentTile.isChopped) {
        buttons.push({ text: tr("§d[Chop] このマスの森林を伐採する (住宅上限+1)", "§d[Chop] Chop this tile's forest (+1 housing)"), action: "chop" });
    }
    if (currentTile && currentTile.ownerId === player.id && !currentTile.city && !currentTile.facility) {
        buttons.push({ text: tr("§7[Facility] 施設を設置する", "§7[Facility] Build a facility"), action: "installfacility" });
    }
    if (currentTile && currentTile.ownerId === player.id && !currentTile.city && !currentTile.district && !currentTile.underDistrictConstruction) {
        buttons.push({ text: tr("§5[District] 区域を配置する", "§5[District] Place a district"), action: "startdistrict" });
    }
    if (currentTile && currentTile.ownerId === player.id && currentTile.district) {
        buttons.push({ text: tr("§5[District] 区域専用の建造物を建設する", "§5[District] Build a district building"), action: "startdistrictbuilding" });
    }
    if (currentTile && currentTile.city && currentTile.ownerId === player.id && hasFoundedReligion(player)) {
        buttons.push({ text: tr("§d[Faith] 宗教ユニットを購入する", "§d[Faith] Buy a religious unit"), action: "buyreligious" });
    }
    if (currentTile && currentTile.city && currentTile.ownerId === player.id && currentTile.city.wall) {
        if (!currentTile.city.rangedAttackUsedThisTurn) {
            buttons.push({ text: tr("§c[Siege] 都市の遠距離攻撃", "§c[Siege] City ranged attack"), action: "citychargedattack" });
        }
        if ((currentTile.city.wallHp ?? WALL_MAX_HP) < WALL_MAX_HP && !currentTile.city.attackedRecently) {
            buttons.push({ text: tr("§a[Repair] 防壁を修理する (労働者の行動回数を1消費)", "§a[Repair] Repair walls (uses 1 worker action)"), action: "repairwall" });
        }
    }
    if (currentTile?.combatUnit?.ownerId === player.id) {
        buttons.push({ text: tr("§f ユニットの移動", "§f Move unit"), action: "moveunit" });
        buttons.push({ text: tr("§c[Combat] ユニットの攻撃", "§c[Combat] Attack with unit"), action: "attackunit" });

        // 💡 都市に自分のユニットが存在し、移動力が最大値のまま(今ターン未行動)なら占領可能。
        const unit = currentTile.combatUnit;
        const isFullMovement = (unit.movementRemaining ?? unit.movement ?? 0) === (unit.movement ?? 0);
        if (currentTile.city && currentTile.ownerId && currentTile.ownerId !== player.id && isFullMovement) {
            buttons.push({ text: tr(`§6[Capture] 【${currentTile.city.name}】を占領する`, `§6[Capture] Capture [${currentTile.city.name}]`), action: "capturecity" });
        }
        // 💡 同じマスに他国の宗教ユニットがいれば、移動力が最大値のときに排除できる(異教徒の排除)。
        if (currentTile.religiousUnit && currentTile.religiousUnit.ownerId !== player.id && isFullMovement) {
            buttons.push({ text: tr(`§c[Purge] 異教徒(${currentTile.religiousUnit.label ?? "宗教ユニット"})を排除する`, `§c[Purge] Remove heretic (${currentTile.religiousUnit.label ?? "religious unit"})`), action: "purgeheretic" });
        }
        // 💡 今ターンまだ行動していない(移動力が最大値のまま)、HPが減っているユニットは、
        //    行動力を全て消費してその場で休息し、最大HPの30%分回復できる。
        if (isFullMovement && (unit.hp ?? unit.maxHp ?? 100) < (unit.maxHp ?? 100)) {
            buttons.push({ text: tr(`§a[Heal] このユニットを休息させて回復する (最大HPの30%)`, `§a[Heal] Rest this unit to heal (30% of max HP)`), action: "healunit" });
        }
        // 💡 自分の領土にいる未行動のユニットは、ゴールドを払って新しいユニットに変えられる(§23)。
        const upgrade = isFullMovement && currentTile.ownerId === player.id ? getUnitUpgrade(player, unit.id) : null;
        if (upgrade) {
            const resource = STRATEGIC_RESOURCES.find((r) => r.prop === upgrade.def.consumesResource);
            const costText = tr(`ゴールド${upgrade.goldCost}${resource ? `、${resource.label}1` : ""}`, `${upgrade.goldCost} gold${resource ? `, 1 ${resource.label}` : ""}`);
            buttons.push({ text: tr(`§6[Upgrade] ${upgrade.def.label}に更新する (${costText})`, `§6[Upgrade] Upgrade to ${upgrade.def.label} (${costText})`), action: "upgradeunit" });
        }
    }
    if (currentTile?.religiousUnit?.ownerId === player.id) {
        const ownUnit = currentTile.religiousUnit;
        const ownDef = getReligiousUnitDef(ownUnit.id);
        buttons.push({ text: tr("§d[Missionary] 宗教ユニットの移動", "§d[Missionary] Move religious unit"), action: "movereligious" });
        if (ownDef?.canProselytize !== false) {
            buttons.push({ text: tr("§d[Faith] 隣接する都市に布教する", "§d[Faith] Spread religion to an adjacent city"), action: "proselytize" });
        }
        if (ownDef?.canAttack && !ownUnit.hasAttackedThisTurn) {
            buttons.push({ text: tr("§4[Faith][Combat] 敵の宗教ユニットを攻撃する", "§4[Faith][Combat] Attack an enemy religious unit"), action: "attackreligious" });
        }
        // 💡 審問の開始は「布教力が満タン(=一度も布教していない)使徒のみ」行える一度きりの能力。
        if (ownDef?.canStartInquisition && !hasStartedInquisition(player)
            && (ownUnit.evangelismPower ?? 0) >= (ownDef.evangelismPower ?? 0)) {
            buttons.push({ text: tr("§4[Inquisition] 審問を開始する", "§4[Inquisition] Start the Inquisition"), action: "startinquisition" });
        }
        if (ownDef?.canSuppress && (ownUnit.evangelismPower ?? 0) > 0) {
            buttons.push({ text: tr("§4[Inquisition] この都市で弾圧を行う", "§4[Inquisition] Suppress religion in this city"), action: "inquisitorsuppress" });
        }
    }
    if (turn.started) { buttons.push({ text: tr("ターンを終了する", "End turn"), action: "endturn" }); }
    if (isOp && turn.started) buttons.push({ text: tr("§6【管理者】手番を強制スキップ", "§6[Admin] Force-skip the current turn"), action: "forceendturn", group: "op" });
    if (isOp) buttons.push({ text: tr("§c【管理者】ゲームをリセット", "§c[Admin] Reset the game"), action: "endgame", group: "op" });
    if (isOp) buttons.push({ text: tr("§e[Settings] 試合の設定(産出倍率・外交の有無)", "§e[Settings] Match settings (yield multiplier, diplomacy)"), action: "matchsettings", group: "op" });
    if (isOp) buttons.push({ text: tr("§e[Settings] マップ生成の設定(バイオーム・資源)", "§e[Settings] Map generation settings (biomes, resources)"), action: "mapgensettings", group: "op" });
    if (isOp && turn.started) buttons.push({ text: tr("§c[Debug]【デバッグ】指定した国家を即座に勝利させる", "§c[Debug] [Debug] Make selected civs win instantly"), action: "debugvictory", group: "op" });
    if (isOp && currentTile) buttons.push({ text: tr("§c[Debug]【デバッグ】このマスを編集する", "§c[Debug] [Debug] Edit this tile"), action: "debugtile", group: "op" });
    if (isOp && turn.started) buttons.push({ text: tr("§b[Intel]【デバッグ】全国家の情報を閲覧する", "§b[Intel] [Debug] View all civs' info"), action: "debugallcivs", group: "op" });
    if (isOp && turn.started) buttons.push({ text: tr("§6[Debug]【デバッグ】国家の資源・ゴールドを編集する", "§6[Debug] [Debug] Edit a civ's resources/gold"), action: "debugresources", group: "op" });
    if (isOp) buttons.push({ text: tr("§d[Civs] 国家管理(ソロテスト用)", "§d[Civs] Civ management (solo testing)"), action: "civmanage", group: "op" });
    if (isOp && config) buttons.push({ text: tr("§b[Test] マップを見る(チェストUI)", "§b[Test] View the map (chest UI)"), action: "mapview", group: "op" });
    if (isOp && config) buttons.push({ text: tr("§b[Test] マップモニターを見る(勢力図)", "§b[Test] View the map monitor (territory)"), action: "mapmonitor", group: "op" });
    const realPlayer = getRealPlayer(player);
    const menuStyle = getMenuStyle(realPlayer);
    buttons.push({
        text: menuStyle === "chest" ? tr("§b[UI] 通常のメニューに切り替える", "§b[UI] Switch to the normal menu") : tr("§b[UI] チェストUIに切り替える", "§b[UI] Switch to the chest UI"),
        action: "togglemenustyle",
        group: "system",
    });
    // 💡 新しいメニューと元のメニューは、いつでも行き来できる(§18)。
    buttons.push(menuStyle === HOME_MENU_STYLE
        ? { text: tr("§b[UI] 元のメニューに戻す", "§b[UI] Switch back to the old menu"), action: "styleform", group: "system" }
        : { text: tr("§b[UI] 新しいメニューに切り替える", "§b[UI] Switch to the new menu"), action: "stylehome", group: "system" });
    const unitActionUiStyle = getUnitActionUiStyle(realPlayer);
    buttons.push({
        text: unitActionUiStyle === "monitor" ? tr("§b[UI] ユニット操作をリスト選択に切り替える", "§b[UI] Select unit actions from a list") : tr("§b[UI] ユニット操作をモニター選択に切り替える", "§b[UI] Select unit actions on the monitor"),
        action: "toggleunitactionuistyle",
        group: "system",
    });
    // 💡 表示言語の切り替え。今どちらの言語でも読めるよう、ボタン名は両言語を併記する。
    buttons.push({
        text: getPlayerLang(realPlayer) === LANG_EN ? "§b[Language] 言語 / Language: English" : "§b[Language] 言語 / Language: 日本語",
        action: "togglelanguage",
        group: "system",
    });
    buttons.push({ text: tr("閉じる", "Close"), action: "close", group: "system" });

    let selection;
    let homeAction;
    if (menuStyle === HOME_MENU_STYLE) {
        homeAction = await showHomeMenu(player, { body, buttons, tile: currentTile, tx, tz, submenu });
        if (!homeAction) return;
    } else if (menuStyle === "chest") {
        selection = await showMainMenuChest(realPlayer, body, buttons);
    } else {
        const form = new ActionFormData().title(tr("Civ Tactics メニュー", "Civ Tactics Menu")).body(body.join("\n"));
        for (const btn of buttons) form.button(btn.text);
        const response = await form.show(realPlayer);
        selection = response.canceled ? undefined : response.selection;
    }
    if (!homeAction && (selection === undefined || selection < 0 || selection >= buttons.length)) return;
    const selectedAction = homeAction ?? buttons[selection].action;
    // 💡 新しいメニューでは、生産の画面もスクロールのない形で出す。離れた都市のものも選べる(§18)。
    if (homeAction && (homeAction === "production" || homeAction.startsWith(PRODUCE_AT_PREFIX))) {
        const [cityTx, cityTz] = homeAction === "production" ? [tx, tz] : homeAction.slice(PRODUCE_AT_PREFIX.length).split(",").map(Number);
        const atCity = standInAt(player, config, cityTx, cityTz);
        const openPicker = async () => {
            const result = await showProductionPicker(atCity, cityTx, cityTz);
            if (result === "list") await openProductionMenu(atCity, cityTx, cityTz, openPicker);
            // 選び終わったら、残りのやり残しを続けて片付けられるようにメニューへ戻る。
            else if (result) await openMainMenu(player);
        };
        await openPicker();
        return;
    }

    switch (selectedAction) {
        case "stylehome":
        case "styleform":
            setMenuStyle(realPlayer, selectedAction === "stylehome" ? HOME_MENU_STYLE : "form");
            await openMainMenu(player);
            break;
        case "homeback": await openMainMenu(player); break;
        case "victoryrace": if (await openRaceView(player) === "homeback") await openMainMenu(player); break;
        case "cityview": if (await openCityView(player, config, tx, tz) === "homeback") await openMainMenu(player); break;
        case "togglemenustyle":
            setMenuStyle(realPlayer, menuStyle === "chest" ? "form" : "chest");
            await openMainMenu(player);
            break;
        case "togglelanguage":
            setPlayerLang(realPlayer, getPlayerLang(realPlayer) === LANG_EN ? LANG_JA : LANG_EN);
            await openMainMenu(player);
            break;
        case "toggleunitactionuistyle":
            setUnitActionUiStyle(realPlayer, unitActionUiStyle === "monitor" ? "list" : "monitor");
            await openMainMenu(player);
            break;
        case "help": await openHelpMenu(player); break;
        case "start": {
            const result = (await import("./bots.js")).startGameAuto();
            if (!result.ok) sendLocalized(realPlayer, result.message);
            break;
        }
        case "join": sendLocalized(player, joinGame(player).message); break;
        case "joinall": if (isOp) (await import("./commands.js")).cmdJoinAll(player); break;
        case "claim": (await import("./commands.js")).cmdClaim(player); break;
        case "buyrights": (await import("./commands.js")).cmdBuyRights(player); break;
        case "settle": (await import("./commands.js")).cmdSettle(player); break;
        case "chop": (await import("./commands.js")).cmdChop(player); break;
        case "installfacility": await openFacilityInstallMenu(player, tx, tz); break;
        case "startdistrict": await openDistrictStartMenu(player, tx, tz); break;
        case "startdistrictbuilding": await openDistrictBuildingMenu(player, tx, tz); break;
        case "buyreligious": await openBuyReligiousUnitMenu(player, tx, tz); break;
        case "movereligious": await openReligiousUnitMoveMenu(player, tx, tz); break;
        case "proselytize": await openProselytizeMenu(player, tx, tz); break;
        // 💡 研究/社会制度は、前提条件をそのまま盤面に並べたツリー画面(progressTree.js)で開く。
        //    従来のリスト表示(openProgressMenu)はツリー画面の「リスト」ボタンから開ける。
        case "technology": await openProgressTreeMenu(player, "technology"); break;
        case "civic": await openProgressTreeMenu(player, "civic"); break;
        case "diplomacy": await openDiplomacyMenu(player); break;
        case "myunits": await openMyUnitsMenu(player); break;
        case "airunits": await openAirbaseUnitsMenu(player); break;
        case "religion": await openReligionMenu(player); break;
        case "moveunit":
            if (currentTile?.combatUnit?.ownerId === player.id) await openCombatUnitMoveMenu(player, tx, tz);
            break;
        case "attackunit":
            if (currentTile?.combatUnit?.ownerId === player.id) await openCombatUnitAttackMenu(player, tx, tz);
            break;
        case "capturecity":
            if (currentTile?.combatUnit?.ownerId === player.id) (await import("./commands.js")).cmdCaptureCity(player, tx, tz);
            break;
        case "purgeheretic":
            if (currentTile?.combatUnit?.ownerId === player.id) (await import("./commands.js")).cmdPurgeHeretic(player, tx, tz);
            break;
        case "attackreligious":
            if (currentTile?.religiousUnit?.ownerId === player.id) await openReligiousUnitAttackMenu(player, tx, tz);
            break;
        case "startinquisition":
            if (currentTile?.religiousUnit?.ownerId === player.id) (await import("./commands.js")).cmdStartInquisition(player, tx, tz);
            break;
        case "inquisitorsuppress":
            if (currentTile?.religiousUnit?.ownerId === player.id) (await import("./commands.js")).cmdInquisitorSuppress(player, tx, tz);
            break;
        case "healunit":
            if (currentTile?.combatUnit?.ownerId === player.id) (await import("./commands.js")).cmdHealCombatUnit(player, tx, tz);
            break;
        case "upgradeunit":
            if (currentTile?.combatUnit?.ownerId === player.id) (await import("./commands.js")).cmdUpgradeCombatUnit(player, tx, tz);
            break;
        case "citychargedattack":
            if (currentTile?.city && currentTile.ownerId === player.id) await openCityRangedAttackMenu(player, tx, tz);
            break;
        case "repairwall":
            if (currentTile?.city && currentTile.ownerId === player.id) (await import("./commands.js")).cmdRepairWall(player, tx, tz);
            break;

        // 💡 新機能: 生産メニュー(ユニット/建造物)を開く
        case "production":
            if (!currentTile || !currentTile.city) break;
            await openProductionMenu(player, tx, tz);
            break;

        // 💡 新機能: ミサイル発射(座標入力フォーム)を開く
        case "launchmissile":
            if (!currentTile || !currentTile.city) break;
            await openMissileLaunchMenu(player, tx, tz);
            break;

        case "rushbuy": (await import("./commands.js")).cmdRushBuyProduction(player); break;

        case "greatperson":
            await openGreatPersonMenu(player);
            break;

        
        // 💡 新機能: 名前変更アクションの処理（ModalFormをポップアップさせてコマンドへ送る）
        case "renamecity":
            if (!currentTile || !currentTile.city) break;
            const renameForm = new ModalFormData()
                .title(tr("都市名の変更", "Rename City"))
                .textField(tr("都市の名前", "City name"), tr("名前を入力", "Enter a name"), { defaultValue: "" })

            const renameRes = await renameForm.show(getRealPlayer(player));
            if (renameRes.canceled) { await openMainMenu(player, "homesettings"); break; }

            const newName = renameRes.formValues[0];
            if (newName && newName.trim() !== "") {
                (await import("./commands.js")).cmdRenameCity(player, tx, tz, newName.trim());
            }
            break;

        case "endturn": {
            if (!isPlayersTurn(player)) { sendLocalized(player, tr("§c手番ではありません。", "§cIt's not your turn.")); break; }
            const result = (await import("./bots.js")).endTurnAuto(player);
            if (!result.ok) sendLocalized(player, result.message);
            break;
        }
        // 💡 ゲームリセットは勝利メッセージ同様、行動ログの表示設定(logsEnabled)に関わらず
        //    常に表示する(broadcast()を使わずworld.sendMessage()を直接呼ぶ)。
        case "endgame": if (isOp) broadcastLocalized(endGame(getRealPlayer(player).name).message); break;
        case "forceendturn": if (isOp) { const r = (await import("./bots.js")).forceEndTurnAuto(); if (!r.ok) sendLocalized(player, r.message); } break;
        case "debugvictory": if (isOp) await openDebugVictoryMenu(getRealPlayer(player)); break;
        case "debugtile": if (isOp && currentTile) await openDebugTileMenu(getRealPlayer(player), tx, tz); break;
        case "debugallcivs": if (isOp) await openDebugAllCivsMenu(getRealPlayer(player)); break;
        case "debugresources": if (isOp) await openDebugResourceCivMenu(getRealPlayer(player)); break;
        case "matchsettings": if (isOp) await openMatchSettingsMenu(getRealPlayer(player)); break;
        case "mapgensettings": if (isOp) await openMapGenSettingsMenu(getRealPlayer(player)); break;
        case "civmanage": if (isOp) await openCivManagementMenu(getRealPlayer(player)); break;
        case "mapview": if (isOp) await openMapViewMenu(getRealPlayer(player)); break;
        case "mapmonitor": if (isOp) if (await openMapMonitorMenu(getRealPlayer(player)) === "back") await openAdminMenu(getRealPlayer(player)); break;
        default: break;
    }
}

/**
 * ゲーム内メニューから読める簡単なルール説明。README.md の要約(全項目ではなく、
 * 初めて触る人がまず知りたい要点のみ)。新しいシステムを追加した場合、ここも
 * 必要に応じて更新することが望ましい(ただし完全な同期は必須ではない、あくまで簡易説明)。
 */
const HELP_TOPICS = [
    {
        title: tr("基本の流れ", "Basic Flow"),
        body: [
            tr("・ゲームは参加者が順番に手番を行うターン制です。", "- The game is turn-based: participants take turns in order."),
            tr("・自分の手番中に、領有・都市建設・生産・研究・戦闘・外交などの行動を行えます。", "- During your turn you can claim land, found cities, produce, research, fight, do diplomacy, and more."),
            tr("・最初は「最初の都市(首都)を建てる」ボタンで首都を建設してください。", "- First, found your capital with the \"Found your first city (capital)\" button."),
            tr("・自分の都市/領地に隣接する未所有マスは「領有」できます(コスト: 最寄り都市の人口-1)。", "- You can \"claim\" unowned tiles next to your cities/territory (cost: nearest city's population -1)."),
            tr("・新しい都市を建てるには「開拓権」が必要です(首都の人口を消費して取得できます)。", "- Founding new cities requires a \"settling right\" (acquired by spending capital population)."),
            tr(`・都市は、どの都市からも${MIN_CITY_SPACING}マス以上離れた場所にしか建てられません。`, `- Cities must be at least ${MIN_CITY_SPACING} tiles away from every other city.`),
            tr("・行動が終わったら「ターンを終了する」ボタンを押して次の国家に手番を渡してください。", "- When you're done, press \"End turn\" to pass the turn to the next civ."),
        ],
    },
    {
        title: tr("生産と経済", "Production and Economy"),
        body: [
            tr("・都市は労働者・戦士・弓兵などのユニットや、穀物庫・交易所などの建造物を1つずつ生産できます。", "- Cities produce one item at a time: units like Workers, Warriors, and Archers, or buildings like Granaries and Trading Posts."),
            tr("・人口の多い都市ほど、食料・生産力などの産出量が増えます。", "- Cities with more population yield more food, production, and so on."),
            tr("・食料が不足すると飢餓が進み、3ターン連続で不足が続くと人口が1減ります。", "- Food shortages cause starvation; after 3 consecutive turns of shortage, population drops by 1."),
            tr("・食料が十分に貯まると、一定量ごとに人口が1増えます(住宅上限まで)。", "- When enough food is stored, population grows by 1 at each threshold (up to the housing limit)."),
            tr("・住宅上限は、穀物庫・水道橋・下水道と、森の伐採で増やせます。水道橋は、川・池・湖が隣にない都市ほどよく効きます。", "- Raise the housing limit with a Granary, Aqueduct, Sewer, or by chopping forests. The Aqueduct helps more in cities with no river, pond, or lake next to them."),
            tr("・「施設」はマスを消費して即座に設置できる建造物、「区域」は別のマスを使って複数ターンかけて建てる大型施設です。", "- \"Facilities\" are built instantly on a tile; \"districts\" are large structures built over several turns on a separate tile."),
            tr("・何も作っていない都市は、生産力の25%が毎ターンゴールドになります。キャンパスか聖地のある都市では、生産メニューで、代わりに科学力か信仰力(どちらも15%)に変えられます。", "- Cities that are not building anything turn 25% of their production into gold each turn. In a city with a Campus or Sacred Site, you can switch this to science or faith (15% each) in the production menu."),
            tr("・施設の産出は、人口が働いているマスの分だけ入ります。人口を増やすほど、多くの施設が役に立ちます。", "- Facilities only produce on tiles worked by your population. More population means more working facilities."),
        ],
    },
    {
        title: tr("戦闘", "Combat"),
        body: [
            tr("・ユニットの攻撃や都市の占領は、相手に「宣戦布告」して戦争状態にしてからでないと行えません。", "- You can only attack units or capture cities after declaring war on that civ."),
            tr("・「関係なし」の相手が所有するマスには、ユニットが進入すらできません。", "- Units cannot even enter tiles owned by a civ you have no relationship with."),
            tr("・複数のユニットで敵ユニットを取り囲んでから攻撃すると、包囲ボーナスで有利にダメージを与えられます。", "- Surrounding an enemy unit with several units before attacking gives a flanking bonus to your damage."),
            tr("・自分の領土にいる、まだ行動していないユニットは、ゴールドを払って新しいユニットに更新できます。HPは引き継ぎ、そのターンは動けません。", "- Units in your own territory that haven't acted this turn can be upgraded to a newer unit for gold. They keep their HP and cannot act that turn."),
            tr("・今ターンまだ行動していないユニットは、その場で休息してHPを回復できます。", "- Units that haven't acted this turn can rest in place to recover HP."),
            tr("・戦争は外交メニューから講和を提案し、相手が承認すると終わります(試合の設定で無効化されていない場合)。講和してから10ターンは、同じ相手に宣戦布告できません。", "- Wars end when you propose peace from the diplomacy menu and the other side accepts (unless disabled in the match settings). After making peace, neither side can declare war on the other for 10 turns."),
        ],
    },
    {
        title: tr("航空戦", "Air Combat"),
        body: [
            tr("・航空ユニット(支援偵察機・支援防御機・戦闘機・戦略爆撃機)は陸海軍と違ってマス上を移動せず、都市の航空基地に配置され、そこから直接出撃・帰投します。", "- Air units (Recon Plane, Air Defense Plane, Fighter, Strategic Bomber) don't move across tiles like land/naval units; they are stationed at a city's airbase and sortie/return from there."),
            tr("・都心には常に1枠。飛行場(区域専用建造物)で+8枠、滑走路(施設)で+3枠が追加されます。", "- Every city center has 1 slot. An Airfield (district building) adds 8 slots and an Airstrip (facility) adds 3."),
            tr("・メインメニューの「航空部隊一覧」から、出撃(攻撃)・略奪(戦略爆撃機のみ)・哨戒の切り替え・別の航空基地への移設ができます。", "- From \"Air units\" in the main menu you can sortie (attack), pillage (Strategic Bombers only), toggle patrol, and rebase to another airbase."),
            tr("・戦闘機・支援防御機は哨戒状態にすると、拠点の周囲1マス以内への敵の空爆を迎撃できます(1ターン1回まで)。対空砲による確実な迎撃とは異なり、撃墜できなければ空爆は実行されます。", "- Patrolling Fighters and Air Defense Planes can intercept enemy airstrikes within 1 tile of their base (once per turn). Unlike the guaranteed interception of an Anti-Air Gun, the airstrike still happens if the attacker isn't shot down."),
            tr("・戦略爆撃機は哨戒できない代わりに、敵国の施設・完成済み区域の建造物を略奪できます(HPが最大値の50%以上必要。戦利品は得られません)。", "- Strategic Bombers cannot patrol, but can pillage enemy facilities and completed district buildings (requires 50%+ of max HP; no loot is gained)."),
            tr("・今ターン行動しなかった航空ユニットは、ターン終了時にHPが回復します(飛行場があると回復量が最大になります)。", "- Air units that didn't act this turn recover HP at end of turn (an Airfield maximizes the recovery)."),
        ],
    },
    {
        title: tr("外交", "Diplomacy"),
        body: [
            tr("・国家同士の関係は「関係なし」「不可侵条約」「同盟」「戦争」の4種類です。", "- Relations between civs are one of four: \"No relationship\", \"Non-Aggression Pact\", \"Alliance\", and \"War\"."),
            tr("・不可侵条約・同盟は、外交メニューから提案し、相手が承認すると成立します(それぞれ専用の社会制度が必要)。", "- Pacts and alliances are proposed from the diplomacy menu and take effect when the other side accepts (each requires its own civic)."),
            tr("・同盟できる相手の数には上限があります(参加国が5つまでなら1国、6〜7なら2国)。脱落した国は数えません。", "- The number of alliances is limited (1 with up to 5 participants, 2 with 6-7). Eliminated civs don't count."),
            tr("・宣戦布告は相手の承諾なしに、選んだ瞬間に一方的に成立します。", "- A declaration of war takes effect unilaterally the moment you choose it, without the other side's consent."),
            tr("・不可侵条約・同盟を結んでいる相手には攻撃できません。", "- You cannot attack civs you have a pact or alliance with."),
        ],
    },
    {
        title: tr("勝利条件", "Victory Conditions"),
        body: [
            tr("・都市を持つ国家が1つだけになれば、その国家の勝利です。", "- When only one civ with cities remains, that civ wins."),
            tr("・ロケット工学と航空力学を取り、1つの都市で人工衛星、月面着陸、火星移住船を順に作って打ち上げ、6ターン守り切ると科学勝利です。", "- Research Rocketry and Flight, build the Satellite, Moon Landing, and Mars Colony Ship in one city, then hold it for 6 turns after launch to win a Science victory."),
            tr("・宇宙計画を進めている都市が占領されると、その国の計画はすべて消えます。", "- If the city running a space program is captured, the whole program is lost."),
            tr("・生存している全ての国家が同じ宗教を信仰していれば、その宗教を創始した国家の勝利になります。", "- If all surviving civs follow the same religion, the civ that founded it wins."),
            tr("・宗教による勝利は、条件を満たしてから10ターン保つ必要があり、50ターン目より前には成立しません。", "- Religious victory requires holding the condition for 10 turns, and cannot happen before turn 50."),
            tr("・参加人数が4人以上のとき、生存者全員が互いに同盟していれば、その同盟グループ全体の勝利になります。", "- With 4 or more participants, if all survivors are allied with each other, that whole alliance wins."),
            tr("・ターン数の上限(試合の設定で変更可能)が終わると、得点が一番高い国の勝利です。得点 = 都市の数x5 + 人口の合計x2 + 取得した技術と社会制度の数x3。", "- When the turn limit (set in the match settings) is reached, the civ with the highest score wins. Score = cities x5 + total population x2 + acquired technologies and civics x3."),
            tr("・飢餓で人口が0になった都市は消滅します。", "- Cities whose population starves to 0 disappear."),
            tr("・ミサイルが当たった都市は、都心のHPが150減り、防壁の耐久が0に、人口が半分になります。奪うには陸軍が必要です。", "- A city hit by a missile loses 150 city center HP, all wall durability and half its population. You still need land units to capture it."),
        ],
    },
];

/** 宇宙計画(§8)の進み具合の1行。宇宙基地でなければ空文字。 */
function formatSpaceProgramText(city) {
    const stage = getSpaceStage(city), left = getSpaceTurnsLeft(city);
    if (left !== null) return tr(`§b  - [Space] 火星移住船の到着まで あと${left}ターン`, `§b  - [Space] Mars Colony Ship arrives in ${left} turn(s)`);
    return stage > 0 ? tr(`§b  - [Space] 宇宙計画: ${stage}/3`, `§b  - [Space] Space program: ${stage}/3`) : "";
}

/** ルール説明メニュー(項目一覧)。 */
async function openHelpMenu(player) {
    const realPlayer = getRealPlayer(player);
    const body = [
        tr("§7Civ Tactics の簡単なルール説明です。気になる項目を選んでください。", "§7A quick guide to the rules of Civ Tactics. Choose a topic."),
        tr("§7チャットで /civ:help と入力すると、コマンド一覧も確認できます。", "§7Type /civ:help in chat to see the command list too."),
    ];
    const buttons = HELP_TOPICS.map((topic, i) => ({ text: `§b${topic.title}`, action: i }));
    buttons.push({ text: tr("戻る", "Back"), action: null });

    const form = new ActionFormData().title(tr("[Help] ルール説明", "[Help] Rules")).body(body.join("\n"));
    for (const btn of buttons) form.button(btn.text);
    const result = await form.show(realPlayer);
    if (result.canceled || result.selection === undefined) return;
    const action = buttons[result.selection]?.action;

    if (typeof action === "number") await openHelpTopicMenu(player, action);
    else await openMainMenu(player, "homesettings");
}

/** ルール説明メニュー(個別項目の詳細)。「戻る」で項目一覧へ戻る。 */
async function openHelpTopicMenu(player, topicIndex) {
    const realPlayer = getRealPlayer(player);
    const topic = HELP_TOPICS[topicIndex];
    if (!topic) { await openHelpMenu(player); return; }

    const form = new ActionFormData().title(`[Help] ${topic.title}`).body(topic.body.join("\n"));
    form.button(tr("戻る", "Back"));
    await form.show(realPlayer);
    await openHelpMenu(player);
}

/**
 * OP専用: 試合全体に関わるルール設定を変更する。ゲームリセットを跨いでも保持される
 * (state.js の getMatchSettings/setMatchSettings、resetAllでは消去されない)ため、
 * 繰り返しテストプレイする際に毎回設定し直す必要が無い。
 * - 産出の倍率: turns.js の getCityCurrentYields が集計する全産出量に掛ける倍率。
 * - 不可侵条約・同盟の有無: 無効にすると、新規の提案送信・承認ができなくなる
 *   (diplomacy.js の sendRequest/acceptRequest がここを見て拒否する。既に成立している
 *   関係はそのまま残る)。
 * - 講和の有無: 無効にすると、一度始まった戦争(war)を終了できなくなる(diplomacy.js の
 *   sendRequest/acceptRequestがtype:"peace"に対してここを見て拒否する。不可侵条約・同盟の
 *   解消(breakRelation)はこの設定の影響を受けない)。無効にすると、Bot側の劣勢時の
 *   自動講和提案(bots.js)も行われない。
 * - Botの手番間隔: 全員Botの対戦で、Botの手番から次のBotの手番へ移るまでの間隔(tick)。
 *   bots.js の advanceUntilHuman がここを見て system.runTimeout の遅延に使う。
 * - ターン数の上限: このターン数が終わると得点で勝者が決まる(0は上限なし。turns.js の
 *   checkTimeLimit、§16)。
 * - 行動ログの表示: 無効にすると、領有・生産・戦闘・外交などの行動ログ(world.sendMessage
 *   による全員への通知)が一切表示されなくなる(state.js の broadcast() がここを見て
 *   world.sendMessage() の呼び出し自体を省略する)。同じ設定で、領有・都市建設・伐採・
 *   ミサイル発射に伴う title/playsound(commands.js の broadcastEffect())も無効化される
 *   ため、OP自身やスペクテイターが操作した場合の画面演出・効果音も含めて誰にも見えなく/
 *   聞こえなくできる(Botの行動自体はもともとこれらの演出を出さない)。**勝利メッセージ
 *   (ソロ/科学/宗教/同盟勝利、時間切れ、デバッグ即時勝利)、宇宙計画のお知らせ、および「ゲームがリセットされました」
 *   メッセージ(実行者名入り)はこの設定に関わらず常に表示される**
 *   (broadcast()を使わずworld.sendMessage()を直接呼んでいるため)。全員Botの対戦を
 *   放置観戦・高速進行させたいときに、チャット欄・画面演出が埋め尽くされるのを防ぐための設定。
 */
// 💡 slider(label, minimumValue, maximumValue, sliderOptions?) 自体の呼び出し方は正しかったが、
//    minimumValue/valueStepに小数(0.5)を渡すと、環境によって触った瞬間に0扱いになる不具合が
//    確認された。そのため産出倍率のスライダーは整数(1〜10, 1刻み)で動かし、実際の倍率
//    (x0.5〜x5, 0.5刻み)には YIELD_MULTIPLIER_STEP を掛けて変換する
//    (スライダーの表示は「1〜10段階」になる)。Botの手番間隔はもともと整数(tick)なので
//    この変換は不要で、そのままスライダーの値を使う。
const YIELD_MULTIPLIER_STEP = 0.5;
const YIELD_SLIDER_MAX_STEPS = 10; // x0.5 * 10 = x5 が上限
const BOT_TURN_DELAY_TICKS_MIN = 1;
const BOT_TURN_DELAY_TICKS_MAX = 100; // 100tick = 5秒
const TURN_LIMIT_STEP = 10;
const TURN_LIMIT_MAX = 300;

async function openMatchSettingsMenu(realPlayer) {
    const settings = getMatchSettings();
    const defaultSliderValue = Math.round(settings.yieldMultiplier / YIELD_MULTIPLIER_STEP);
    const defaultBotDelay = Math.min(BOT_TURN_DELAY_TICKS_MAX, Math.max(BOT_TURN_DELAY_TICKS_MIN, settings.botTurnDelayTicks));
    const form = new ModalFormData()
        .title(tr("[Settings] 試合の設定", "[Settings] Match Settings"))
        .slider(
            tr(`産出の倍率(1段階=x${YIELD_MULTIPLIER_STEP}。食料・生産力・信仰力・鉄などの全産出量に掛ける倍率)`, `Yield multiplier (1 step = x${YIELD_MULTIPLIER_STEP}. Applied to all yields such as food, production, faith, iron)`),
            1,
            YIELD_SLIDER_MAX_STEPS,
            { valueStep: 1, defaultValue: Math.min(YIELD_SLIDER_MAX_STEPS, Math.max(1, defaultSliderValue)) },
        )
        .toggle(tr("不可侵条約・同盟を有効にする", "Enable non-aggression pacts and alliances"), { defaultValue: settings.diplomacyEnabled })
        .toggle(tr("講和(戦争状態の解消)を有効にする", "Enable peace (ending wars)"), { defaultValue: settings.peaceEnabled })
        .slider(
            tr("Botの手番間隔(tick。20tick=1秒。全員Botの対戦を見やすくする速度調整)", "Bot turn delay (ticks. 20 ticks = 1 second. Adjusts speed for watching all-Bot matches)"),
            BOT_TURN_DELAY_TICKS_MIN,
            BOT_TURN_DELAY_TICKS_MAX,
            { valueStep: 1, defaultValue: defaultBotDelay },
        )
        .toggle(tr("行動ログを表示する(領有・生産・戦闘・外交などの通知。勝利/リセットは常に表示)", "Show action logs (claims, production, combat, diplomacy, etc. Victory/reset are always shown)"), { defaultValue: settings.logsEnabled });

    form.slider(
        tr("ターン数の上限(0は上限なし。終わると得点で勝者が決まる。参加国が1つだけの試合では使わない)\n§e※試合中に今のターンより小さくすると、次の手番で試合が終わります", "Turn limit (0 = no limit. The winner is decided by score when it ends. Not used with only one civ)\n§e* Setting it below the current turn ends the match on the next turn"),
        0,
        TURN_LIMIT_MAX,
        { valueStep: TURN_LIMIT_STEP, defaultValue: Math.min(TURN_LIMIT_MAX, Math.max(0, Math.round(settings.turnLimit / TURN_LIMIT_STEP) * TURN_LIMIT_STEP)) },
    );

    const res = await form.show(realPlayer);
    if (res.canceled) { await openAdminMenu(realPlayer); return; }

    const [sliderValue, diplomacyEnabled, peaceEnabled, botTurnDelayTicks, logsEnabled, turnLimit] = res.formValues;
    const yieldMultiplier = sliderValue * YIELD_MULTIPLIER_STEP;
    setMatchSettings({ yieldMultiplier, diplomacyEnabled, peaceEnabled, botTurnDelayTicks, logsEnabled, turnLimit });
    sendLocalized(realPlayer, tr(`§a試合の設定を更新しました。 §7(産出の倍率: x${yieldMultiplier} / 不可侵条約・同盟: ${diplomacyEnabled ? "有効" : "無効"} / 講和: ${peaceEnabled ? "有効" : "無効"} / Bot手番間隔: ${botTurnDelayTicks}tick / 行動ログ: ${logsEnabled ? "表示" : "非表示"} / ターン数の上限: ${turnLimit || "なし"})`, `§aMatch settings updated. §7(Yield multiplier: x${yieldMultiplier} / Pacts & alliances: ${diplomacyEnabled ? "On" : "Off"} / Peace: ${peaceEnabled ? "On" : "Off"} / Bot turn delay: ${botTurnDelayTicks} ticks / Action logs: ${logsEnabled ? "Shown" : "Hidden"} / Turn limit: ${turnLimit || "None"})`));
    await openAdminMenu(realPlayer);
}

// 💡 マップ生成の設定メニューに表示するバイオームの並び順(陸地系→水域系)。
//    river/sea は mapGen.js の専用アルゴリズムで配置されるため、ここでの重みは
//    「既定密度に対する倍率」として扱われる。pond/lake/mountainRangeはriver/mountainから
//    自動的に派生する地形のため個別設定項目には含めない。
const MAP_GEN_BIOME_ORDER = ["grassland", "forest", "rainforest", "desert", "cold", "mountain", "river", "sea"];
const MAP_GEN_WEIGHT_MAX = 50;

/**
 * OP専用: マップ生成の設定メニューの入口。「編集する」「初期値に戻す」を選ぶハブ画面
 * (ModalFormDataにはボタンを置けないため、編集本体は別画面 openMapGenSettingsEditMenu に分ける)。
 */
async function openMapGenSettingsMenu(realPlayer) {
    const form = new ActionFormData()
        .title(tr("[Settings] マップ生成の設定", "[Settings] Map Generation Settings"))
        .body(tr("§7各バイオームの生成有無・生成しやすさ(重み)、資源の出現率を設定します。\n§7設定してもマップは自動で再生成されません。反映するには改めて /civ:generate を実行してください。", "§7Set whether each biome is generated, how likely it is (weight), and the resource spawn rate.\n§7The map is not regenerated automatically. Run /civ:generate again to apply."));
    form.button(tr("§a設定を編集する", "§aEdit settings"));
    form.button(tr("§c初期値に戻す", "§cReset to defaults"));
    form.button(tr("戻る", "Back"));

    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined || res.selection === 2) { await openAdminMenu(realPlayer); return; }

    if (res.selection === 0) { await openMapGenSettingsEditMenu(realPlayer); return; }

    // res.selection === 1: 初期値に戻す(確認ダイアログを挟む)。
    new MessageFormData()
        .title(tr("確認: マップ生成の設定を初期値に戻す", "Confirm: Reset map generation settings"))
        .body(tr("本当にマップ生成の設定(各バイオームの生成有無・重み、資源の出現率)を初期値に戻しますか？\nこの操作は即座に反映されます。", "Really reset the map generation settings (biome generation and weights, resource spawn rate) to defaults?\nThis takes effect immediately."))
        .button1(tr("キャンセル", "Cancel"))
        .button2(tr("初期値に戻す", "Reset to defaults"))
        .show(realPlayer)
        .then(async (confirmRes) => {
            if (confirmRes.selection === 1) {
                resetMapGenSettings();
                sendLocalized(realPlayer, tr("§aマップ生成の設定を初期値に戻しました。", "§aMap generation settings reset to defaults."));
            }
            await openMapGenSettingsMenu(realPlayer);
        });
}

/**
 * OP専用: マップ生成(/civ:generate)で使う各バイオームの生成有無・生成しやすさ(重み)、
 * および資源の出現率を設定する。試合の設定と同様、ゲームリセット/マップの再生成を跨いでも
 * 保持される(state.js の getMapGenSettings/setMapGenSettings)。設定してもマップは
 * 自動で再生成されないため、反映させるには改めて /civ:generate を実行する必要がある。
 */
async function openMapGenSettingsEditMenu(realPlayer) {
    const settings = getMapGenSettings();
    const form = new ModalFormData().title(tr("[Settings] マップ生成の設定", "[Settings] Map Generation Settings"));
    for (const id of MAP_GEN_BIOME_ORDER) {
        const label = TERRAIN_TYPES[id]?.label ?? id;
        const biome = settings.biomes[id] ?? { enabled: true, weight: TERRAIN_TYPES[id]?.weight ?? 10 };
        form.toggle(tr(`${label}を生成する`, `Generate ${label}`), { defaultValue: biome.enabled });
        form.slider(
            tr(`${label}の生成しやすさ(重みが大きいほど出現しやすい)`, `${label} likelihood (higher weight = more common)`),
            0, MAP_GEN_WEIGHT_MAX,
            { valueStep: 1, defaultValue: Math.max(0, Math.min(MAP_GEN_WEIGHT_MAX, biome.weight)) },
        );
    }
    form.slider(
        tr("資源の出現率(%。各マスに戦略・高級・ボーナス資源のいずれかが生成される確率)", "Resource spawn rate (%. Chance that each tile gets a strategic, luxury, or bonus resource)"),
        0, 100,
        { valueStep: 5, defaultValue: Math.max(0, Math.min(100, settings.resourceChance)) },
    );

    const res = await form.show(realPlayer);
    if (res.canceled) { await openMapGenSettingsMenu(realPlayer); return; }

    const values = res.formValues;
    const biomesPartial = {};
    const summaryParts = [];
    for (let i = 0; i < MAP_GEN_BIOME_ORDER.length; i++) {
        const id = MAP_GEN_BIOME_ORDER[i];
        const enabled = values[i * 2];
        const weight = values[i * 2 + 1];
        biomesPartial[id] = { enabled, weight };
        summaryParts.push(tr(`${TERRAIN_TYPES[id]?.label ?? id}: ${enabled ? `有効(重み${weight})` : "無効"}`, `${TERRAIN_TYPES[id]?.label ?? id}: ${enabled ? `On (weight ${weight})` : "Off"}`));
    }
    const resourceChance = values[MAP_GEN_BIOME_ORDER.length * 2];
    setMapGenSettings({ biomes: biomesPartial, resourceChance });
    sendLocalized(realPlayer, tr(`§aマップ生成の設定を更新しました。次回の /civ:generate から反映されます。 §7(${summaryParts.join(" / ")} / 資源出現率: ${resourceChance}%)`, `§aMap generation settings updated. They apply from the next /civ:generate. §7(${summaryParts.join(" / ")} / Resource rate: ${resourceChance}%)`));
    await openMapGenSettingsMenu(realPlayer);
}

/**
 * OP専用: ソロでもテストプレイできるよう、自分で操作できる国家(テスト国家)を追加したり、
 * 操作中の国家を切り替えたりするメニュー。常に「実プレイヤー」を受け取り、実プレイヤー本人の
 * 権限で国家一覧を操作する(操作中の国家に関係なく、常に自分自身の所有物として扱う)。
 */
async function openCivManagementMenu(realPlayer) {
    const civs = getControllableCivs(realPlayer);
    const activeId = getActiveCivId(realPlayer);

    const body = [
        tr("§7ソロでもテストプレイできるよう、自分で操作できる国家を追加・切替できます。", "§7Add and switch between civs you control, so you can test-play solo."),
        tr("§7テスト国家として行動したいマスには、実際に歩いて移動してから操作してください。", "§7To act as a test civ on a tile, actually walk to that tile before acting."),
    ];
    const buttons = civs.map(c => ({
        text: tr(`${c.id === activeId ? "§a> " : "§f"}${c.name}${c.isBot ? " §7(Bot)" : c.isVirtual ? " §7(テスト国家)" : " §7(あなた自身)"}`, `${c.id === activeId ? "§a> " : "§f"}${c.name}${c.isBot ? " §7(Bot)" : c.isVirtual ? " §7(test civ)" : " §7(you)"}`),
        action: { type: "switch", civId: c.id },
    }));
    buttons.push({ text: tr("§b[Add] テスト国家を追加する", "§b[Add] Add a test civ"), action: { type: "add" } });
    buttons.push({ text: tr("§b[Add] Botを追加する(自動でゲームに参加)", "§b[Add] Add a Bot (joins the game automatically)"), action: { type: "addbot" } });
    if (civs.some(c => c.isVirtual)) {
        buttons.push({ text: tr("§c[Remove] 国家を削除する", "§c[Remove] Remove civs"), action: { type: "remove" } });
    }
    buttons.push({ text: tr("戻る", "Back"), action: { type: "back" } });

    const form = new ActionFormData().title(tr("[Civs] 国家管理(ソロテスト用)", "[Civs] Civ Management (solo testing)")).body(body.join("\n"));
    for (const button of buttons) form.button(button.text);
    const result = await form.show(realPlayer);
    if (result.canceled || result.selection === undefined) return;
    const action = buttons[result.selection]?.action;
    if (!action || action.type === "back") {
        await openAdminMenu(realPlayer);
        return;
    }

    if (action.type === "switch") {
        const switchResult = setActiveCivId(realPlayer, action.civId);
        if (!switchResult.ok) { sendLocalized(realPlayer, switchResult.message); await openCivManagementMenu(realPlayer); return; }
        const civ = civs.find(c => c.id === action.civId);
        sendLocalized(realPlayer, tr(`§a操作中の国家を【${civ?.name}】に切り替えました。`, `§aNow controlling [${civ?.name}].`));
        await openMainMenu(getActingPlayer(realPlayer));
        return;
    }

    if (action.type === "add") {
        const turn = getTurnState();
        if (turn.started) {
            sendLocalized(realPlayer, tr("§cゲーム開始後は国家を追加できません。次のゲームリセット後に追加してください。", "§cCivs cannot be added after the game has started. Add them after the next game reset."));
            await openCivManagementMenu(realPlayer);
            return;
        }

        const nameForm = new ModalFormData().title(tr("テスト国家を追加", "Add Test Civ")).textField(tr("国家名", "Civ name"), tr("例: テスト国家2", "e.g. Test Civ 2"));
        const nameResult = await nameForm.show(realPlayer);
        if (nameResult.canceled) { await openCivManagementMenu(realPlayer); return; }

        const civ = addVirtualCiv(realPlayer, nameResult.formValues?.[0]);
        sendLocalized(realPlayer, tr(`§aテスト国家【${civ.name}】を追加しました。§e/civ:join§aで参加させてください。`, `§aAdded test civ [${civ.name}]. Have it join with §e/civ:join§a.`));
        await openCivManagementMenu(realPlayer);
        return;
    }

    if (action.type === "addbot") {
        const turn = getTurnState();
        if (turn.started) {
            sendLocalized(realPlayer, tr("§cゲーム開始後はBotを追加できません。次のゲームリセット後に追加してください。", "§cBots cannot be added after the game has started. Add them after the next game reset."));
            await openCivManagementMenu(realPlayer);
            return;
        }

        const nameForm = new ModalFormData().title(tr("Botを追加", "Add Bot")).textField(tr("Bot名", "Bot name"), tr("例: Bot1", "e.g. Bot1"));
        const nameResult = await nameForm.show(realPlayer);
        if (nameResult.canceled) { await openCivManagementMenu(realPlayer); return; }

        const result = (await import("./bots.js")).addBot(realPlayer, nameResult.formValues?.[0]);
        sendLocalized(realPlayer, result.message);
        await openCivManagementMenu(realPlayer);
        return;
    }

    if (action.type === "remove") {
        await openCivRemoveMenu(realPlayer);
    }
}

/**
 * OP専用: 自分が追加したテスト国家/Botを削除する。トグルで複数選んで一括削除できる
 * (「全て選択」相当は全トグルをONにすればよい)。ゲーム開始後は削除できない
 * (所有マス・都市などゲーム内状態に取り残しが発生するのを防ぐため、追加時と同じ制約)。
 * 削除前に確認ダイアログを挟む(取り消せない操作のため)。
 */
async function openCivRemoveMenu(realPlayer) {
    const removable = getControllableCivs(realPlayer).filter(c => c.isVirtual);
    if (removable.length === 0) {
        sendLocalized(realPlayer, tr("§c削除できる国家がありません。", "§cThere are no civs that can be removed."));
        await openCivManagementMenu(realPlayer);
        return;
    }

    const form = new ModalFormData().title(tr("[Civs] 国家を削除(複数選択可)", "[Civs] Remove Civs (multiple choice)"));
    for (const c of removable) {
        form.toggle(tr(`${c.name}${c.isBot ? " §7(Bot)" : " §7(テスト国家)"}`, `${c.name}${c.isBot ? " §7(Bot)" : " §7(test civ)"}`), { defaultValue: false });
    }

    const result = await form.show(realPlayer);
    if (result.canceled) { await openCivManagementMenu(realPlayer); return; }

    const targets = removable.filter((_, i) => result.formValues[i] === true);
    if (targets.length === 0) {
        sendLocalized(realPlayer, tr("§c削除する国家が選択されていません。", "§cNo civs selected for removal."));
        await openCivManagementMenu(realPlayer);
        return;
    }

    const turn = getTurnState();
    if (turn.started) {
        sendLocalized(realPlayer, tr("§cゲーム開始後は国家を削除できません。次のゲームリセット後に削除してください。", "§cCivs cannot be removed after the game has started. Remove them after the next game reset."));
        await openCivManagementMenu(realPlayer);
        return;
    }

    new MessageFormData()
        .title(tr("確認: 国家の削除", "Confirm: Remove Civs"))
        .body(tr(`本当に次の${targets.length}件を削除しますか？\n${targets.map(t => `・${t.name}`).join("\n")}\nこの操作は取り消せません。`, `Really remove the following ${targets.length}?\n${targets.map(t => `- ${t.name}`).join("\n")}\nThis cannot be undone.`))
        .button1(tr("キャンセル", "Cancel"))
        .button2(tr(`削除する(${targets.length}件)`, `Remove (${targets.length})`))
        .show(realPlayer)
        .then(async (confirmRes) => {
            if (confirmRes.selection === 1) {
                // 💡 ゲーム開始前に /civ:join 済みだった場合、待機列(playerOrder)にも
                //    idが残ってしまうため、ここで一緒に取り除く(ゲーム未開始が確定している
                //    ため、開始後の手番進行中に触るケースを心配する必要は無い)。
                const latestTurn = getTurnState();
                let playerOrderChanged = false;
                const removedNames = [];
                for (const target of targets) {
                    const removeResult = removeVirtualCiv(target.id);
                    if (!removeResult.ok) continue;
                    removedNames.push(removeResult.name);
                    if (Array.isArray(latestTurn.playerOrder) && latestTurn.playerOrder.includes(target.id)) {
                        latestTurn.playerOrder = latestTurn.playerOrder.filter(id => id !== target.id);
                        playerOrderChanged = true;
                    }
                }
                if (playerOrderChanged) setTurnState(latestTurn);
                sendLocalized(realPlayer, tr(`§a${removedNames.length}件の国家を削除しました。§7(${removedNames.join("、")})`, `§aRemoved ${removedNames.length} civs. §7(${removedNames.join(", ")})`));
            }
            await openCivManagementMenu(realPlayer);
        });
}

/**
 * OP専用デバッグ機能: 通常の勝利条件を一切判定せず、選んだ国家を即座に勝利させる。
 * トグルを1つだけONにすれば単独勝利、複数ONにすれば同盟勝利として扱われる
 * (動作確認・デモ用のショートカット。実際の判定は turns.js の debugForceVictory が行う)。
 */
async function openDebugVictoryMenu(realPlayer) {
    const turn = getTurnState();
    if (!turn.started || !turn.playerOrder.length) {
        sendLocalized(realPlayer, tr("§cゲームが開始されていないため、デバッグ勝利を実行できません。", "§cThe game has not started, so a debug victory cannot be executed."));
        await openAdminMenu(realPlayer);
        return;
    }

    const form = new ModalFormData().title(tr("§c[Debug] デバッグ: 即座に勝利させる", "§c[Debug] Debug: Instant Victory"));
    for (const civId of turn.playerOrder) {
        form.toggle(resolveCivName(civId) ?? civId, { defaultValue: false });
    }

    const res = await form.show(realPlayer);
    if (res.canceled) { await openAdminMenu(realPlayer); return; }

    const selectedIds = turn.playerOrder.filter((_, i) => res.formValues[i] === true);
    if (!selectedIds.length) {
        sendLocalized(realPlayer, tr("§c国家が選択されていません。1つ以上トグルをONにしてください。", "§cNo civs selected. Turn on at least one toggle."));
        await openAdminMenu(realPlayer);
        return;
    }

    const result = debugForceVictory(selectedIds);
    sendLocalized(realPlayer, result.message);
}

/**
 * OP専用デバッグ機能: 試合中の全国家(参加済みの人間・テスト国家・Bot全て)の一覧から
 * 1つを選び、その国家の詳細情報(資源・都市・ユニット・外交関係など)を閲覧する入口メニュー。
 * 一覧が多くなりうるため showPaginatedMenu を使う。
 */
async function openDebugAllCivsMenu(realPlayer) {
    const turn = getTurnState();
    const civIds = Array.isArray(turn?.playerOrder) ? turn.playerOrder : [];
    if (civIds.length === 0) {
        sendLocalized(realPlayer, tr("§7参加している国家がいません。", "§7No civs are participating."));
        await openAdminMenu(realPlayer);
        return;
    }

    const items = civIds.map((civId) => {
        const virtualCiv = getVirtualCivById(civId);
        const typeTag = virtualCiv?.isBot ? "§7(Bot)" : virtualCiv ? tr("§7(テスト国家)", "§7(test civ)") : tr("§7(プレイヤー)", "§7(player)");
        return { text: `${resolveCivName(civId) ?? civId} ${typeTag}`, action: civId };
    });

    await showPaginatedForm(
        realPlayer,
        tr("[Intel] 全国家の情報閲覧", "[Intel] All Civs' Info"),
        tr("§7情報を見る国家を選択してください。(OP専用のデバッグ機能です)", "§7Choose a civ to view. (OP-only debug feature)"),
        items,
        async (civId) => await openDebugCivDetailMenu(realPlayer, civId),
        async () => await openAdminMenu(realPlayer),
    );
}

/**
 * OP専用デバッグ機能: 指定した1国家の詳細情報を表示する。
 * 資源(石油・鉄・勝利ポイント・開拓権)、研究/社会制度の進行状況、保有する都市(人口・住宅・
 * 産出量・生産中の物・区域建設状況・**都市ごとの宗教的圧力の内訳**)、保有する戦闘ユニット
 * (位置・HP・戦闘力・移動力)、宗教の創始状況、他の全国家との外交関係(不可侵条約/同盟/
 * 関係なし)をまとめて表示する。
 */
async function openDebugCivDetailMenu(realPlayer, civId) {
    const handle = getCivStorageHandle(civId);
    if (!handle) {
        sendLocalized(realPlayer, tr("§cこの国家の情報を取得できませんでした。(オフラインの人間プレイヤーの可能性があります)", "§cCould not get this civ's info. (It may be an offline human player)"));
        await openDebugAllCivsMenu(realPlayer);
        return;
    }

    const virtualCiv = getVirtualCivById(civId);
    const typeLabel = virtualCiv?.isBot ? "Bot" : virtualCiv ? tr("テスト国家", "Test civ") : tr("プレイヤー", "Player");
    const turn = getTurnState();
    const tiles = getTiles();

    const lines = [tr(`§6=== 【${handle.name}】(${typeLabel}) ===`, `§6=== [${handle.name}] (${typeLabel}) ===`)];

    // 資源・開拓権
    const oil = handle.getDynamicProperty?.("strategic_oil") ?? 0;
    const iron = handle.getDynamicProperty?.("strategic_iron") ?? 0;
    const horse = handle.getDynamicProperty?.("strategic_horse") ?? 0;
    const gold = handle.getDynamicProperty?.("strategic_gold") ?? 0;
    const coal = handle.getDynamicProperty?.("strategic_coal") ?? 0;
    const uranium = handle.getDynamicProperty?.("strategic_uranium") ?? 0;
    const co2 = handle.getDynamicProperty?.("strategic_co2") ?? 0;
    const victoryPoints = handle.getDynamicProperty?.("civ:victoryPoints") ?? 0;
    const rights = turn?.playerRights?.[civId] ?? 0;
    lines.push(tr(`§b[Resource] 石油: ${oil} §f| 鉄: ${iron} §f| 馬: ${horse} §f| §6ゴールド: ${gold} §f| §8石炭: ${coal} §f| §aウラン: ${uranium} §f| 開拓権: ${rights} §f| §6勝利ポイント: ${victoryPoints}`, `§b[Resource] Oil: ${oil} §f| Iron: ${iron} §f| Horses: ${horse} §f| §6Gold: ${gold} §f| §8Coal: ${coal} §f| §aUranium: ${uranium} §f| Settling rights: ${rights} §f| §6Victory points: ${victoryPoints}`));
    lines.push(tr(`§7[CO2] 累計排出量: ${co2}(増えると、食料の産出が減り、干ばつが起きやすくなります)`, `§7[CO2] Total emissions: ${co2} (higher values reduce food and make droughts more likely)`));

    // 研究・社会制度
    const techState = getProgressState(handle, "technology");
    const civicState = getProgressState(handle, "civic");
    const techDef = techState.activeId ? getDefinition("technology", techState.activeId) : null;
    const civicDef = civicState.activeId ? getDefinition("civic", civicState.activeId) : null;
    lines.push(tr(`§a研究: ${techDef ? `${techDef.label} (${Math.floor(techState.progress)}/${techDef.cost})` : "未選択"} §f| §d社会制度: ${civicDef ? `${civicDef.label} (${Math.floor(civicState.progress)}/${civicDef.cost})` : "未選択"}`, `§aResearch: ${techDef ? `${techDef.label} (${Math.floor(techState.progress)}/${techDef.cost})` : "None"} §f| §dCivic: ${civicDef ? `${civicDef.label} (${Math.floor(civicState.progress)}/${civicDef.cost})` : "None"}`));
    const completedTech = techState.completed.map((id) => getDefinition("technology", id)?.label ?? id);
    const completedCivic = civicState.completed.map((id) => getDefinition("civic", id)?.label ?? id);
    lines.push(tr(`§7  取得済み技術: ${completedTech.length ? completedTech.join("、") : "なし"}`, `§7  Technologies acquired: ${completedTech.length ? completedTech.join(", ") : "None"}`));
    lines.push(tr(`§7  取得済み社会制度: ${completedCivic.length ? completedCivic.join("、") : "なし"}`, `§7  Civics acquired: ${completedCivic.length ? completedCivic.join(", ") : "None"}`));

    // 都市(先に集計しておき、宗教セクションの総信仰力計算にも使う)
    const cityEntries = [];
    for (const key in tiles) {
        const t = tiles[key];
        if (t.ownerId === civId && t.city) cityEntries.push({ key, tile: t });
    }

    // 宗教
    if (hasFoundedReligion(handle)) {
        lines.push(tr(`§d[Religion] 創始した宗教: 【${getReligionName(handle)}】 §f(総信仰力: ${Math.floor(getTotalCivFaith(cityEntries))})`, `§d[Religion] Founded religion: [${getReligionName(handle)}] §f(Total faith: ${Math.floor(getTotalCivFaith(cityEntries))})`));
    } else {
        lines.push(tr(`§7宗教: 未創始`, `§7Religion: Not founded`));
    }

    // 都市
    lines.push(tr(`\n§6[City] 都市 (${cityEntries.length}件):`, `\n§6[City] Cities (${cityEntries.length}):`));
    if (cityEntries.length === 0) {
        lines.push(tr("§7  なし", "§7  None"));
    } else {
        for (const { key, tile } of cityEntries) {
            const city = tile.city;
            const yields = getCityCurrentYields(key, tiles);
            const prodText = city.production
                ? `${PRODUCTION_DEFS[city.production.id]?.label ?? city.production.id} (${Math.floor(city.production.progress)}/${city.production.cost})`
                : tr("なし", "None");
            const districtText = city.districtConstruction
                ? `${getDistrictConstructionDef(city.districtConstruction)?.label ?? city.districtConstruction.id} (${Math.floor(city.districtConstruction.progress)}/${city.districtConstruction.cost})`
                : tr("なし", "None");
            lines.push(tr(`§f  ${city.isCapital ? "[首都]" : "[都市]"} ${city.name} (${key}) §7- 人口:${city.population}/住宅:${city.housing}`, `§f  ${city.isCapital ? "[Capital]" : "[City]"} ${city.name} (${key}) §7- Pop:${city.population}/Housing:${city.housing}`));
            lines.push(tr(`§7    産出: [Food]${yields.food} [Prod]${yields.production} [Faith]${yields.faith ?? 0} [Iron]${yields.iron ?? 0} [Science]${yields.science ?? 0} [Gold]${getCityGoldBreakdown(key, tiles).total} §7| 生産中: ${prodText} §7| 区域・区域の建造物: ${districtText}`, `§7    Yield: [Food]${yields.food} [Prod]${yields.production} [Faith]${yields.faith ?? 0} [Iron]${yields.iron ?? 0} [Science]${yields.science ?? 0} [Gold]${yields.gold ?? 0} §7| Producing: ${prodText} §7| District: ${districtText}`));
            if ((yields.gold ?? 0) > 0) {
                lines.push(tr(`§7    ゴールド内訳: ${formatGoldBreakdownText(getCityGoldBreakdown(key, tiles))}`, `§7    Gold breakdown: ${formatGoldBreakdownText(getCityGoldBreakdown(key, tiles))}`));
            }
            // 💡 電力(§24)。発電所からの受給がある、またはこの都市が工場を持つ場合のみ表示。
            if ((city.powerReceived ?? 0) > 0 || city.factory) {
                const sources = (city.powerSources ?? []).map(s => `${s.plantLabel}@${s.fromCityName} +${s.amount}`).join(tr("、", ", "));
                lines.push(tr(`§7    電力受給: ${city.powerReceived ?? 0}${sources ? ` (${sources})` : " (供給なし)"}`, `§7    Power received: ${city.powerReceived ?? 0}${sources ? ` (${sources})` : " (no supply)"}`));
            }

            // 💡 この都市の宗教的圧力の内訳(通常のメニューの都市詳細と同じ表示。§18参照)。
            const pressures = city.religiousPressure ?? {};
            const totalPressure = Object.values(pressures).reduce((sum, v) => sum + v, 0);
            if (totalPressure > 0) {
                const dominantCivId = getCityDominantReligion(city);
                const followers = getCityFollowers(city);
                const sortedCivIds = Object.keys(pressures).sort((a, b) => (pressures[b] ?? 0) - (pressures[a] ?? 0));
                for (const pressureCivId of sortedCivIds) {
                    const pressure = pressures[pressureCivId] ?? 0;
                    if (pressure <= 0) continue;
                    const religionName = getReligionName(getCivStorageHandle(pressureCivId)) ?? tr("無名の宗教", "Nameless Religion");
                    const percent = (pressure / totalPressure) * 100;
                    const followerCount = Math.floor(followers[pressureCivId] ?? 0);
                    const dominantMark = pressureCivId === dominantCivId ? "§a[Dominant]§7 " : "";
                    lines.push(tr(`§7    宗教的圧力: ${dominantMark}【${religionName}】(${resolveCivName(pressureCivId) ?? pressureCivId}) 圧力:${Math.floor(pressure)} (${percent.toFixed(1)}%) 信仰者:${followerCount}人`, `§7    Religious pressure: ${dominantMark}[${religionName}](${resolveCivName(pressureCivId) ?? pressureCivId}) Pressure:${Math.floor(pressure)} (${percent.toFixed(1)}%) Followers:${followerCount}`));
                }
            } else {
                lines.push(tr(`§7    宗教的圧力: なし`, `§7    Religious pressure: None`));
            }
        }
    }

    // 戦闘ユニット
    const unitEntries = [];
    for (const key in tiles) {
        const t = tiles[key];
        if (t.combatUnit?.ownerId === civId) unitEntries.push({ key, unit: t.combatUnit });
    }
    lines.push(tr(`\n§6[Combat] 戦闘ユニット (${unitEntries.length}件):`, `\n§6[Combat] Combat units (${unitEntries.length}):`));
    if (unitEntries.length === 0) {
        lines.push(tr("§7  なし", "§7  None"));
    } else {
        for (const { key, unit } of unitEntries) {
            const strengthText = isRangedUnit(unit)
                ? tr(`遠距離${getEffectiveRangedStrength(unit)}/近距離${getEffectiveCombatStrength(unit)}`, `Ranged ${getEffectiveRangedStrength(unit)} / Melee ${getEffectiveCombatStrength(unit)}`)
                : `${getEffectiveCombatStrength(unit)}`;
            lines.push(tr(`§f  ${unit.label ?? unit.id} (${key}) §7- HP:${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100} 戦闘力:${strengthText} 移動:${unit.movementRemaining ?? unit.movement ?? 0}/${unit.movement ?? 0}`, `§f  ${unit.label ?? unit.id} (${key}) §7- HP:${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100} Strength:${strengthText} Move:${unit.movementRemaining ?? unit.movement ?? 0}/${unit.movement ?? 0}`));
        }
    }

    // 外交関係
    const otherCivIds = (Array.isArray(turn?.playerOrder) ? turn.playerOrder : []).filter((id) => id !== civId);
    lines.push(tr(`\n§6[Diplomacy] 外交関係:`, `\n§6[Diplomacy] Relations:`));
    if (otherCivIds.length === 0) {
        lines.push(tr("§7  他に参加国家がいません", "§7  No other participating civs"));
    } else {
        for (const otherId of otherCivIds) {
            const rel = getRelation(handle, otherId);
            const relLabel = rel === "alliance" ? tr("§b同盟", "§bAlliance") : rel === "pact" ? tr("§a不可侵条約", "§aNon-Aggression Pact") : rel === "war" ? tr("§4戦争中", "§4At war") : tr("§7関係なし", "§7No relationship");
            lines.push(`§f  ${resolveCivName(otherId) ?? otherId}: ${relLabel}`);
        }
    }

    const form = new ActionFormData()
        .title(`[Intel] ${handle.name}`)
        .body(lines.join("\n"))
        .button(tr("§6[Debug] 資源・ゴールドを編集する", "§6[Debug] Edit resources/gold"))
        .button(tr("戻る", "Back"));
    const res = await form.show(realPlayer);
    if (!res.canceled && res.selection === 0) {
        await openDebugResourceEditMenu(realPlayer, civId, async () => await openDebugCivDetailMenu(realPlayer, civId));
        return;
    }
    await openDebugAllCivsMenu(realPlayer);
}

/**
 * OP専用デバッグ機能: 資源・ゴールドを編集する国家を選ぶ入口メニュー。
 * 「全国家の情報閲覧」(openDebugAllCivsMenu)と同じ一覧だが、選ぶと情報表示ではなく
 * 直接編集画面へ入る(在庫をいじるためだけに長い情報表示を経由しなくて済むようにする)。
 */
async function openDebugResourceCivMenu(realPlayer) {
    const turn = getTurnState();
    const civIds = Array.isArray(turn?.playerOrder) ? turn.playerOrder : [];
    if (civIds.length === 0) {
        sendLocalized(realPlayer, tr("§7参加している国家がいません。", "§7No civs are participating."));
        await openAdminMenu(realPlayer);
        return;
    }

    const items = civIds.map((civId) => {
        const virtualCiv = getVirtualCivById(civId);
        const typeTag = virtualCiv?.isBot ? "§7(Bot)" : virtualCiv ? tr("§7(テスト国家)", "§7(test civ)") : tr("§7(プレイヤー)", "§7(player)");
        const gold = getCivStorageHandle(civId)?.getDynamicProperty?.("strategic_gold") ?? 0;
        return { text: `${resolveCivName(civId) ?? civId} ${typeTag} §6[Gold]${gold}`, action: civId };
    });

    await showPaginatedForm(
        realPlayer,
        tr("[Debug] 資源・ゴールドを編集", "[Debug] Edit Resources/Gold"),
        tr("§7在庫を編集する国家を選択してください。(OP専用のデバッグ機能です)", "§7Choose a civ whose stock to edit. (OP-only debug feature)"),
        items,
        async (civId) => await openDebugResourceEditMenu(realPlayer, civId, async () => await openDebugResourceCivMenu(realPlayer)),
        async () => await openAdminMenu(realPlayer),
    );
}

/**
 * OP専用デバッグ機能: 指定した1国家の戦略資源(石油・鉄・馬・石炭・ウラン)・ゴールド・
 * 累計CO2排出量の在庫を直接書き換える。産出・維持費・消費といった通常の計算は一切通さず、
 * Dynamic Property の値をそのまま上書きする(動作確認・デモ用)。
 * 編集欄は turns.js の STRATEGIC_RESOURCES から組み立てているので、資源を1種類足せば
 * この画面にも自動的に欄が増える(ここに一覧をハードコードしない)。
 * @param {Player} realPlayer 操作しているOP本人
 * @param {string} civId 編集対象の国家ID
 * @param {() => Promise<void>} back 閉じたとき/更新後に戻る先の画面
 */
async function openDebugResourceEditMenu(realPlayer, civId, back) {
    const handle = getCivStorageHandle(civId);
    if (!handle) {
        sendLocalized(realPlayer, tr("§cこの国家の情報を取得できませんでした。(オフラインの人間プレイヤーの可能性があります)", "§cCould not get this civ's info. (It may be an offline human player)"));
        await back();
        return;
    }

    // 💡 ゴールドだけはマイナスを許可する。残高がマイナスに振り切れたときの強制解散
    //    (§23のapplyGoldBankruptcy)を確認するには、負の残高を作れる必要があるため。
    //    他は「在庫の個数」なので0未満には落とさない。
    const fields = [
        ...STRATEGIC_RESOURCES.map((r) => ({ prop: r.prop, label: r.label, allowNegative: r.key === "gold" })),
        { prop: "strategic_co2", label: tr("累計CO2排出量", "Total CO2 emissions"), allowNegative: false },
    ];

    // 💡 ModalFormDataには説明文(body)を置けないため、対象国家名はタイトルに入れておく。
    const form = new ModalFormData().title(tr(`§c[Debug] 資源編集: ${handle.name}`, `§c[Debug] Edit Resources: ${handle.name}`));
    for (const f of fields) {
        form.textField(`${f.label} (${f.prop})`, tr("例: 10", "e.g. 10"), { defaultValue: String(handle.getDynamicProperty?.(f.prop) ?? 0) });
    }

    const res = await form.show(realPlayer);
    if (res.canceled) { await back(); return; }

    const changes = [];
    fields.forEach((f, i) => {
        // 💡 Number("") は NaN ではなく 0 になるので、Number.isFinite だけでは空欄を弾けない
        //    (空欄のまま送ると在庫が 0 に上書きされてしまう)。先に空文字を除外する。
        const raw = String(res.formValues[i] ?? "").trim();
        if (raw === "") return; // 空欄の項目は変更しない
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) return; // 数値として読めない入力は、その項目だけ変更しない
        const next = f.allowNegative ? Math.trunc(parsed) : Math.max(0, Math.floor(parsed));
        const current = handle.getDynamicProperty?.(f.prop) ?? 0;
        if (next === current) return;
        handle.setDynamicProperty(f.prop, next);
        changes.push(`${f.label}: ${current} → ${next}`);
    });

    sendLocalized(realPlayer, changes.length
        ? tr(`§a【${handle.name}】の在庫を更新しました。 §7(${changes.join(" / ")})`, `§aUpdated the stock of [${handle.name}]. §7(${changes.join(" / ")})`)
        : tr(`§7【${handle.name}】の在庫に変更はありませんでした。`, `§7No changes to the stock of [${handle.name}].`));
    await back();
}

/**
 * OP専用デバッグ機能: 今いるマスの状態を自由に書き換えるための入口メニュー。
 * 地形/資源/基礎産出量、所有者、都市の各種パラメータ、施設、区域、戦闘ユニット、宗教ユニット、
 * 宗教的圧力を、それぞれ専用のサブメニューで直接編集できる。通常の生産コスト・技術条件・
 * 隣接マスの状況などは一切判定せず、データを直接書き換える(動作確認・デモ用)。
 */
async function openDebugTileMenu(realPlayer, tx, tz) {
    const tile = getTile(tx, tz);
    if (!tile) { sendLocalized(realPlayer, tr("§cこのマスの情報が取得できません。", "§cCould not get this tile's info.")); await openAdminMenu(realPlayer); return; }

    const body = [
        tr(`§7座標: (${tx}, ${tz})`, `§7Coords: (${tx}, ${tz})`),
        tr(`§7地形: ${TERRAIN_TYPES[tile.type]?.label ?? tile.type} §7| 資源: ${tile.resource ? (RESOURCE_TYPES[tile.resource]?.label ?? tile.resource) : "なし"}${isLuxuryResource(tile.resource) ? ` §6[Gold]x${GOLD_PER_LUXURY_RESOURCE}§7(労働時)` : ""}`, `§7Terrain: ${TERRAIN_TYPES[tile.type]?.label ?? tile.type} §7| Resource: ${tile.resource ? (RESOURCE_TYPES[tile.resource]?.label ?? tile.resource) : "None"}${isLuxuryResource(tile.resource) ? ` §6[Gold]x${GOLD_PER_LUXURY_RESOURCE}§7(when worked)` : ""}`),
        tr(`§7基礎産出量: [Food]x${tile.foodYield ?? 0} [Prod]x${tile.productionYield ?? 0}`, `§7Base yield: [Food]x${tile.foodYield ?? 0} [Prod]x${tile.productionYield ?? 0}`),
        tr(`§7所有者: ${tile.ownerName ?? "未所有"}`, `§7Owner: ${tile.ownerName ?? "Unowned"}`),
        tr(`§7都市: ${tile.city ? tile.city.name : "なし"} §7| 施設: ${tile.facility?.label ?? "なし"} §7| 区域: ${tile.district?.label ?? (tile.underDistrictConstruction ? "建設中" : "なし")}`, `§7City: ${tile.city ? tile.city.name : "None"} §7| Facility: ${tile.facility?.label ?? "None"} §7| District: ${tile.district?.label ?? (tile.underDistrictConstruction ? "Under construction" : "None")}`),
        tr(`§7戦闘ユニット: ${tile.combatUnit?.label ?? "なし"} §7| 宗教ユニット: ${tile.religiousUnit?.label ?? "なし"}`, `§7Combat unit: ${tile.combatUnit?.label ?? "None"} §7| Religious unit: ${tile.religiousUnit?.label ?? "None"}`),
    ];

    const buttons = [
        { text: tr("§f[Map] 地形・資源・基礎産出量を編集", "§f[Map] Edit terrain/resource/base yield"), action: "terrain" },
        { text: tr("§f[Owner] 所有者を編集", "§f[Owner] Edit owner"), action: "owner" },
    ];
    if (tile.city) buttons.push({ text: tr("§6[City] 都市を編集", "§6[City] Edit city"), action: "city" });
    if (tile.ownerId) buttons.push({ text: tr("§a[Science] 研究/社会制度を編集", "§a[Science] Edit technologies/civics"), action: "progress" });
    buttons.push({ text: tr("§7[Facility] 施設を編集", "§7[Facility] Edit facility"), action: "facility" });
    buttons.push({ text: tr("§5[District] 区域を編集", "§5[District] Edit district"), action: "district" });
    buttons.push({ text: tr("§c[Combat] 戦闘ユニットを編集", "§c[Combat] Edit combat unit"), action: "combatunit" });
    buttons.push({ text: tr("§d[Faith] 宗教ユニットを編集", "§d[Faith] Edit religious unit"), action: "religiousunit" });
    if (tile.city) buttons.push({ text: tr("§d[Religion] 宗教的圧力を編集", "§d[Religion] Edit religious pressure"), action: "pressure" });
    buttons.push({ text: tr("戻る", "Back"), action: "back" });

    const form = new ActionFormData().title(tr("§c[Debug] デバッグ: マス編集", "§c[Debug] Debug: Edit Tile")).body(body.join("\n"));
    for (const b of buttons) form.button(b.text);
    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined) { await openAdminMenu(realPlayer); return; }
    const action = buttons[res.selection]?.action;

    switch (action) {
        case "terrain": await openDebugTerrainMenu(realPlayer, tx, tz); break;
        case "owner": await openDebugOwnerMenu(realPlayer, tx, tz); break;
        case "city": await openDebugCityMenu(realPlayer, tx, tz); break;
        case "progress": await openDebugProgressCategoryMenu(realPlayer, tx, tz); break;
        case "facility": await openDebugFacilityMenu(realPlayer, tx, tz); break;
        case "district": await openDebugDistrictMenu(realPlayer, tx, tz); break;
        case "combatunit": await openDebugCombatUnitMenu(realPlayer, tx, tz); break;
        case "religiousunit": await openDebugReligiousUnitMenu(realPlayer, tx, tz); break;
        case "pressure": await openDebugPressureMenu(realPlayer, tx, tz); break;
        default: await openAdminMenu(realPlayer); break;
    }
}

/** デバッグ: 足元のマスの所有国家について、技術ツリー/文化ツリーのどちらを編集するか選ぶ。 */
async function openDebugProgressCategoryMenu(realPlayer, tx, tz) {
    const tile = getTile(tx, tz);
    if (!tile?.ownerId) { await openDebugTileMenu(realPlayer, tx, tz); return; }

    const form = new ActionFormData()
        .title(tr("§c[Debug] 研究/社会制度を編集", "§c[Debug] Edit Technologies/Civics"))
        .body(tr(`§7対象国家: §f${resolveCivName(tile.ownerId) ?? tile.ownerId}`, `§7Target civ: §f${resolveCivName(tile.ownerId) ?? tile.ownerId}`));
    form.button(tr("§a[Science] 技術ツリー", "§a[Science] Technology tree"));
    form.button(tr("§d[Culture] 社会制度ツリー", "§d[Culture] Civic tree"));
    form.button(tr("戻る", "Back"));
    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined || res.selection === 2) { await openDebugTileMenu(realPlayer, tx, tz); return; }

    await openDebugProgressMenu(realPlayer, tx, tz, tile.ownerId, res.selection === 0 ? "technology" : "civic");
}

/**
 * デバッグ: 指定した国家の技術ツリー/文化ツリーの、指定した1項目を直接タップで
 * 取得済み⇔未取得に切り替える(前提条件・コストは一切無視する)。取得中(activeId)の
 * 項目を取得済みにした場合は、activeId/progressをクリアする(繰越ポイントcarryは維持)。
 */
async function openDebugProgressMenu(realPlayer, tx, tz, ownerId, kind) {
    const handle = getCivStorageHandle(ownerId);
    if (!handle) { sendLocalized(realPlayer, tr("§cこの国家の情報を取得できませんでした。(オフラインの人間プレイヤーの可能性があります)", "§cCould not get this civ's info. (It may be an offline human player)")); await openDebugTileMenu(realPlayer, tx, tz); return; }

    const state = getProgressState(handle, kind);
    const defs = getDefinitions(kind);
    const items = Object.keys(defs).map((id) => {
        const done = state.completed.includes(id);
        const active = state.activeId === id;
        const tag = done ? "§a[Done]" : active ? tr("§e[進行中]", "§e[In progress]") : tr("§7[未取得]", "§7[Not acquired]");
        return { text: `${tag} ${defs[id].label}`, action: id };
    });

    await showPaginatedForm(
        realPlayer, tr(`[Debug] ${getKindLabel(kind)}ツリーを直接編集`, `[Debug] Edit ${getKindLabel(kind)} Tree Directly`),
        tr(`§7対象国家: §f${resolveCivName(ownerId) ?? ownerId}\n§7タップで取得済み⇔未取得を切り替えます(前提条件は無視されます)。`, `§7Target civ: §f${resolveCivName(ownerId) ?? ownerId}\n§7Tap to toggle acquired/not acquired (prerequisites are ignored).`),
        items,
        async (id) => {
            const nowDone = state.completed.includes(id);
            if (nowDone) {
                state.completed = state.completed.filter((x) => x !== id);
            } else {
                state.completed.push(id);
                if (state.activeId === id) { state.activeId = null; state.progress = 0; }
            }
            saveProgressState(handle, kind, state);
            sendLocalized(realPlayer, tr(`§a【${defs[id].label}】を${nowDone ? "未取得に戻しました" : "取得済みにしました"}。`, `§a[${defs[id].label}] ${nowDone ? "set back to not acquired" : "marked as acquired"}.`));
            await openDebugProgressMenu(realPlayer, tx, tz, ownerId, kind);
        },
        async () => await openDebugProgressCategoryMenu(realPlayer, tx, tz),
    );
}

/** デバッグ: 地形タイプ・資源・マス固有の基礎産出量(foodYield/productionYield)・伐採状態を直接編集する。 */
async function openDebugTerrainMenu(realPlayer, tx, tz) {
    const tiles = getTiles();
    const tile = tiles[`${tx},${tz}`];
    if (!tile) { await openAdminMenu(realPlayer); return; }

    const terrainIds = Object.keys(TERRAIN_TYPES);
    const terrainLabels = terrainIds.map(id => TERRAIN_TYPES[id].label);
    const resourceIds = ["none", ...Object.keys(RESOURCE_TYPES)];
    const resourceLabels = [tr("なし", "None"), ...Object.keys(RESOURCE_TYPES).map(id => RESOURCE_TYPES[id].label)];

    const form = new ModalFormData()
        .title(tr("[Map] 地形・資源・基礎産出量を編集", "[Map] Edit Terrain/Resource/Base Yield"))
        .dropdown(tr("地形タイプ", "Terrain type"), terrainLabels, { defaultValueIndex: Math.max(0, terrainIds.indexOf(tile.type)) })
        .dropdown(tr("資源", "Resource"), resourceLabels, { defaultValueIndex: Math.max(0, resourceIds.indexOf(tile.resource ?? "none")) })
        .textField(tr("基礎食料産出量 (foodYield)", "Base food yield (foodYield)"), tr("例: 3", "e.g. 3"), { defaultValue: String(tile.foodYield ?? 0) })
        .textField(tr("基礎生産力産出量 (productionYield)", "Base production yield (productionYield)"), tr("例: 2", "e.g. 2"), { defaultValue: String(tile.productionYield ?? 0) })
        .toggle(tr("伐採済み扱いにする (isChopped)", "Treat as chopped (isChopped)"), { defaultValue: !!tile.isChopped });

    const res = await form.show(realPlayer);
    if (res.canceled) { await openDebugTileMenu(realPlayer, tx, tz); return; }

    const [terrainIndex, resourceIndex, foodStr, prodStr, chopped] = res.formValues;
    tile.type = terrainIds[terrainIndex] ?? tile.type;
    const pickedResource = resourceIds[resourceIndex];
    tile.resource = (!pickedResource || pickedResource === "none") ? null : pickedResource;
    const food = Number(foodStr); if (Number.isFinite(food)) tile.foodYield = food;
    const prod = Number(prodStr); if (Number.isFinite(prod)) tile.productionYield = prod;
    tile.isChopped = !!chopped;

    setTiles(tiles);
    sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の地形・資源・基礎産出量を更新しました。`, `§aUpdated terrain/resource/base yield of (${tx}, ${tz}).`));
    await openDebugTileMenu(realPlayer, tx, tz);
}

/** デバッグ: マスの所有者(国家)を直接付け替える。 */
async function openDebugOwnerMenu(realPlayer, tx, tz) {
    const tiles = getTiles();
    const tile = tiles[`${tx},${tz}`];
    if (!tile) { await openAdminMenu(realPlayer); return; }
    const turn = getTurnState();
    const civIds = Array.isArray(turn.playerOrder) ? turn.playerOrder : [];

    const buttons = civIds.map(civId => ({ text: `${tile.ownerId === civId ? "§a> " : "§f"}${resolveCivName(civId) ?? civId}`, civId }));
    buttons.push({ text: tr(`${!tile.ownerId ? "§a> " : "§7"}未所有にする`, `${!tile.ownerId ? "§a> " : "§7"}Make unowned`), civId: "__none__" });
    buttons.push({ text: tr("戻る", "Back"), civId: "__back__" });

    const form = new ActionFormData().title(tr("[Owner] 所有者を編集", "[Owner] Edit Owner")).body(tr(`§7現在の所有者: ${tile.ownerName ?? "未所有"}`, `§7Current owner: ${tile.ownerName ?? "Unowned"}`));
    for (const b of buttons) form.button(b.text);
    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined) { await openDebugTileMenu(realPlayer, tx, tz); return; }

    const picked = buttons[res.selection];
    if (picked.civId === "__back__") { await openDebugTileMenu(realPlayer, tx, tz); return; }

    if (picked.civId === "__none__") {
        tile.ownerId = null;
        tile.ownerName = null;
    } else {
        tile.ownerId = picked.civId;
        tile.ownerName = resolveCivName(picked.civId) ?? picked.civId;
    }
    setTiles(tiles);
    sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の所有者を更新しました。`, `§aUpdated the owner of (${tx}, ${tz}).`));
    await openDebugTileMenu(realPlayer, tx, tz);
}

/** デバッグ: 都市の各種パラメータ(人口・住宅・貯留量・首都フラグ・各種建造物フラグなど)を直接編集する。 */
async function openDebugCityMenu(realPlayer, tx, tz) {
    const tiles = getTiles();
    const tile = tiles[`${tx},${tz}`];
    if (!tile?.city) { await openDebugTileMenu(realPlayer, tx, tz); return; }
    const city = tile.city;
    const wasCapital = !!city.isCapital;
    const wasTradingActive = city.tradingPost?.status === "active";

    const form = new ModalFormData()
        .title(tr("[City] 都市を編集", "[City] Edit City"))
        .textField(tr("都市名", "City name"), tr("都市名", "City name"), { defaultValue: city.name ?? "" })
        .textField(tr("人口 (population)", "Population (population)"), tr("例: 4", "e.g. 4"), { defaultValue: String(city.population ?? 1) })
        .textField(tr("住宅上限 (housing)", "Housing limit (housing)"), tr("例: 5", "e.g. 5"), { defaultValue: String(city.housing ?? 2) })
        .textField(tr("労働者数 (workers)", "Workers (workers)"), tr("例: 2", "e.g. 2"), { defaultValue: String(getWorkerCount(city)) })
        .textField(tr("貯留食料 (foodStorage)", "Stored food (foodStorage)"), tr("例: 0", "e.g. 0"), { defaultValue: String(city.foodStorage ?? 0) })
        .textField(tr("貯留信仰力 (faithStorage)", "Stored faith (faithStorage)"), tr("例: 0", "e.g. 0"), { defaultValue: String(city.faithStorage ?? 0) })
        .textField(tr("保有ミサイル数 (missiles)", "Missiles (missiles)"), tr("例: 0", "e.g. 0"), { defaultValue: String(city.missiles ?? 0) })
        .toggle(tr("首都にする (isCapital)", "Make capital (isCapital)"), { defaultValue: wasCapital })
        .toggle(tr("穀物庫 (granary)", "Granary (granary)"), { defaultValue: !!city.granary })
        .toggle(tr("オベリスク (obelisk)", "Obelisk (obelisk)"), { defaultValue: !!city.obelisk })
        .toggle(tr("社 (shrine)", "Shrine (shrine)"), { defaultValue: !!city.shrine })
        .toggle(tr("交易所を稼働させる (tradingPost)", "Activate trading post (tradingPost)"), { defaultValue: wasTradingActive });

    const res = await form.show(realPlayer);
    if (res.canceled) { await openDebugTileMenu(realPlayer, tx, tz); return; }

    const [name, popStr, housingStr, workersStr, foodStr, faithStr, missilesStr, isCapital, granary, obelisk, shrine, tradingActive] = res.formValues;

    if (name && name.trim()) city.name = name.trim();
    const pop = Number(popStr); if (Number.isFinite(pop)) city.population = Math.max(0, Math.floor(pop));
    const housing = Number(housingStr); if (Number.isFinite(housing)) city.housing = Math.max(0, Math.floor(housing));
    const food = Number(foodStr); if (Number.isFinite(food)) city.foodStorage = food;
    const faith = Number(faithStr); if (Number.isFinite(faith)) city.faithStorage = faith;
    const missiles = Number(missilesStr); if (Number.isFinite(missiles)) city.missiles = Math.max(0, Math.floor(missiles));

    const workers = Number(workersStr);
    if (Number.isFinite(workers)) {
        const count = Math.max(0, Math.floor(workers));
        city.workerUnits = Array.from({ length: count }, () => WORKER_ACTIONS_PER_UNIT);
    }

    if (isCapital && !wasCapital) {
        // 💡 1国家1首都を保つため、同じ所有者が持つ他の都市から首都フラグを外す。
        for (const key in tiles) {
            const t = tiles[key];
            if (t.city && t.city.isCapital && t.ownerId === tile.ownerId) t.city.isCapital = false;
        }
    }
    city.isCapital = !!isCapital;
    city.granary = !!granary;
    city.obelisk = !!obelisk;
    city.shrine = !!shrine;

    if (tradingActive && !wasTradingActive) {
        city.tradingPost = { status: "active", routes: [] };
        connectTradeRoutes(`${tx},${tz}`, city, tiles);
    } else if (!tradingActive && wasTradingActive) {
        city.tradingPost = null;
    }

    setTiles(tiles);
    sendLocalized(realPlayer, tr(`§a【${city.name}】のデータを更新しました。`, `§aUpdated the data of [${city.name}].`));
    await openDebugTileMenu(realPlayer, tx, tz);
}

/** デバッグ: マスの施設(facility)を、通常の設置条件を無視して直接設置/削除する。 */
async function openDebugFacilityMenu(realPlayer, tx, tz) {
    const tiles = getTiles();
    const tile = tiles[`${tx},${tz}`];
    if (!tile) { await openAdminMenu(realPlayer); return; }

    const facilityIds = getFacilityIds();
    const buttons = facilityIds.map(id => ({ text: tr(`${getFacilityDef(id)?.icon ?? ""} ${getFacilityDef(id)?.label ?? id}を設置する`, `Build ${getFacilityDef(id)?.icon ?? ""} ${getFacilityDef(id)?.label ?? id}`), facilityId: id }));
    if (tile.facility) buttons.push({ text: tr("§c施設を削除する", "§cRemove facility"), facilityId: "__remove__" });
    buttons.push({ text: tr("戻る", "Back"), facilityId: "__back__" });

    const form = new ActionFormData().title(tr("[Facility] 施設を編集", "[Facility] Edit Facility")).body(tr(`§7現在: ${tile.facility?.label ?? "なし"}`, `§7Current: ${tile.facility?.label ?? "None"}`));
    for (const b of buttons) form.button(b.text);
    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined) { await openDebugTileMenu(realPlayer, tx, tz); return; }

    const picked = buttons[res.selection];
    if (picked.facilityId === "__back__") { await openDebugTileMenu(realPlayer, tx, tz); return; }

    if (picked.facilityId === "__remove__") {
        tile.facility = null;
    } else {
        const def = getFacilityDef(picked.facilityId);
        tile.facility = { id: picked.facilityId, label: def?.label ?? picked.facilityId, ownerId: tile.ownerId, ownerName: tile.ownerName };
    }
    setTiles(tiles);
    sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の施設を更新しました。`, `§aUpdated the facility at (${tx}, ${tz}).`));
    await openDebugTileMenu(realPlayer, tx, tz);
}

/** デバッグ: マスの区域(district)を、通常の建設条件を無視して直接配置/削除する。 */
async function openDebugDistrictMenu(realPlayer, tx, tz) {
    const tiles = getTiles();
    const tile = tiles[`${tx},${tz}`];
    if (!tile) { await openAdminMenu(realPlayer); return; }

    const districtIds = getDistrictIds();
    const buttons = districtIds.map(id => ({ text: tr(`${getDistrictDef(id)?.icon ?? ""} ${getDistrictDef(id)?.label ?? id}を配置する`, `Place ${getDistrictDef(id)?.icon ?? ""} ${getDistrictDef(id)?.label ?? id}`), districtId: id }));
    if (tile.district || tile.underDistrictConstruction) buttons.push({ text: tr("§c区域を削除する", "§cRemove district"), districtId: "__remove__" });
    buttons.push({ text: tr("戻る", "Back"), districtId: "__back__" });

    const form = new ActionFormData().title(tr("[District] 区域を編集", "[District] Edit District")).body(tr(`§7現在: ${tile.district?.label ?? (tile.underDistrictConstruction ? "建設中" : "なし")}`, `§7Current: ${tile.district?.label ?? (tile.underDistrictConstruction ? "Under construction" : "None")}`));
    for (const b of buttons) form.button(b.text);
    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined) { await openDebugTileMenu(realPlayer, tx, tz); return; }

    const picked = buttons[res.selection];
    if (picked.districtId === "__back__") { await openDebugTileMenu(realPlayer, tx, tz); return; }

    if (picked.districtId === "__remove__") {
        tile.district = null;
        delete tile.underDistrictConstruction;
    } else {
        const def = getDistrictDef(picked.districtId);
        tile.district = { id: picked.districtId, label: def?.label ?? picked.districtId, ownerId: tile.ownerId, ownerName: tile.ownerName };
        delete tile.underDistrictConstruction;
    }
    setTiles(tiles);
    sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の区域を更新しました。`, `§aUpdated the district at (${tx}, ${tz}).`));
    await openDebugTileMenu(realPlayer, tx, tz);
}

/** デバッグ: マスの戦闘ユニット(combatUnit)を自由なパラメータで配置/編集/削除する。 */
async function openDebugCombatUnitMenu(realPlayer, tx, tz) {
    const tiles = getTiles();
    const tile = tiles[`${tx},${tz}`];
    if (!tile) { await openAdminMenu(realPlayer); return; }
    const unit = tile.combatUnit;

    const actionButtons = [{ text: unit ? tr("[Edit] 編集する", "[Edit] Edit") : tr("[Add] 配置する", "[Add] Place"), act: "edit" }];
    if (unit) actionButtons.push({ text: tr("§c削除する", "§cRemove"), act: "remove" });
    actionButtons.push({ text: tr("戻る", "Back"), act: "back" });

    const form = new ActionFormData().title(tr("[Combat] 戦闘ユニットを編集", "[Combat] Edit Combat Unit"))
        .body(tr(`§7現在: ${unit ? `${unit.label} (兵種:${unit.unitClass ? getUnitClassLabel(unit.unitClass) : "未分類"} HP:${Math.round(unit.hp ?? 0)}/${unit.maxHp ?? 100} 戦闘力:${unit.combatStrength ?? 0} 所有:${unit.ownerName})` : "なし"}`, `§7Current: ${unit ? `${unit.label} (Class:${unit.unitClass ? getUnitClassLabel(unit.unitClass) : "Unclassified"} HP:${Math.round(unit.hp ?? 0)}/${unit.maxHp ?? 100} Strength:${unit.combatStrength ?? 0} Owner:${unit.ownerName})` : "None"}`));
    for (const b of actionButtons) form.button(b.text);
    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined) { await openDebugTileMenu(realPlayer, tx, tz); return; }
    const act = actionButtons[res.selection]?.act;

    if (act === "back") { await openDebugTileMenu(realPlayer, tx, tz); return; }
    if (act === "remove") {
        tile.combatUnit = null;
        setTiles(tiles);
        refreshUnitLabelAt(tx, tz);
        sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の戦闘ユニットを削除しました。`, `§aRemoved the combat unit at (${tx}, ${tz}).`));
        await openDebugTileMenu(realPlayer, tx, tz);
        return;
    }

    const turn = getTurnState();
    const civIds = Array.isArray(turn.playerOrder) ? turn.playerOrder : [];
    const ownerCivId = unit?.ownerId ?? tile.ownerId ?? civIds[0] ?? null;
    const ownerNames = civIds.map(id => resolveCivName(id) ?? id);
    const domainOptions = ["land", "naval"];
    // 💡 兵種(unitClass)は combat.js の UNIT_CLASS_COUNTERS(対騎兵は騎兵に+10 等)・都市の
    //    近接系判定(isMeleeUnitClass)・防壁の被ダメージ倍率などの判定に使われる(§13参照)。
    //    先頭に「未分類」を挟み、デバッグ配置ユニットを兵種無しのままにもできるようにする。
    const classIds = ["", ...Object.keys(UNIT_CLASS_LABELS)];
    const classLabels = classIds.map(id => id ? getUnitClassLabel(id) : tr("(未分類)", "(Unclassified)"));

    const modal = new ModalFormData()
        .title(tr("[Combat] 戦闘ユニットを配置/編集", "[Combat] Place/Edit Combat Unit"))
        .textField(tr("ラベル", "Label"), tr("例: 戦士", "e.g. Warrior"), { defaultValue: unit?.label ?? tr("戦士", "Warrior") })
        .dropdown(tr("所属国家", "Owner civ"), ownerNames.length ? ownerNames : [tr("(参加国家なし)", "(no participating civs)")], { defaultValueIndex: Math.max(0, civIds.indexOf(ownerCivId)) })
        .dropdown(tr("兵科", "Branch"), [tr("陸軍", "Land"), tr("海軍", "Naval")], { defaultValueIndex: unit?.domain === "naval" ? 1 : 0 })
        .dropdown(tr("兵種 (unitClass)", "Unit class (unitClass)"), classLabels, { defaultValueIndex: Math.max(0, classIds.indexOf(unit?.unitClass ?? "")) })
        .textField("HP", tr("例: 100", "e.g. 100"), { defaultValue: String(unit?.hp ?? 100) })
        .textField(tr("最大HP (maxHp)", "Max HP (maxHp)"), tr("例: 100", "e.g. 100"), { defaultValue: String(unit?.maxHp ?? 100) })
        .textField(tr("戦闘力 (combatStrength)", "Combat strength (combatStrength)"), tr("例: 20", "e.g. 20"), { defaultValue: String(unit?.combatStrength ?? 20) })
        .textField(tr("遠距離戦闘力 (rangedCombatStrength、空欄なら近距離専用ユニット扱い)", "Ranged strength (rangedCombatStrength; leave blank for a melee-only unit)"), tr("例: 20", "e.g. 20"), { defaultValue: unit?.rangedCombatStrength !== undefined ? String(unit.rangedCombatStrength) : "" })
        .textField(tr("近距離戦闘力 (meleeCombatStrength、空欄なら戦闘力と同じ)", "Melee strength (meleeCombatStrength; blank = same as combat strength)"), tr("例: 15", "e.g. 15"), { defaultValue: unit?.meleeCombatStrength !== undefined ? String(unit.meleeCombatStrength) : "" })
        .textField(tr("移動力 (movement)", "Movement (movement)"), tr("例: 1", "e.g. 1"), { defaultValue: String(unit?.movement ?? 1) })
        .textField(tr("残り移動力 (movementRemaining)", "Remaining movement (movementRemaining)"), tr("例: 1", "e.g. 1"), { defaultValue: String(unit?.movementRemaining ?? unit?.movement ?? 1) })
        .textField(tr("攻撃距離 (attackRange)", "Attack range (attackRange)"), tr("例: 1", "e.g. 1"), { defaultValue: String(unit?.attackRange ?? 1) });

    const modalRes = await modal.show(realPlayer);
    if (modalRes.canceled) { await openDebugCombatUnitMenu(realPlayer, tx, tz); return; }

    const [label, ownerIndex, domainIndex, classIndex, hpStr, maxHpStr, strStr, rangedStr, meleeStr, moveStr, moveRemStr, rangeStr] = modalRes.formValues;
    const newOwnerId = civIds.length ? (civIds[ownerIndex] ?? ownerCivId) : ownerCivId;

    tile.combatUnit = {
        ...(unit ?? {}),
        id: unit?.id ?? "custom",
        label: label?.trim() || (unit?.label ?? tr("戦士", "Warrior")),
        ownerId: newOwnerId,
        ownerName: resolveCivName(newOwnerId) ?? newOwnerId,
        domain: domainOptions[domainIndex] ?? "land",
        unitClass: classIds[classIndex] || undefined,
        hp: Number(hpStr) || 0,
        maxHp: Number(maxHpStr) || 100,
        combatStrength: Number(strStr) || 0,
        rangedCombatStrength: rangedStr?.trim() ? Number(rangedStr) : undefined,
        meleeCombatStrength: meleeStr?.trim() ? Number(meleeStr) : undefined,
        movement: Number(moveStr) || 0,
        movementRemaining: Number(moveRemStr) || 0,
        attackRange: Number(rangeStr) || 1,
    };

    setTiles(tiles);
    sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の戦闘ユニットを更新しました。`, `§aUpdated the combat unit at (${tx}, ${tz}).`));
    await openDebugTileMenu(realPlayer, tx, tz);
}

/** デバッグ: マスの宗教ユニット(religiousUnit)を自由なパラメータで配置/編集/削除する。 */
async function openDebugReligiousUnitMenu(realPlayer, tx, tz) {
    const tiles = getTiles();
    const tile = tiles[`${tx},${tz}`];
    if (!tile) { await openAdminMenu(realPlayer); return; }
    const unit = tile.religiousUnit;

    const actionButtons = [{ text: unit ? tr("[Edit] 編集する", "[Edit] Edit") : tr("[Add] 配置する", "[Add] Place"), act: "edit" }];
    if (unit) actionButtons.push({ text: tr("§c削除する", "§cRemove"), act: "remove" });
    actionButtons.push({ text: tr("戻る", "Back"), act: "back" });

    const form = new ActionFormData().title(tr("[Faith] 宗教ユニットを編集", "[Faith] Edit Religious Unit"))
        .body(tr(`§7現在: ${unit ? `${unit.label} (HP:${Math.round(unit.hp ?? 0)}/${unit.maxHp ?? 100}) 所有:${unit.ownerName}` : "なし"}`, `§7Current: ${unit ? `${unit.label} (HP:${Math.round(unit.hp ?? 0)}/${unit.maxHp ?? 100}) Owner:${unit.ownerName}` : "None"}`));
    for (const b of actionButtons) form.button(b.text);
    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined) { await openDebugTileMenu(realPlayer, tx, tz); return; }
    const act = actionButtons[res.selection]?.act;

    if (act === "back") { await openDebugTileMenu(realPlayer, tx, tz); return; }
    if (act === "remove") {
        tile.religiousUnit = null;
        setTiles(tiles);
        refreshUnitLabelAt(tx, tz);
        sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の宗教ユニットを削除しました。`, `§aRemoved the religious unit at (${tx}, ${tz}).`));
        await openDebugTileMenu(realPlayer, tx, tz);
        return;
    }

    const turn = getTurnState();
    const civIds = Array.isArray(turn.playerOrder) ? turn.playerOrder : [];
    const ownerCivId = unit?.ownerId ?? tile.ownerId ?? civIds[0] ?? null;
    const ownerNames = civIds.map(id => resolveCivName(id) ?? id);

    const modal = new ModalFormData()
        .title(tr("[Faith] 宗教ユニットを配置/編集", "[Faith] Place/Edit Religious Unit"))
        .textField(tr("ラベル", "Label"), tr("例: 伝道者", "e.g. Missionary"), { defaultValue: unit?.label ?? tr("伝道者", "Missionary") })
        .dropdown(tr("所属国家", "Owner civ"), ownerNames.length ? ownerNames : [tr("(参加国家なし)", "(no participating civs)")], { defaultValueIndex: Math.max(0, civIds.indexOf(ownerCivId)) })
        .textField("HP", tr("例: 100", "e.g. 100"), { defaultValue: String(unit?.hp ?? 100) })
        .textField(tr("最大HP (maxHp)", "Max HP (maxHp)"), tr("例: 100", "e.g. 100"), { defaultValue: String(unit?.maxHp ?? 100) })
        .textField(tr("宗教戦闘力 (religiousCombatStrength)", "Religious strength (religiousCombatStrength)"), tr("例: 100", "e.g. 100"), { defaultValue: String(unit?.religiousCombatStrength ?? 100) })
        .textField(tr("移動力 (movement)", "Movement (movement)"), tr("例: 4", "e.g. 4"), { defaultValue: String(unit?.movement ?? 4) })
        .textField(tr("残り移動力 (movementRemaining)", "Remaining movement (movementRemaining)"), tr("例: 4", "e.g. 4"), { defaultValue: String(unit?.movementRemaining ?? unit?.movement ?? 4) })
        .textField(tr("布教力 (evangelismPower)", "Spread charges (evangelismPower)"), tr("例: 3", "e.g. 3"), { defaultValue: String(unit?.evangelismPower ?? 3) });

    const modalRes = await modal.show(realPlayer);
    if (modalRes.canceled) { await openDebugReligiousUnitMenu(realPlayer, tx, tz); return; }

    const [label, ownerIndex, hpStr, maxHpStr, strStr, moveStr, moveRemStr, evangelismStr] = modalRes.formValues;
    const newOwnerId = civIds.length ? (civIds[ownerIndex] ?? ownerCivId) : ownerCivId;

    tile.religiousUnit = {
        ...(unit ?? {}),
        id: unit?.id ?? "missionary",
        label: label?.trim() || (unit?.label ?? tr("伝道者", "Missionary")),
        ownerId: newOwnerId,
        ownerName: resolveCivName(newOwnerId) ?? newOwnerId,
        hp: Number(hpStr) || 0,
        maxHp: Number(maxHpStr) || 100,
        religiousCombatStrength: Number(strStr) || 0,
        movement: Number(moveStr) || 0,
        movementRemaining: Number(moveRemStr) || 0,
        evangelismPower: Number(evangelismStr) || 0,
        hasProselytizedThisTurn: unit?.hasProselytizedThisTurn ?? false,
    };

    setTiles(tiles);
    sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の宗教ユニットを更新しました。`, `§aUpdated the religious unit at (${tx}, ${tz}).`));
    await openDebugTileMenu(realPlayer, tx, tz);
}

/** デバッグ: この都市の宗教的圧力(city.religiousPressure)を国家ごとに直接書き換える。 */
async function openDebugPressureMenu(realPlayer, tx, tz) {
    const tiles = getTiles();
    const tile = tiles[`${tx},${tz}`];
    if (!tile?.city) { await openDebugTileMenu(realPlayer, tx, tz); return; }

    const turn = getTurnState();
    const civIds = Array.isArray(turn.playerOrder) ? turn.playerOrder : [];
    if (!civIds.length) { sendLocalized(realPlayer, tr("§c参加国家がいません。", "§cThere are no participating civs.")); await openDebugTileMenu(realPlayer, tx, tz); return; }

    const pressures = tile.city.religiousPressure ?? {};
    const civButtons = civIds.map(id => ({ text: tr(`${resolveCivName(id) ?? id} §7(現在: ${Math.floor(pressures[id] ?? 0)})`, `${resolveCivName(id) ?? id} §7(Current: ${Math.floor(pressures[id] ?? 0)})`), civId: id }));
    civButtons.push({ text: tr("戻る", "Back"), civId: "__back__" });

    const form = new ActionFormData().title(tr("[Religion] 宗教的圧力を編集", "[Religion] Edit Religious Pressure")).body(tr("§7値を設定する国家を選んでください(0にすると削除されます)。", "§7Choose a civ to set the value for (setting 0 removes it)."));
    for (const b of civButtons) form.button(b.text);
    const res = await form.show(realPlayer);
    if (res.canceled || res.selection === undefined) { await openDebugTileMenu(realPlayer, tx, tz); return; }
    const picked = civButtons[res.selection];
    if (picked.civId === "__back__") { await openDebugTileMenu(realPlayer, tx, tz); return; }

    const modal = new ModalFormData()
        .title(tr(`[Religion] ${resolveCivName(picked.civId) ?? picked.civId} の宗教的圧力`, `[Religion] Religious pressure of ${resolveCivName(picked.civId) ?? picked.civId}`))
        .textField(tr("圧力値", "Pressure"), tr("例: 100", "e.g. 100"), { defaultValue: String(pressures[picked.civId] ?? 0) });
    const modalRes = await modal.show(realPlayer);
    if (modalRes.canceled) { await openDebugPressureMenu(realPlayer, tx, tz); return; }

    const value = Number(modalRes.formValues[0]);
    if (!tile.city.religiousPressure) tile.city.religiousPressure = {};
    if (Number.isFinite(value) && value > 0) tile.city.religiousPressure[picked.civId] = value;
    else delete tile.city.religiousPressure[picked.civId];

    setTiles(tiles);
    sendLocalized(realPlayer, tr(`§a(${tx}, ${tz}) の宗教的圧力を更新しました。`, `§aUpdated the religious pressure at (${tx}, ${tz}).`));
    await openDebugPressureMenu(realPlayer, tx, tz);
}

/**
 * 💡 生産メニュー(トップ) — ユニット / 建造物 のカテゴリ選択。
 *    カテゴリ内のボタンは全て PRODUCTION_DEFS から自動生成するため、
 *    新しい生産物を増やしてもこのファイルは変更不要。
 */
async function openProductionMenu(player, tx, tz, onBack = () => openMainMenu(player)) {
    const project = getCityProject(`${tx},${tz}`, getTiles());
    const form = new ActionFormData()
        .title(tr("[Production] 生産メニュー", "[Production] Production Menu"))
        .body(tr("生産する種類のカテゴリを選択してください。", "Choose a production category."))
        .button(tr("§b[Worker] ユニット生産", "§b[Worker] Units"))
        .button(tr("§e[Trade] 建造物生産", "§e[Trade] Buildings"))
        .button(tr(`§a[Project] 空いたときの使い道: ${CITY_PROJECTS[project].label}`, `§a[Project] While idle: ${CITY_PROJECTS[project].label}`))
        .button(tr("戻る", "Back"));

    const res = await form.show(getRealPlayer(player));
    if (res.canceled || res.selection === undefined) return;

    if (res.selection === 0) await openProductionCategoryMenu(player, tx, tz, "unit", onBack);
    else if (res.selection === 1) await openProductionCategoryMenu(player, tx, tz, "building", onBack);
    else if (res.selection === 2) await openCityProjectMenu(player, tx, tz, onBack);
    else await onBack();
}

/** 都市プロジェクト(§8)。何も作っていない間の、生産力の使い道を選ぶ。選べないものは、理由を文字で出す。 */
async function openCityProjectMenu(player, tx, tz, onBack) {
    const key = `${tx},${tz}`;
    const tiles = getTiles();
    if (!tiles[key]?.city) return;
    const { production } = getCityCurrentYields(key, tiles);
    const active = getCityProject(key, tiles);
    const body = [tr("§f何も作っていない間、生産力を何に変えるかを選びます。変えるまで続きます。", "§fChoose what production turns into while the city is idle. It stays until you change it.")];
    const ids = [];
    const form = new ActionFormData().title(tr("[Project] 空いたときの使い道", "[Project] While Idle"));
    for (const [id, def] of Object.entries(CITY_PROJECTS)) {
        if (!canUseCityProject(id, key, tiles)) {
            body.push(tr(`§7[Locked] ${def.label}(${def.output}): この都市に【${def.districtLabel}】が必要`, `§7[Locked] ${def.label} (${def.output}): Requires a [${def.districtLabel}] in this city`));
            continue;
        }
        ids.push(id);
        const now = id === active ? tr(" §a(今の設定)", " §a(current)") : "";
        const amount = getProjectAmount(id, production);
        form.button(tr(`${def.label}: 毎ターン${def.output}+${amount}${now}`, `${def.label}: ${def.output} +${amount} per turn${now}`));
    }
    form.body(body.join("\n")).button(tr("戻る", "Back"));
    const res = await form.show(getRealPlayer(player));
    if (res.canceled || res.selection === undefined) return;
    const id = ids[res.selection];
    if (id) (await import("./commands.js")).cmdSetCityProject(player, id);
    await openProductionMenu(player, tx, tz, onBack);
}

/**
 * 💡 汎用の生産カテゴリメニュー。
 * PRODUCTION_DEFS の中から該当カテゴリ(unit / building)を走査してボタンを自動生成する。
 * 都市は同時に1つの生産しか進行できないため、既に何か生産中の場合は
 * その進捗表示と「中止」ボタンのみを出す。
 */
async function openProductionCategoryMenu(player, tx, tz, category, onBack) {
    const tile = getTile(tx, tz);
    if (!tile || !tile.city) return;
    const city = tile.city;

    const allTiles = getTiles();
    const { production } = getCityCurrentYields(`${tx},${tz}`, allTiles);

    const body = [];
    body.push(tr(`§f現在の生産力: §6[Prod]x${production}`, `§fCurrent production: §6[Prod]x${production}`));
    if ((city.missiles ?? 0) > 0) body.push(tr(`§f保有ミサイル: §c[Missile]x${city.missiles}`, `§fMissiles: §c[Missile]x${city.missiles}`));

    const buttons = [];
    const activeDef = city.production ? PRODUCTION_DEFS[city.production.id] : null;

    if (activeDef) {
        const progressText = Math.floor(city.production.progress * 10) / 10;
        if (activeDef.category === category) {
            body.push(tr(`\n${activeDef.icon} §7${activeDef.label}: 生産中 (${progressText}/${city.production.cost})`, `\n${activeDef.icon} §7${activeDef.label}: Producing (${progressText}/${city.production.cost})`));
            buttons.push({ text: tr(`§c[Stop] ${activeDef.label}の生産を中止する`, `§c[Stop] Cancel production of ${activeDef.label}`), action: "cancel" });
        } else {
            body.push(tr(`\n§7(他の生産【${activeDef.icon}${activeDef.label}】が進行中のため、この都市は今生産を開始できません)`, `\n§7(Another item [${activeDef.icon}${activeDef.label}] is in progress, so this city cannot start production now)`));
        }
    }

    // 💡 このカテゴリに属する生産物を列挙し、開始可能な物だけボタンを出す
    if (!city.production) {
        for (const id of Object.keys(PRODUCTION_DEFS)) {
            const def = PRODUCTION_DEFS[id];
            if (def.category !== category) continue;

            const check = canStartProduction(city, id, tile, player, `${tx},${tz}`, allTiles);
            if (!check.ok) {
                if (def.uniquePerCity && def.hasBuilt?.(city)) {
                    body.push(tr(`§7${def.icon} ${def.label}: 建設済み`, `§7${def.icon} ${def.label}: Built`));
                } else if (def.requiresTechnology && !hasCompletedProgress(player, "technology", def.requiresTechnology)) {
                    const techDef = getDefinition("technology", def.requiresTechnology);
                    body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 技術【${techDef?.label ?? def.requiresTechnology}】が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires the technology [${techDef?.label ?? def.requiresTechnology}]`));
                } else if (def.requiresCivic && !hasCompletedProgress(player, "civic", def.requiresCivic)) {
                    const civicDef = getDefinition("civic", def.requiresCivic);
                    body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 社会制度【${civicDef?.label ?? def.requiresCivic}】が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires the civic [${civicDef?.label ?? def.requiresCivic}]`));
                } else if (def.disallowInCapital && city.isCapital) {
                    body.push(tr(`§7${def.icon} ${def.label}: この都市は既に首都です`, `§7${def.icon} ${def.label}: This city is already the capital`));
                } else if (def.requiresBuildingFlag && !city[def.requiresBuildingFlag]) {
                    body.push(tr(`§7${def.icon} ${def.label}: 対応する建造物が必要`, `§7${def.icon} ${def.label}: Requires the corresponding building`));
                } else if (check.message) {
                    // 💡 上記のどれにも当てはまらない理由(航空基地の空き枠不足など)は
                    //    canStartProductionのmessageをそのまま出す。ここが無いと該当ユニットの
                    //    ボタンが理由の説明なしに一覧から消えるだけになってしまう。
                    body.push(`§7${def.icon} ${def.label}: ${check.message.replace(/^§c/, "")}`);
                }
                continue;
            }

            const estTurns = production > 0 ? Math.ceil(def.cost / production) : "--";
            const classTag = def.unitClass ? `§7[${getUnitClassLabel(def.unitClass)}]§r ` : "";
            let capacityTag = "";
            if (def.requiresAirbaseCapacity) {
                const capacity = getAirbaseCapacity(city, `${tx},${tz}`, allTiles);
                capacityTag = tr(` (航空基地空き枠:${getBasedAirUnits(city).length}/${capacity})`, ` (Airbase slots: ${getBasedAirUnits(city).length}/${capacity})`);
            }
            buttons.push({ text: tr(`${classTag}${def.icon} ${def.label}を生産する (必要生産力:${def.cost}、予測:約${estTurns}T)${capacityTag}`, `${classTag}Produce ${def.icon} ${def.label} (Cost: ${def.cost}, est. ~${estTurns}T)${capacityTag}`), action: `start:${id}` });
        }
    }

    buttons.push({ text: tr("« 戻る", "« Back"), action: "back" });
    buttons.push({ text: tr("閉じる", "Close"), action: "close" });

    const title = category === "unit" ? tr("[Worker] ユニット生産", "[Worker] Units") : tr("[Trade] 建造物生産", "[Trade] Buildings");
    const form = new ActionFormData().title(title).body(body.join("\n"));
    for (const b of buttons) form.button(b.text);

    const res = await form.show(getRealPlayer(player));
    if (res.canceled || res.selection === undefined) return;
    const action = buttons[res.selection].action;

    if (action === "cancel") {
        (await import("./commands.js")).cmdCancelProduction(player);
    } else if (action?.startsWith("start:")) {
        const id = action.slice("start:".length);
        (await import("./commands.js")).cmdStartProduction(player, id);
    } else if (action === "back") {
        await openProductionMenu(player, tx, tz, onBack);
    }
}

/**
 * 🏗️ 施設の設置メニュー。生産キューを使わず、労働者の行動回数を消費して即座に設置する。
 * (production.js の建造物と違い、都市のマスではなく「今立っている空き領有マス」が対象)
 */
async function openFacilityInstallMenu(player, tx, tz) {
    const tile = getTile(tx, tz);
    if (!tile) { await openMainMenu(player); return; }

    const body = [tr(`(${tx}, ${tz}) に設置する施設を選んでください。`, `Choose a facility to build at (${tx}, ${tz}).`), tr("§7設置には帰属都市の労働者の行動回数を1消費します。", "§7Building uses 1 worker action from the owning city.")];
    const items = [];

    for (const id of getFacilityIds()) {
        const def = getFacilityDef(id);
        const check = canInstallFacility(tile, id, player.id, player);
        if (!check.ok) {
            if (def.requiresTechnology && !hasCompletedProgress(player, "technology", def.requiresTechnology)) {
                const techDef = getDefinition("technology", def.requiresTechnology);
                body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 技術【${techDef?.label ?? def.requiresTechnology}】が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires the technology [${techDef?.label ?? def.requiresTechnology}]`));
            } else if (def.requiresCivic && !hasCompletedProgress(player, "civic", def.requiresCivic)) {
                const civicDef = getDefinition("civic", def.requiresCivic);
                body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 社会制度【${civicDef?.label ?? def.requiresCivic}】が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires the civic [${civicDef?.label ?? def.requiresCivic}]`));
            } else if (def.requiresResource) {
                body.push(`§7${def.icon} ${def.label}: ${check.message}`);
            }
            continue;
        }
        items.push({ text: `${def.icon} ${def.label}`, action: id });
    }

    if (items.length === 0) body.push(tr("§7現在設置できる施設がありません。", "§7No facilities can be built right now."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Facility] 施設を設置", "[Facility] Build Facility"),
        body.join("\n"),
        items,
        async (facilityId) => {
            (await import("./commands.js")).cmdInstallFacility(player, facilityId);
        },
        async () => { await openMainMenu(player); },
    );
}

/**
 * 🏛️ 区域の配置(建設開始)メニュー。都市の生産力を複数ターンかけて使う
 * (施設と違い、その場では完成しない)。
 */
async function openDistrictStartMenu(player, tx, tz) {
    const tile = getTile(tx, tz);
    if (!tile) { await openMainMenu(player); return; }

    // 💡 帰属先都市を探す(既に建設中の区域が無いかの判定に必要)
    const allTiles = getTiles();
    const cityKey = resolveOwningCityKey(tx, tz, tile, player.id, allTiles);
    const city = cityKey ? allTiles[cityKey]?.city : null;

    const body = [tr(`(${tx}, ${tz}) に建設する区域を選んでください。`, `Choose a district to build at (${tx}, ${tz}).`), tr("§7建設には帰属都市の生産力を複数ターンかけて使います。", "§7Construction uses the owning city's production over several turns.")];
    if (city?.districtConstruction) {
        const def = getDistrictConstructionDef(city.districtConstruction);
        body.push(tr(`§7(帰属都市は既に【${def?.label ?? city.districtConstruction.id}】を建設中のため、新しい区域は開始できません)`, `§7(The owning city is already building [${def?.label ?? city.districtConstruction.id}], so a new district cannot be started)`));
    }
    const items = [];

    for (const id of getDistrictIds()) {
        const def = getDistrictDef(id);
        const check = canStartDistrict(tile, id, player.id, city, player, allTiles, cityKey);
        if (!check.ok) {
            if (def.requiresTechnology && !hasCompletedProgress(player, "technology", def.requiresTechnology)) {
                const techDef = getDefinition("technology", def.requiresTechnology);
                body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 技術【${techDef?.label ?? def.requiresTechnology}】が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires the technology [${techDef?.label ?? def.requiresTechnology}]`));
            } else if (def.requiresCivic && !hasCompletedProgress(player, "civic", def.requiresCivic)) {
                const civicDef = getDefinition("civic", def.requiresCivic);
                body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 社会制度【${civicDef?.label ?? def.requiresCivic}】が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires the civic [${civicDef?.label ?? def.requiresCivic}]`));
            } else if (cityKey && hasCityDistrict(cityKey, id, allTiles)) {
                body.push(tr(`§7[Built] ${def.icon} ${def.label}: 帰属都市に既に存在します(1都市につき1つまで)`, `§7[Built] ${def.icon} ${def.label}: Already exists in the owning city (one per city)`));
            }
            continue;
        }
        items.push({ text: tr(`${def.icon} ${def.label} (コスト:${def.cost})`, `${def.icon} ${def.label} (Cost: ${def.cost})`), action: id });
    }

    if (items.length === 0) body.push(tr("§7現在建設できる区域がありません。", "§7No districts can be built right now."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[District] 区域を配置", "[District] Place District"),
        body.join("\n"),
        items,
        async (districtId) => {
            (await import("./commands.js")).cmdStartDistrict(player, districtId);
        },
        async () => { await openMainMenu(player); },
    );
}

/**
 * 💡 新機能: ミサイル発射先の座標(マス座標 tx, tz)を入力するフォーム
 */
async function openMissileLaunchMenu(player, tx, tz) {
    const tile = getTile(tx, tz);
    if (!tile || !tile.city) return;

    if (!tile.city.missiles || tile.city.missiles <= 0) {
        sendLocalized(player, tr("§c[Missile] 発射可能なミサイルがありません。", "§c[Missile] No missiles available to launch."));
        return;
    }

    const config = getMapConfig();
    const form = new ModalFormData()
        .title(tr("[Missile] ミサイル発射 - 目標マス座標", "[Missile] Launch Missile - Target Tile"))
        .textField(tr(`目標マスのX座標 (0〜${config.width - 1})`, `Target tile X (0-${config.width - 1})`), tr("例: 5", "e.g. 5"), { defaultValue: "" })
        .textField(tr(`目標マスのZ座標 (0〜${config.height - 1})`, `Target tile Z (0-${config.height - 1})`), tr("例: 5", "e.g. 5"), { defaultValue: "" });

    const res = await form.show(getRealPlayer(player));
    if (res.canceled) { await openMainMenu(player); return; }

    const targetTx = parseInt(res.formValues[0], 10);
    const targetTz = parseInt(res.formValues[1], 10);

    if (isNaN(targetTx) || isNaN(targetTz)) {
        sendLocalized(player, tr("§c座標は数値で入力してください。", "§cPlease enter numbers for the coordinates."));
        return;
    }

    (await import("./commands.js")).cmdLaunchMissile(player, targetTx, targetTz);
}

/**
 * 偉人を招聘するメニュー(新要素)。3種別(科学/文化/信仰)の現在の偉人ポイントを表示し、
 * 閾値に達している種別だけをボタンとして選べる(未達の種別はそもそも選んでも失敗するだけ
 * なので、押せるボタン自体を出さない)。
 */
async function openGreatPersonMenu(player) {
    const points = getGreatPersonPoints(player);
    // 💡 招聘時の実際のボーナス量(commands.jsのGREAT_PERSON_EFFECTS)からラベルを組み立てる。
    //    以前はボーナス量("250"/"50")をここに直書きしていたため、commands.js側の値を変えると
    //    表示だけ古いまま取り残される事故があった。
    const { GREAT_PERSON_LABELS, GREAT_PERSON_EFFECTS } = await import("./commands.js");
    const civicAsScience = Math.floor(GREAT_PERSON_EFFECTS.civic.points * CULTURE_TO_SCIENCE_SHARE);
    const labels = {
        science: tr(`${GREAT_PERSON_LABELS.science}(技術ポイント+${GREAT_PERSON_EFFECTS.science.points})`, `${GREAT_PERSON_LABELS.science} (Tech points +${GREAT_PERSON_EFFECTS.science.points})`),
        civic: hasCompletedAll(player, "civic")
            ? tr(`${GREAT_PERSON_LABELS.civic}(技術ポイント+${civicAsScience})`, `${GREAT_PERSON_LABELS.civic} (Tech points +${civicAsScience})`)
            : tr(`${GREAT_PERSON_LABELS.civic}(社会制度ポイント+${GREAT_PERSON_EFFECTS.civic.points})`, `${GREAT_PERSON_LABELS.civic} (Civic points +${GREAT_PERSON_EFFECTS.civic.points})`),
        faith: tr(`${GREAT_PERSON_LABELS.faith}(自国の全都市の信仰力備蓄+${GREAT_PERSON_EFFECTS.faith.faithBonus})`, `${GREAT_PERSON_LABELS.faith} (Faith stored in all your cities +${GREAT_PERSON_EFFECTS.faith.faithBonus})`),
    };
    const greatPersonGain = {
        science: tr(`技術ポイント+${GREAT_PERSON_EFFECTS.science.points}`, `Tech pts +${GREAT_PERSON_EFFECTS.science.points}`),
        civic: hasCompletedAll(player, "civic") ? tr(`技術ポイント+${civicAsScience}`, `Tech pts +${civicAsScience}`) : tr(`制度ポイント+${GREAT_PERSON_EFFECTS.civic.points}`, `Civic pts +${GREAT_PERSON_EFFECTS.civic.points}`),
        faith: tr(`全都市の信仰+${GREAT_PERSON_EFFECTS.faith.faithBonus}`, `City faith +${GREAT_PERSON_EFFECTS.faith.faithBonus}`),
    };
    const body = [
        tr(`§a科学: ${Math.floor(points.science)}/${GREAT_PERSON_THRESHOLD}`, `§aScience: ${Math.floor(points.science)}/${GREAT_PERSON_THRESHOLD}`),
        tr(`§d文化: ${Math.floor(points.civic)}/${GREAT_PERSON_THRESHOLD}`, `§dCulture: ${Math.floor(points.civic)}/${GREAT_PERSON_THRESHOLD}`),
        tr(`§e信仰: ${Math.floor(points.faith)}/${GREAT_PERSON_THRESHOLD}`, `§eFaith: ${Math.floor(points.faith)}/${GREAT_PERSON_THRESHOLD}`),
    ].join("\n");
    const items = Object.keys(labels)
        .filter((type) => (points[type] ?? 0) >= GREAT_PERSON_THRESHOLD)
        .map((type) => ({ text: tr(`§b[Great] ${labels[type]}を招聘する`, `§b[Great] Recruit a ${labels[type]}`), action: type, cell: { name: GREAT_PERSON_LABELS[type], sub: greatPersonGain[type] } }));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Great] 偉人を招聘する", "[Great] Recruit a Great Person"),
        body,
        items,
        async (action) => {
            (await import("./commands.js")).cmdRecruitGreatPerson(player, action);
            await openMainMenu(player);
        },
        async () => { await openMainMenu(player); },
    );
}

/** 研究ツリー／社会制度ツリーの共通選択画面。 */
export async function openProgressMenu(player, kind, onBack = () => openMainMenu(player)) {
    const state = getProgressState(player, kind);
    const defs = getDefinitions(kind);
    const activeDef = state.activeId ? defs[state.activeId] : null;
    const body = [];

    if (activeDef) {
        body.push(tr(`§e進行中: ${activeDef.label} (${state.progress}/${activeDef.cost} ${getPointsLabel(kind)})`, `§eIn progress: ${activeDef.label} (${state.progress}/${activeDef.cost} ${getPointsLabel(kind)})`));
    } else if (kind === "civic" && hasCompletedAll(player, "civic")) {
        body.push(tr("§a社会制度はすべて取得済みです。文化力の半分を科学力に回しています。", "§aAll civics acquired. Half of your culture is converted into science."));
    } else {
        body.push(tr(`§7進行中の${getKindLabel(kind)}はありません。繰越${getPointsLabel(kind)}: ${state.carry}`, `§7No ${getKindLabel(kind)} in progress. Carried-over ${getPointsLabel(kind)}: ${state.carry}`));
    }
    body.push(tr("§7効果は取得完了時から適用されます。", "§7Effects apply once acquired."));

    const buttons = [];
    for (const id of Object.keys(defs)) {
        const def = defs[id];
        const effectText = def.effect ? ` - ${def.effect}` : "";
        // 💡 前提条件・ロック中に不足している項目名を、IDのままではなく表示名で出す
        //    (前提条件・効果がメニューから見えないという問題への対応)。
        const prereqLabels = (def.prerequisites ?? []).map(pid => defs[pid]?.label ?? pid);

        if (state.completed.includes(id)) {
            buttons.push({ text: tr(`§a[Done] ${def.label} (取得済み)${effectText}`, `§a[Done] ${def.label} (acquired)${effectText}`), action: null });
        } else if (state.activeId === id) {
            buttons.push({ text: `§e[Pending] ${def.label} (${state.progress}/${def.cost})${effectText}`, action: null });
        } else {
            const missingLabels = (def.prerequisites ?? [])
                .filter(prerequisite => !state.completed.includes(prerequisite))
                .map(pid => defs[pid]?.label ?? pid);
            const locked = missingLabels.length > 0;
            const prereqText = prereqLabels.length > 0 ? tr(` (前提: ${prereqLabels.join("・")})`, ` (Requires: ${prereqLabels.join(", ")})`) : "";
            buttons.push({
                text: locked
                    ? tr(`§8[Locked] ${def.label} (要: ${missingLabels.join("・")})${effectText}`, `§8[Locked] ${def.label} (Needs: ${missingLabels.join(", ")})${effectText}`)
                    : tr(`§f${def.label} (必要${getPointsLabel(kind)}: ${def.cost})${prereqText}${effectText}`, `§f${def.label} (Required ${getPointsLabel(kind)}: ${def.cost})${prereqText}${effectText}`),
                action: locked ? null : id,
            });
        }
    }

    buttons.push({ text: tr("戻る", "Back"), action: "back" });

    const form = new ActionFormData().title(tr(`${getKindLabel(kind)}ツリー`, `${getKindLabel(kind)} Tree`)).body(body.join("\n"));
    for (const button of buttons) form.button(button.text);
    const result = await form.show(getRealPlayer(player));
    if (result.canceled || result.selection === undefined) return;

    const action = buttons[result.selection]?.action;
    if (action === "back") {
        await onBack();
    } else if (action) {
        (await import("./commands.js")).cmdStartProgress(player, kind, action);
    }
}

/**
 * ゲームに参加済み(turn.playerOrder に含まれる)国家の、外交データ読み書き用ハンドル一覧を取得する。
 * 💡 まだ「!civ join / ゲームに参加する」をしていないプレイヤーは、ワールドに入っているだけでは
 *    外交の対象に含めない(不可侵条約・同盟をゲーム未参加者と締結できてしまう不具合の修正)。
 * 💡 オフラインの実プレイヤーは外交データを読み書きできないため、一覧からは除外される
 *    (civs.js の getCivStorageHandle の制約による)。
 */
function getJoinedCivHandles(excludeId) {
    const turn = getTurnState();
    const ids = Array.isArray(turn?.playerOrder) ? turn.playerOrder : [];
    const handles = [];
    for (const id of ids) {
        if (id === excludeId) continue;
        const handle = getCivStorageHandle(id);
        if (handle) handles.push(handle);
    }
    return handles;
}

/**
 * 🌐 外交メインメニュー
 */
export function openDiplomacyMenu(player, allCivs) {
    const realPlayer = getRealPlayer(player);
    if (getMenuStyle(realPlayer) === HOME_MENU_STYLE) return openDiplomacyPicker(player);
    const myCiv = player;
    const requests = getRequestsFor(myCiv);

    // 💡 allCivs が渡されなかった場合は、実際にゲームへ参加済みの国家だけを対象にする。
    //    (ワールドに入っているだけの未参加プレイヤーは対象に含めない)
    const civList = Array.isArray(allCivs) && allCivs.length > 0
        ? allCivs
        : getJoinedCivHandles(myCiv.id);

    const form = new ActionFormData()
        .title(tr("[Diplomacy] 外交メニュー", "[Diplomacy] Diplomacy Menu"))
        .body(tr(`自国: ${myCiv.name}\n届いている外交提案: ${requests.length} 件`, `Your civ: ${myCiv.name}\nIncoming proposals: ${requests.length}`));

    // 1. 届いた提案の確認ボタン
    if (requests.length > 0) {
        form.button(tr(`[Request] 届いた提案を確認する (${requests.length}件)`, `[Request] Review incoming proposals (${requests.length})`));
    } else {
        form.button(tr("[Request] 届いた提案はありません (0)", "[Request] No incoming proposals (0)"));
    }

    // 2. 自分以外の他国一覧ボタン
    const otherCivs = civList.filter(c => c && c.id !== myCiv.id);
    otherCivs.forEach(civ => {
        const rel = getRelation(myCiv, civ.id);
        let statusTag = tr("【関係なし】", "[No relationship]");
        if (rel === "pact") statusTag = tr("【[Pact] 不可侵条約】", "[[Pact] Non-Aggression Pact]");
        if (rel === "alliance") statusTag = tr("【[Alliance] 同盟】", "[[Alliance] Alliance]");
        if (rel === "war") statusTag = tr("§4【[War] 戦争中】§r", "§4[[War] At war]§r");

        form.button(`${civ.name}\n${statusTag}`);
    });

    form.button(tr("戻る", "Back"));

    return form.show(realPlayer).then(res => {
        if (res.canceled || res.selection === undefined) return;

        if (res.selection === 0) {
            return openIncomingRequestsMenu(player, civList);
        } else if (res.selection > otherCivs.length) {
            return openMainMenu(player);
        } else {
            const targetCiv = otherCivs[res.selection - 1];
            return openCivDiplomacyDetail(player, targetCiv, civList);
        }
    });
}

/** 新しいメニュー(§18)の外交。提案と国を1画面に並べ、何かしたあとは結果を添えて同じ画面に戻る。 */
async function openDiplomacyPicker(player) {
    let note = "";
    while (true) {
        const civs = getJoinedCivHandles(player.id);
        const picked = await showDiplomacyPicker(player, civs, note);
        note = "";
        if (!picked) return;
        if (picked === "homeback") return openMainMenu(player);
        if (picked.startsWith(PICK_REQUEST_PREFIX)) {
            const request = getRequestsFor(player).find((r) => `${r.id}` === picked.slice(PICK_REQUEST_PREFIX.length));
            if (request) {
                const answer = await answerRequest(player, request, civs);
                if (answer === undefined) return;
                note = answer ?? "";
            }
            continue;
        }
        const target = civs.find((c) => c.id === picked.slice(PICK_CIV_PREFIX.length));
        if (!target) continue;
        // やめたときは、国の一覧ではなく、同じ国の画面に戻る。
        while (true) {
            const action = await showCivPicker(player, target, describeCivDiplomacy(player, target));
            if (!action) return;
            if (action === "homeback") break;
            const done = await runCivDiplomacyAction(player, target, action);
            if (done === undefined) continue;
            note = done;
            break;
        }
    }
}

/**
 * 📩 届いた提案の確認・承認・拒否UI
 */
function openIncomingRequestsMenu(player, allCivs) {
    const realPlayer = getRealPlayer(player);
    const myCiv = player;
    const requests = getRequestsFor(myCiv);

    if (requests.length === 0) {
        sendLocalized(player, tr("§7届いている外交提案はありません。", "§7There are no incoming diplomatic proposals."));
        return openDiplomacyMenu(player, allCivs);
    }

    const form = new ActionFormData()
        .title(tr("[Request] 届いた外交提案", "[Request] Incoming Proposals"))
        .body(tr("対応する提案を選択してください。", "Choose a proposal to respond to."));

    requests.forEach(r => {
        const typeLabel = getRelationTypeLabel(r.type);
        form.button(tr(`【${r.fromName}】からの${typeLabel}の提案`, `${typeLabel} proposal from [${r.fromName}]`));
    });

    form.button(tr("戻る", "Back"));

    return form.show(realPlayer).then(async res => {
        if (res.canceled || res.selection === undefined) return;
        if (res.selection >= requests.length) return openDiplomacyMenu(player, allCivs);
        const answer = await answerRequest(player, requests[res.selection], allCivs);
        if (answer === null) return openIncomingRequestsMenu(player, allCivs);
    });
}

/** 届いた提案1件を承認するか拒否するか選んでもらう。結果の文章を返す(「戻る」は null、選ばずに閉じたら undefined)。 */
async function answerRequest(player, selectedReq, allCivs) {
    const typeLabel = getRelationTypeLabel(selectedReq.type);
    // 💡 2択の確認画面(MessageFormData)には「戻る」を置けないので、小さなメニューで出す。
    const answer = await chooseAction(
        player,
        tr(`提案の確認: ${selectedReq.fromName}`, `Review Proposal: ${selectedReq.fromName}`),
        tr(`【${selectedReq.fromName}】から【${typeLabel}】の提案が届いています。\n承認しますか？`, `[${selectedReq.fromName}] has proposed a [${typeLabel}].\nAccept it?`),
        [
            { text: tr("§a承認する", "§aAccept"), action: "accept" },
            { text: tr("§c拒否する", "§cDecline"), action: "reject" },
            { text: tr("戻る", "Back"), action: null },
        ],
    );
    if (!answer) return answer;

    const fromCiv = allCivs.find(c => c.id === selectedReq.fromId) ?? getCivStorageHandle(selectedReq.fromId) ?? { id: selectedReq.fromId };
    const result = answer === "accept" ? acceptRequest(player, fromCiv, selectedReq.id) : rejectRequest(player, selectedReq.id);
    sendLocalized(player, result.message);
    return result.message;
}

/** 相手国との関係の説明と、今できることを組み立てる(元の画面と新しい画面の両方で使う)。 */
function describeCivDiplomacy(player, targetCiv) {
    const myCiv = player;
    const currentRel = getRelation(myCiv, targetCiv.id);

    // 💡 不可侵条約には「使節団」、同盟には「外交」civicの取得が必要。
    //    さらに、試合の設定(§18参照)で不可侵条約・同盟そのものが無効化されている場合は
    //    civic条件を満たしていても提案できない。
    const diplomacyEnabled = getMatchSettings().diplomacyEnabled;
    const canProposePact = diplomacyEnabled && hasCompletedProgress(player, "civic", "emissaries");
    const canProposeAlliance = diplomacyEnabled && hasCompletedProgress(player, "civic", "diplomacy");
    const peaceEnabled = getMatchSettings().peaceEnabled;

    let relText = tr("関係なし", "No relationship");
    if (currentRel === "pact") relText = tr("不可侵条約 締結中", "Non-Aggression Pact in effect");
    if (currentRel === "alliance") relText = tr("同盟 締結中", "Alliance in effect");
    if (currentRel === "war") relText = tr("§4戦争中§r", "§4At war§r");

    const body = [];
    const truceRemaining = getTruceRemaining(myCiv, targetCiv.id);
    if (truceRemaining > 0) {
        body.push(tr(`§e停戦中: あと${truceRemaining}ターンは宣戦布告できません`, `§eTruce: war cannot be declared for ${truceRemaining} more turn(s)`));
    }
    if (diplomacyEnabled) {
        body.push(tr(`§7同盟している国: ${getActiveAllianceCount(myCiv)}/${getAllianceLimit()}`, `§7Alliances: ${getActiveAllianceCount(myCiv)}/${getAllianceLimit()}`));
    }
    if (currentRel === "none") {
        body.push(tr("§7※「関係なし」の相手の領土にはユニットが入れません。攻撃や占領にも宣戦布告が必要です。", "§7* Units cannot enter the territory of a civ you have no relationship with. Attacking and capturing cities also require a declaration of war."));
    }
    if (!diplomacyEnabled) {
        body.push(tr("§7※この試合では不可侵条約・同盟が無効に設定されています(新規提案不可)", "§7* Non-aggression pacts and alliances are disabled in this match (no new proposals)"));
    } else {
        if (!canProposePact) body.push(tr("§7※不可侵条約の提案には社会制度「使節団」の取得が必要です", "§7* Proposing a non-aggression pact requires the civic \"Emissaries\""));
        if (!canProposeAlliance) body.push(tr("§7※同盟の提案には社会制度「外交」の取得が必要です", "§7* Proposing an alliance requires the civic \"Diplomacy\""));
    }
    if (currentRel === "war" && !peaceEnabled) {
        body.push(tr("§7※この試合では講和(戦争状態の解消)が無効に設定されています", "§7* Peace (ending wars) is disabled in this match"));
    }

    const buttons = [];
    if (currentRel === "none") {
        if (canProposePact) buttons.push({ text: tr("[Pact] 不可侵条約を提案する", "[Pact] Propose a non-aggression pact"), action: "proposePact" });
        if (canProposeAlliance) buttons.push({ text: tr("[Alliance] 同盟を提案する", "[Alliance] Propose an alliance"), action: "proposeAlliance" });
    } else if (currentRel === "pact") {
        if (canProposeAlliance) buttons.push({ text: tr("[Alliance] 同盟を提案する", "[Alliance] Propose an alliance"), action: "proposeAlliance" });
        buttons.push({ text: tr("[Break] 不可侵条約を破棄する", "[Break] Break the non-aggression pact"), action: "break" });
    } else if (currentRel === "alliance") {
        buttons.push({ text: tr("[Break] 同盟を解消する", "[Break] End the alliance"), action: "break" });
    }
    if (currentRel === "war") {
        if (peaceEnabled) buttons.push({ text: tr("§a[Peace] 講和を提案する(相手の承諾が必要)", "§a[Peace] Propose peace (requires their consent)"), action: "proposePeace" });
    } else if (truceRemaining === 0) {
        buttons.push({ text: tr("§4[War] 宣戦布告する", "§4[War] Declare war"), action: "declareWar" });
    }
    // 💡 §23参照。関係の種類を問わず(戦争中でも)一方的に贈与できる、相手の承諾を要さない取引。
    buttons.push({ text: tr("§6[Gold] ゴールドを贈る", "§6[Gold] Send gold"), action: "giftgold" });
    return { relText, notes: body, buttons };
}

/**
 * 🏳️ 個別国家との外交詳細UI（提案・解消）
 */
function openCivDiplomacyDetail(player, targetCiv, allCivs) {
    const realPlayer = getRealPlayer(player);
    const { relText, notes, buttons } = describeCivDiplomacy(player, targetCiv);
    const body = [tr(`対象国: ${targetCiv.name}`, `Target civ: ${targetCiv.name}`), tr(`現在の関係: ${relText}`, `Current relationship: ${relText}`), ...notes];

    const form = new ActionFormData()
        .title(tr(`外交: ${targetCiv.name}`, `Diplomacy: ${targetCiv.name}`))
        .body(body.join("\n"));
    for (const btn of buttons) form.button(btn.text);

    form.button(tr("戻る", "Back"));

    return form.show(realPlayer).then(async res => {
        if (res.canceled || res.selection === undefined) return;
        if (res.selection >= buttons.length) return openDiplomacyMenu(player, allCivs);
        const done = await runCivDiplomacyAction(player, targetCiv, buttons[res.selection].action);
        if (done === undefined) return openCivDiplomacyDetail(player, targetCiv, allCivs);
    });
}

/** 相手国の画面で選ばれたことを行う。結果の文章を返す(やめたとき・できなかったときは undefined で、同じ国の画面に戻る)。 */
async function runCivDiplomacyAction(player, targetCiv, action) {
    switch (action) {
        case "proposePact": return sendDiplomaticProposal(player, targetCiv, "pact");
        case "proposeAlliance": return sendDiplomaticProposal(player, targetCiv, "alliance");
        case "proposePeace": return sendDiplomaticProposal(player, targetCiv, "peace");
        case "break": return confirmBreakRelation(player, targetCiv);
        case "declareWar": return confirmDeclareWar(player, targetCiv);
        case "giftgold": return promptGiftGold(player, targetCiv);
    }
}

/** 提案の送信処理。不可侵条約は「使節団」、同盟は「外交」civicの取得を条件とする。 */
function sendDiplomaticProposal(player, targetCiv, type) {
    if (type === "pact" && !hasCompletedProgress(player, "civic", "emissaries")) {
        sendLocalized(player, tr("§c不可侵条約を提案するには社会制度「使節団」の取得が必要です。", "§cProposing a non-aggression pact requires the civic \"Emissaries\"."));
        return;
    }
    if (type === "alliance" && !hasCompletedProgress(player, "civic", "diplomacy")) {
        sendLocalized(player, tr("§c同盟を提案するには社会制度「外交」の取得が必要です。", "§cProposing an alliance requires the civic \"Diplomacy\"."));
        return;
    }
    const res = sendRequest(player, targetCiv, type);
    sendLocalized(player, res.message);
    return res.message;
}

/** 不可侵条約・同盟の解消・破棄の確認ダイアログ(相手の承諾は不要、即座に反映される)。 */
function confirmBreakRelation(player, targetCiv) {
    const realPlayer = getRealPlayer(player);
    const currentRel = getRelation(player, targetCiv.id);
    const typeLabel = getRelationTypeLabel(currentRel);

    return new MessageFormData()
        .title(tr(`確認: ${typeLabel}の解消`, `Confirm: End ${typeLabel}`))
        .body(tr(`本当に【${targetCiv.name}】との【${typeLabel}】を解消・破棄しますか？\nこの操作は即座に反映されます。`, `Really end the [${typeLabel}] with [${targetCiv.name}]?\nThis takes effect immediately.`))
        .button1(tr("キャンセル", "Cancel"))
        .button2(tr("解消・破棄する", "End it"))
        .show(realPlayer)
        .then(res => {
            if (res.selection === 1) {
                const result = breakRelation(player, targetCiv);
                sendLocalized(player, result.message);
                return result.message;
            }
        });
}

/** 宣戦布告の確認ダイアログ。宣戦布告は相手の承諾を必要とせず、確認後に即座に成立する。 */
function confirmDeclareWar(player, targetCiv) {
    const realPlayer = getRealPlayer(player);

    return new MessageFormData()
        .title(tr(`確認: 宣戦布告`, `Confirm: Declare War`))
        .body(tr(`本当に【${targetCiv.name}】に宣戦布告しますか？\n結んでいる不可侵条約・同盟があれば同時に破棄されます。\nこの操作は相手の承諾を必要とせず、即座に成立します。`, `Really declare war on [${targetCiv.name}]?\nAny non-aggression pact or alliance with them will be broken at the same time.\nThis does not need their consent and takes effect immediately.`))
        .button1(tr("キャンセル", "Cancel"))
        .button2(tr("宣戦布告する", "Declare war"))
        .show(realPlayer)
        .then(res => {
            if (res.selection === 1) {
                const result = declareWar(player, targetCiv);
                if (result.ok) broadcast(result.message);
                else sendLocalized(player, result.message);
                return result.message;
            }
        });
}

/**
 * 💡 §23参照。他国家へのゴールドの贈与。相手の承諾を要さない一方的な取引で、金額をModalFormで
 *    入力させてから commands.js の cmdGiftGold を呼ぶ(関係の種類・戦争中かどうかを問わず可能)。
 */
async function promptGiftGold(player, targetCiv) {
    const realPlayer = getRealPlayer(player);
    const gold = player.getDynamicProperty("strategic_gold") ?? 0;
    const modal = new ModalFormData()
        .title(tr(`[Gold] ${targetCiv.name} へゴールドを贈る`, `[Gold] Send Gold to ${targetCiv.name}`))
        .textField(tr(`金額 (保有: ${gold})`, `Amount (you have: ${gold})`), tr("例: 50", "e.g. 50"), { defaultValue: "50" });
    const res = await modal.show(realPlayer);
    if (res.canceled) return;
    const [amountStr] = res.formValues;
    (await import("./commands.js")).cmdGiftGold(player, targetCiv.id, amountStr);
    return "";
}

/** 1ページあたりの選択肢の最大数。ボタンが多すぎるとフォームを開く際に重くなる(数秒固まる)ため制限する。 */
const MENU_PAGE_SIZE = 10;

/**
 * 選択肢の数が多くなりうるメニューを表示する汎用ヘルパー。新しいメニュー(§18)を使っている人には専用の画面で、
 * それ以外の人には showPaginatedForm で出す。引数は同じで、items に cell: {name, sub} や icon を付けると専用の画面で使われる。
 */
async function showPaginatedMenu(realPlayer, title, bodyText, items, onSelect, onBack) {
    if (getMenuStyle(realPlayer) !== HOME_MENU_STYLE) return showPaginatedForm(realPlayer, title, bodyText, items, onSelect, onBack);
    const picked = await showListPicker(realPlayer, title, bodyText, items);
    if (picked === "homeback") await onBack();
    else if (picked) await onSelect(picked.item.action);
}

/**
 * 小さなメニューを出し、選ばれたボタンのactionを返す(「戻る」は null、閉じたら undefined)。
 */
async function chooseAction(player, title, bodyText, buttons) {
    const realPlayer = getRealPlayer(player);
    if (getMenuStyle(realPlayer) === HOME_MENU_STYLE) {
        const picked = await showListPicker(realPlayer, title, bodyText, buttons.filter((b) => b.action !== null));
        return picked === "homeback" ? null : picked?.item.action;
    }
    const form = new ActionFormData().title(title).body(bodyText);
    for (const btn of buttons) form.button(btn.text);
    const result = await form.show(realPlayer);
    return result.canceled || result.selection === undefined ? undefined : buttons[result.selection]?.action;
}

/**
 * 選択肢を普通のフォームで、ページに分けて表示する。
 * 1画面あたりのボタン数を MENU_PAGE_SIZE 件までに抑えることで、フォームを開く際の
 * 重さ・数秒間の固まりを軽減する。
 * @param {any} realPlayer .show() に渡す実プレイヤー本体
 * @param {string} title フォームのタイトル
 * @param {string} bodyText フォーム本文(ページ情報は自動で末尾に付与される)
 * @param {{text: string, action: any}[]} items 選択肢の一覧(ページ分割される対象)
 * @param {(action: any) => (void|Promise<void>)} onSelect 項目が選ばれた時の処理
 * @param {() => (void|Promise<void>)} onBack 「戻る」が選ばれた時の処理
 * @param {number} [page] 表示するページ番号(0始まり)
 */
async function showPaginatedForm(realPlayer, title, bodyText, items, onSelect, onBack, page = 0) {
    const totalPages = Math.max(1, Math.ceil(items.length / MENU_PAGE_SIZE));
    const currentPage = Math.max(0, Math.min(page, totalPages - 1));
    const start = currentPage * MENU_PAGE_SIZE;
    const pageItems = items.slice(start, start + MENU_PAGE_SIZE);

    const buttons = pageItems.map(item => ({ kind: "item", text: item.text, action: item.action }));
    if (currentPage > 0) buttons.push({ kind: "prev", text: tr("§b< 前のページ", "§b< Previous page") });
    if (currentPage < totalPages - 1) buttons.push({ kind: "next", text: tr("§b次のページ >", "§bNext page >") });
    buttons.push({ kind: "back", text: tr("戻る", "Back") });

    const pageInfo = totalPages > 1 ? tr(`\n§7(${currentPage + 1}/${totalPages}ページ, 全${items.length}件)`, `\n§7(Page ${currentPage + 1}/${totalPages}, ${items.length} items)`) : "";
    const form = new ActionFormData().title(title).body(`${bodyText}${pageInfo}`);
    for (const btn of buttons) form.button(btn.text);

    const result = await form.show(realPlayer);
    if (result.canceled || result.selection === undefined) return;

    const selected = buttons[result.selection];
    if (selected.kind === "item") {
        await onSelect(selected.action);
    } else if (selected.kind === "next") {
        await showPaginatedForm(realPlayer, title, bodyText, items, onSelect, onBack, currentPage + 1);
    } else if (selected.kind === "prev") {
        await showPaginatedForm(realPlayer, title, bodyText, items, onSelect, onBack, currentPage - 1);
    } else {
        await onBack();
    }
}

/**
 * プレイヤー個人の設定(UNIT_ACTION_UI_STYLE_KEY、メインメニューの「ユニット操作を〜に
 * 切り替える」で変更可能)に応じて、文字リスト版(listFn)かモニター風グリッド版(monitorFn)の
 * どちらを開くかへ振り分ける共通の窓口。戦闘/宗教/航空ユニットの各メニュー関数は
 * どれもこの振り分けをそのまま使うだけなので、呼び出し元は設定を意識する必要が無い。
 * extraArgsは航空ユニットのunitIndexなど、(player, fromTx, fromTz)だけでは特定できない
 * 追加引数をそのままlistFn/monitorFnへ横流しするためのもの。
 */
async function dispatchByUnitActionStyle(player, fromTx, fromTz, listFn, monitorFn, ...extraArgs) {
    const style = getUnitActionUiStyle(getRealPlayer(player));
    if (style === "monitor") await monitorFn(player, fromTx, fromTz, ...extraArgs);
    else await listFn(player, fromTx, fromTz, ...extraArgs);
}

/** 現在位置の戦闘ユニットが移動できるマスを一覧表示する(§7 moveunitアクション、自分の戦闘ユニット一覧からの「移動」)。 */
async function openCombatUnitMoveMenu(player, fromTx, fromTz, onBack = () => openMainMenu(player)) {
    await dispatchByUnitActionStyle(player, fromTx, fromTz, openCombatUnitMoveMenuList, openCombatUnitMoveMenuMonitor, onBack);
}

/** 移動先の候補に添える都市の説明。人口と住宅上限は、都市の詳細を見られる国(自国・協定相手)の都市だけに出す(§18)。 */
function formatMoveDestinationCity(player, tile) {
    const city = tile.city;
    if (!city) return "";
    if (tile.ownerId !== player.id && !hasDiplomaticAgreement(player.id, tile.ownerId)) return tr(` | 都市: ${city.name}`, ` | City: ${city.name}`);
    return tr(` | 都市: ${city.name} (人口:${city.population}/${city.housing})`, ` | City: ${city.name} (Pop:${city.population}/${city.housing})`);
}

/** 現在位置の戦闘ユニットが移動できるマスを一覧表示する(文字リスト版)。 */
async function openCombatUnitMoveMenuList(player, fromTx, fromTz, onBack) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.combatUnit;
    if (!unit || unit.ownerId !== player.id) return;

    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    const items = [];
    const body = [tr(`${unit.label ?? "戦闘ユニット"}  HP: ${unit.hp ?? 0}/${unit.maxHp ?? 100}  戦闘力: ${getEffectiveCombatStrength(unit)}(基本${unit.combatStrength ?? 0})`, `${unit.label ?? "Combat unit"}  HP: ${unit.hp ?? 0}/${unit.maxHp ?? 100}  Strength: ${getEffectiveCombatStrength(unit)} (base ${unit.combatStrength ?? 0})`), tr(`残り移動力: ${remaining}`, `Movement left: ${remaining}`)];
    const config = getMapConfig();
    const tiles = getTiles();
    const reachable = remaining > 0 && config ? getReachablePositions(unit, fromTx, fromTz, tiles, config, remaining) : new Map();

    // 💡 新機能: プレイヤーが今実際に立っているマスへワンタップで移動できる特別な選択肢。
    //    移動先の候補を毎回一覧からスクロールして探さなくても、目的地まで歩いてメニューを
    //    開くだけで移動できる(cmdClaim/cmdSettleと同じ「足元を対象にする」操作感)。
    if (remaining > 0 && config) {
        const { tx: standTx, tz: standTz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
        if ((standTx !== fromTx || standTz !== fromTz) && reachable.has(`${standTx},${standTz}`)) {
            const standTile = tiles[`${standTx},${standTz}`];
            const cityText = standTile.city ? tr(` | 都市: ${standTile.city.name}`, ` | City: ${standTile.city.name}`) : "";
            items.push({ text: tr(`§a[Here] 今いる場所へ移動 (${standTx}, ${standTz})${cityText}`, `§a[Here] Move to where you are standing (${standTx}, ${standTz})${cityText}`), action: { tx: standTx, tz: standTz } });
        }
    }

    if (remaining > 0 && config) {
        const destinations = [...reachable.keys()].map(key => {
            const [tx, tz] = key.split(",").map(Number);
            return { tx, tz };
        }).sort((a, b) => (a.tz - b.tz) || (a.tx - b.tx));
        for (const { tx, tz } of destinations) {
            const tile = tiles[`${tx},${tz}`];
            const cityText = formatMoveDestinationCity(player, tile);
            items.push({ text: `(${tx}, ${tz})${cityText}`, action: { tx, tz } });
        }
    } else {
        body.push(tr("§7移動力が残っていません。次の自分のターン開始時に回復します。", "§7No movement left. It recovers at the start of your next turn."));
    }

    if (items.length === 0 && remaining > 0) body.push(tr("§7移動可能なマスがありません。", "§7No tiles to move to."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Warrior] 移動", "[Warrior] Move"),
        body.join("\n"),
        items,
        async (action) => {
            await (await import("./commands.js")).cmdMoveCombatUnit(player, fromTx, fromTz, action.tx, action.tz);
        },
        onBack,
    );
}

// 💡 ユニットの移動・攻撃(戦闘/宗教どちらも)で共通の「周囲をモニター風グリッドで表示し、
//    特定条件を満たすマスだけ専用マーカーで選べるようにする」ピッカーの土台。最終行
//    (UNIT_PICKER_CONTROL_ROW)を移動ボタン専用に確保するため、タイル表示に使えるのは
//    UNIT_PICKER_TILE_ROWS行ぶんだけ。列はmapMonitor.jsのメイン画面と違い見出し列を
//    持たないため、MONITOR_COLS(15、奇数)をそのまま使える。15は9マスの十字クラスタと
//    同じ奇数なので、真ん中(列7)にぴったり対称配置できる。
const UNIT_PICKER_TILE_ROWS = MONITOR_ROWS - 1;
const UNIT_PICKER_CONTROL_ROW = MONITOR_ROWS - 1;
const UNIT_PICKER_CONTROL_HELP_COL = 0;
const UNIT_PICKER_CONTROL_WEST_COL = 2;
const UNIT_PICKER_CONTROL_NORTH_COL = 5;
const UNIT_PICKER_CONTROL_SOUTH_COL = MONITOR_COLS - 1 - 5;
const UNIT_PICKER_CONTROL_EAST_COL = MONITOR_COLS - 1 - 2;
const UNIT_PICKER_CONTROL_BACK_COL = MONITOR_COLS - 1;

/**
 * 表示範囲を「centerTx/centerTzを中心に据えつつ、マップ端ではみ出さないようclampする」方式
 * (mapMonitor.jsのgetMonitorViewportと同じ考え方)で導出する。単純に中心の位置だけを
 * 基準にすると、マップ端付近では表示範囲がマップ外へはみ出してその分空白になり、結果的に
 * 対象がグリッドの隅に偏って見えてしまうため。
 */
function getUnitPickerViewport(config, centerTx, centerTz, viewTx, viewTz) {
    const cols = Math.min(MONITOR_COLS, config.width);
    const rows = Math.min(UNIT_PICKER_TILE_ROWS, config.height);
    const maxTx = Math.max(0, config.width - cols);
    const maxTz = Math.max(0, config.height - rows);
    const defaultTx = centerTx - Math.floor(cols / 2);
    const defaultTz = centerTz - Math.floor(rows / 2);
    const viewStartTx = Math.max(0, Math.min(maxTx, viewTx ?? defaultTx));
    const viewStartTz = Math.max(0, Math.min(maxTz, viewTz ?? defaultTz));
    return { cols, rows, viewStartTx, viewStartTz };
}

/**
 * ユニットの移動・攻撃(戦闘/宗教どちらも)共通のモニター風ピッカー。centerTx/centerTzを
 * 中心とした範囲を表示し、resolveMarker(tx, tz, tile)が値を返したマスだけ専用マーカーで
 * 選べるようにする(nullを返したマスはmapMonitor.jsのdescribeMonitorTileで通常の
 * 勢力図と同じ見た目になる)。最終行に西・北・南・東の移動ボタン(mapMonitor.jsの
 * openMapMonitorMenuと同じ、押すたびに表示範囲を1画面ぶんずらして開き直す方式)を置き、
 * 攻撃距離・移動力が届く範囲がグリッドに収まりきらない場合でも見て回れるようにしてある。
 * 選択可能なマスを選ぶとonSelect(tx, tz)を呼ぶ。それ以外の選択(選択不可のマスや使い方欄)は
 * 同じ範囲を再表示するだけ。戻るボタンは onBack を呼び、キャンセルは素直に閉じる。
 * @param {string} title
 * @param {number} centerTx
 * @param {number} centerTz
 * @param {(tx: number, tz: number, tile: object) => ({icon: string, name: string, lore?: string[]}|null)} resolveMarker
 * @param {(tx: number, tz: number) => Promise<void>} onSelect
 * @param {string[]} usageLore 使い方欄のロア(マーカーの色の意味などをここで説明する)
 * @param {() => Promise<void>} onBack 「戻る」が選ばれた時の処理(1つ前の画面を開く)
 * @param {number} [viewTx]
 * @param {number} [viewTz]
 */
async function openUnitPickerMonitor(player, title, centerTx, centerTz, resolveMarker, onSelect, usageLore, onBack, viewTx, viewTz) {
    const realPlayer = getRealPlayer(player);
    const config = getMapConfig();
    if (!config) { await openMainMenu(player); return; }
    const tiles = getTiles();

    const { cols, rows, viewStartTx, viewStartTz } = getUnitPickerViewport(config, centerTx, centerTz, viewTx, viewTz);

    const monitor = new MonitorFormData().title(title);
    // slot番号 → 選択可能だったマスのtx/tz。選択結果がこのマスだった場合のみonSelectを呼ぶ。
    const selectableBySlot = new Map();
    for (let row = 0; row < rows; row++) {
        const tz = viewStartTz + row;
        for (let col = 0; col < cols; col++) {
            const tx = viewStartTx + col;
            const tile = tiles[`${tx},${tz}`];
            if (!tile) continue;

            const slot = row * MONITOR_COLS + col;
            const marker = resolveMarker(tx, tz, tile);
            if (marker) {
                monitor.cell(slot, marker.name, marker.lore, marker.icon);
                selectableBySlot.set(slot, { tx, tz });
            } else {
                const { icon, name, lore } = describeMonitorTile({ ...tile, tx, tz });
                monitor.cell(slot, name, lore, icon);
            }
        }
    }

    const b = UNIT_PICKER_CONTROL_ROW * MONITOR_COLS;
    monitor.cell(b + UNIT_PICKER_CONTROL_HELP_COL, tr("§e使い方", "§eHelp"), usageLore, "minecraft:book");
    monitor.cell(b + UNIT_PICKER_CONTROL_WEST_COL, tr("§b◀ 西へ移動", "§b◀ Move west"), null, "textures/ui/monitor/arrow_left");
    monitor.cell(b + UNIT_PICKER_CONTROL_NORTH_COL, tr("§b▲ 北へ移動", "§b▲ Move north"), null, "textures/ui/monitor/arrow_up");
    monitor.cell(b + UNIT_PICKER_CONTROL_SOUTH_COL, tr("§b▼ 南へ移動", "§b▼ Move south"), null, "textures/ui/monitor/arrow_down");
    monitor.cell(b + UNIT_PICKER_CONTROL_EAST_COL, tr("§b▶ 東へ移動", "§b▶ Move east"), null, "textures/ui/monitor/arrow_right");
    monitor.cell(b + UNIT_PICKER_CONTROL_BACK_COL, tr("§c戻る", "§cBack"), null, "minecraft:barrier");

    const res = await monitor.show(realPlayer);
    if (res.canceled || res.selection === undefined) return;

    const selRow = Math.floor(res.selection / MONITOR_COLS);
    const selCol = res.selection % MONITOR_COLS;
    if (selRow === UNIT_PICKER_CONTROL_ROW) {
        switch (selCol) {
            case UNIT_PICKER_CONTROL_WEST_COL: await openUnitPickerMonitor(player, title, centerTx, centerTz, resolveMarker, onSelect, usageLore, onBack, viewStartTx - cols, viewStartTz); return;
            case UNIT_PICKER_CONTROL_NORTH_COL: await openUnitPickerMonitor(player, title, centerTx, centerTz, resolveMarker, onSelect, usageLore, onBack, viewStartTx, viewStartTz - rows); return;
            case UNIT_PICKER_CONTROL_SOUTH_COL: await openUnitPickerMonitor(player, title, centerTx, centerTz, resolveMarker, onSelect, usageLore, onBack, viewStartTx, viewStartTz + rows); return;
            case UNIT_PICKER_CONTROL_EAST_COL: await openUnitPickerMonitor(player, title, centerTx, centerTz, resolveMarker, onSelect, usageLore, onBack, viewStartTx + cols, viewStartTz); return;
            case UNIT_PICKER_CONTROL_BACK_COL: await onBack(); return;
        }
        await openUnitPickerMonitor(player, title, centerTx, centerTz, resolveMarker, onSelect, usageLore, onBack, viewStartTx, viewStartTz); // 使い方欄をタップした場合は同じ範囲を再表示
        return;
    }

    const target = selectableBySlot.get(res.selection);
    if (target) await onSelect(target.tx, target.tz);
    else await openUnitPickerMonitor(player, title, centerTx, centerTz, resolveMarker, onSelect, usageLore, onBack, viewStartTx, viewStartTz); // 選択不可のマスをタップした場合は同じ範囲を再表示
}

/**
 * 現在位置の戦闘ユニットが移動できるマスを、openUnitPickerMonitorを使ったグリッド画面から
 * 選ぶ(モニター版)。移動可能なマスは専用のマーカーテクスチャ(move_reachable、
 * 白枠+ミント色)で強調し、選ぶとその場でcmdMoveCombatUnitを呼ぶ。
 */
async function openCombatUnitMoveMenuMonitor(player, fromTx, fromTz, onBack) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.combatUnit;
    if (!unit || unit.ownerId !== player.id) return;

    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    const tiles = getTiles();
    const config = getMapConfig();
    const title = tr(`[Warrior] 移動 - ${unit.label ?? "戦闘ユニット"} (残り移動力 ${remaining})`, `[Warrior] Move - ${unit.label ?? "Combat unit"} (movement left ${remaining})`);
    const reachable = remaining > 0 && config ? getReachablePositions(unit, fromTx, fromTz, tiles, config, remaining) : new Map();

    const resolveMarker = (tx, tz, tile) => {
        const cost = reachable.get(`${tx},${tz}`);
        if (cost === undefined) return null;
        const cityText = formatMoveDestinationCity(player, tile);
        return { icon: "textures/ui/monitor/move_reachable", name: tr(`§a[Here] ここへ移動 (${tx}, ${tz})${cityText}`, `§a[Here] Move here (${tx}, ${tz})${cityText}`), lore: [tr(`§7消費移動力: ${cost}`, `§7Movement cost: ${cost}`)] };
    };
    const onSelect = async (tx, tz) => { await (await import("./commands.js")).cmdMoveCombatUnit(player, fromTx, fromTz, tx, tz); };

    await openUnitPickerMonitor(player, title, fromTx, fromTz, resolveMarker, onSelect, [
        tr("§7矢印ボタンで表示範囲を移動できます。", "§7Use the arrow buttons to move the view."),
        tr("§7ミント色のマスが移動可能な範囲です。", "§7Mint-colored tiles are within movement range."),
    ], onBack);
}

/**
 * 現在位置の戦闘ユニットが攻撃できるマスを表示する。openCombatUnitMoveMenuと同じく、
 * プレイヤー個人の設定(UNIT_ACTION_UI_STYLE_KEY)で文字リスト版/モニター版を振り分ける窓口。
 */
async function openCombatUnitAttackMenu(player, fromTx, fromTz, onBack = () => openMainMenu(player)) {
    // 💡 新しいメニュー(§18)では、結果を見てから攻撃できる専用の画面にする。
    if (getMenuStyle(getRealPlayer(player)) === HOME_MENU_STYLE) {
        if (await openBattleView(player, getMapConfig(), fromTx, fromTz) === "homeback") await onBack();
        return;
    }
    await dispatchByUnitActionStyle(player, fromTx, fromTz, openCombatUnitAttackMenuList, openCombatUnitAttackMenuMonitor, onBack);
}

/**
 * 現在位置の戦闘ユニットが攻撃できるマス(攻撃距離内に敵ユニットがいるマス)だけを一覧表示する
 * (文字リスト版)。攻撃距離は移動タブと同じ考え方(マス目の最大差)で、移動力(または明示的な
 * 攻撃距離)ぶんの範囲。
 */
async function openCombatUnitAttackMenuList(player, fromTx, fromTz, onBack) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.combatUnit;
    if (!unit || unit.ownerId !== player.id) return;

    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    const range = getAttackRange(unit);
    const items = [];
    const body = [
        tr(`${unit.label ?? "戦闘ユニット"} §7(${getUnitClassLabel(unit.unitClass)})§r  HP: ${unit.hp ?? 0}/${unit.maxHp ?? 100}  戦闘力: ${getEffectiveCombatStrength(unit)}(基本${unit.combatStrength ?? 0})`, `${unit.label ?? "Combat unit"} §7(${getUnitClassLabel(unit.unitClass)})§r  HP: ${unit.hp ?? 0}/${unit.maxHp ?? 100}  Strength: ${getEffectiveCombatStrength(unit)} (base ${unit.combatStrength ?? 0})`),
        tr(`攻撃距離: ${range} | 残り移動力: ${remaining}`, `Attack range: ${range} | Movement left: ${remaining}`),
    ];
    const config = getMapConfig();
    const tiles = getTiles();

    if (remaining > 0) {
        // 💡 攻撃できるのは宣戦布告済み(戦争状態)の相手のみ。hasAgreementFnは「除外する」述語なので、
        //    戦争状態でない相手を除外する形で渡す。
        const hasAgreementFn = (a, b) => !isAtWar(a, b);
        const attackTargets = getAttackableTargets(fromTx, fromTz, player.id, unit, tiles, config, hasAgreementFn);
        for (const t of attackTargets) {
            const enemyUnit = t.unit;
            items.push({
                text: tr(`[Combat] (${t.tx}, ${t.tz}) | ${enemyUnit.label ?? enemyUnit.id}(${getUnitClassLabel(enemyUnit.unitClass)}) HP:${Math.max(0, Math.round(enemyUnit.hp ?? 0))}/${enemyUnit.maxHp ?? 100} 戦闘力:${getEffectiveCombatStrength(enemyUnit)}`, `[Combat] (${t.tx}, ${t.tz}) | ${enemyUnit.label ?? enemyUnit.id}(${getUnitClassLabel(enemyUnit.unitClass)}) HP:${Math.max(0, Math.round(enemyUnit.hp ?? 0))}/${enemyUnit.maxHp ?? 100} Strength:${getEffectiveCombatStrength(enemyUnit)}`),
                action: { type: "unit", tx: t.tx, tz: t.tz },
            });
        }
        // 💡 都市(都心)は駐留ユニットとは別枠の攻撃対象(§13)。HP・防壁シールドを表示する。
        const cityTargets = getAttackableCityTargets(fromTx, fromTz, player.id, unit, tiles, config, hasAgreementFn);
        for (const t of cityTargets) {
            const wallText = t.city.wall ? ` §b[Wall]${Math.max(0, Math.round(t.city.wallHp ?? WALL_MAX_HP))}/${WALL_MAX_HP}` : "";
            items.push({
                text: tr(`[Siege] (${t.tx}, ${t.tz}) | 都市【${t.city.name}】 HP:${Math.max(0, Math.round(t.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}${wallText}`, `[Siege] (${t.tx}, ${t.tz}) | City [${t.city.name}] HP:${Math.max(0, Math.round(t.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}${wallText}`),
                action: { type: "city", tx: t.tx, tz: t.tz },
            });
        }
    } else {
        body.push(tr("§7移動力が残っていないため攻撃できません。次の自分のターン開始時に回復します。", "§7Cannot attack because no movement is left. It recovers at the start of your next turn."));
    }

    if (items.length === 0 && remaining > 0) body.push(tr("§7攻撃可能な対象(攻撃距離内の敵ユニット・都市)がありません。", "§7No targets to attack (enemy units/cities within attack range)."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Warrior] 攻撃", "[Warrior] Attack"),
        body.join("\n"),
        items,
        async (action) => {
            const commands = await import("./commands.js");
            if (action.type === "city") commands.cmdAttackCity(player, fromTx, fromTz, action.tx, action.tz);
            else commands.cmdAttackCombatUnit(player, fromTx, fromTz, action.tx, action.tz);
        },
        onBack,
    );
}

/**
 * 現在位置の戦闘ユニットが攻撃できるマスを、openUnitPickerMonitorを使ったグリッド画面から
 * 選ぶ(モニター版)。攻撃可能なマス(敵ユニット・敵都市)は専用のマーカーテクスチャ
 * (attack_target、白枠+赤色。移動先マーカーのmove_reachableと対になる色)で強調し、
 * 選ぶとその場でcmdAttackCombatUnit/cmdAttackCityを呼ぶ。
 */
async function openCombatUnitAttackMenuMonitor(player, fromTx, fromTz, onBack) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.combatUnit;
    if (!unit || unit.ownerId !== player.id) return;

    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    const range = getAttackRange(unit);
    const config = getMapConfig();
    const tiles = getTiles();
    const title = tr(`[Warrior] 攻撃 - ${unit.label ?? "戦闘ユニット"} (攻撃距離 ${range})`, `[Warrior] Attack - ${unit.label ?? "Combat unit"} (attack range ${range})`);

    // 💡 tx,tz → 攻撃対象の情報(種別と、マーカー表示に使う中身)。選択時にどちらのコマンドを
    //    呼ぶか(cmdAttackCity/cmdAttackCombatUnit)の判定にも使う。
    const targetsByKey = new Map();
    if (remaining > 0) {
        const hasAgreementFn = (a, b) => !isAtWar(a, b);
        for (const t of getAttackableTargets(fromTx, fromTz, player.id, unit, tiles, config, hasAgreementFn)) {
            targetsByKey.set(`${t.tx},${t.tz}`, { type: "unit", unit: t.unit });
        }
        for (const t of getAttackableCityTargets(fromTx, fromTz, player.id, unit, tiles, config, hasAgreementFn)) {
            targetsByKey.set(`${t.tx},${t.tz}`, { type: "city", city: t.city });
        }
    }

    const resolveMarker = (tx, tz) => {
        const info = targetsByKey.get(`${tx},${tz}`);
        if (!info) return null;
        if (info.type === "city") {
            const wallText = info.city.wall ? ` §b[Wall]${Math.max(0, Math.round(info.city.wallHp ?? WALL_MAX_HP))}/${WALL_MAX_HP}` : "";
            return {
                icon: "textures/ui/monitor/attack_target",
                name: tr(`§c[Siege] 攻撃: 都市【${info.city.name}】`, `§c[Siege] Attack: City [${info.city.name}]`),
                lore: [`§7HP: ${Math.max(0, Math.round(info.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}${wallText}`],
            };
        }
        const enemyUnit = info.unit;
        return {
            icon: "textures/ui/monitor/attack_target",
            name: tr(`§c[Combat] 攻撃: ${enemyUnit.label ?? enemyUnit.id}(${getUnitClassLabel(enemyUnit.unitClass)})`, `§c[Combat] Attack: ${enemyUnit.label ?? enemyUnit.id}(${getUnitClassLabel(enemyUnit.unitClass)})`),
            lore: [tr(`§7HP: ${Math.max(0, Math.round(enemyUnit.hp ?? 0))}/${enemyUnit.maxHp ?? 100} 戦闘力: ${getEffectiveCombatStrength(enemyUnit)}`, `§7HP: ${Math.max(0, Math.round(enemyUnit.hp ?? 0))}/${enemyUnit.maxHp ?? 100} Strength: ${getEffectiveCombatStrength(enemyUnit)}`)],
        };
    };
    const onSelect = async (tx, tz) => {
        const info = targetsByKey.get(`${tx},${tz}`);
        const commands = await import("./commands.js");
        if (info?.type === "city") commands.cmdAttackCity(player, fromTx, fromTz, tx, tz);
        else commands.cmdAttackCombatUnit(player, fromTx, fromTz, tx, tz);
    };

    await openUnitPickerMonitor(player, title, fromTx, fromTz, resolveMarker, onSelect, [
        tr("§7矢印ボタンで表示範囲を移動できます。", "§7Use the arrow buttons to move the view."),
        tr("§7赤色のマスが攻撃可能な対象(敵ユニット・敵都市)です。", "§7Red tiles are targets you can attack (enemy units/cities)."),
    ], onBack);
}

/** [Siege] 防壁を持つ都市の遠距離攻撃メニュー。範囲内(CITY_RANGED_ATTACK_RANGE)の敵ユニットを一覧表示する。 */
async function openCityRangedAttackMenu(player, cityTx, cityTz) {
    const tile = getTile(cityTx, cityTz);
    const city = tile?.city;
    if (!city || tile.ownerId !== player.id || !city.wall) { await openMainMenu(player); return; }

    const config = getMapConfig();
    const tiles = getTiles();
    const cityRangedStrength = getBestRangedCombatStrength(player.id, tiles);
    const body = [tr(`【${city.name}】の遠距離攻撃 (戦闘力:${cityRangedStrength}、範囲:${CITY_RANGED_ATTACK_RANGE})`, `Ranged attack from [${city.name}] (Strength: ${cityRangedStrength}, Range: ${CITY_RANGED_ATTACK_RANGE})`)];
    const items = [];

    if (city.rangedAttackUsedThisTurn) {
        body.push(tr("§7この都市は今ターン既に遠距離攻撃を行いました。(1ターン1回まで)", "§7This city has already made a ranged attack this turn. (Once per turn)"));
    } else {
        // 💡 都市の遠距離攻撃は「移動力」を持たないため、攻撃範囲だけを持つ疑似ユニットを
        //    getAttackableTargets に渡して、既存の範囲探索ロジックをそのまま再利用する。
        const pseudoUnit = { attackRange: CITY_RANGED_ATTACK_RANGE };
        const targets = getAttackableTargets(cityTx, cityTz, player.id, pseudoUnit, tiles, config, (a, b) => !isAtWar(a, b));
        for (const t of targets) {
            const enemyUnit = t.unit;
            items.push({
                text: tr(`[Combat] (${t.tx}, ${t.tz}) | ${enemyUnit.label ?? enemyUnit.id}(${getUnitClassLabel(enemyUnit.unitClass)}) HP:${Math.max(0, Math.round(enemyUnit.hp ?? 0))}/${enemyUnit.maxHp ?? 100} 戦闘力:${getEffectiveCombatStrength(enemyUnit)}`, `[Combat] (${t.tx}, ${t.tz}) | ${enemyUnit.label ?? enemyUnit.id}(${getUnitClassLabel(enemyUnit.unitClass)}) HP:${Math.max(0, Math.round(enemyUnit.hp ?? 0))}/${enemyUnit.maxHp ?? 100} Strength:${getEffectiveCombatStrength(enemyUnit)}`),
                action: { tx: t.tx, tz: t.tz },
            });
        }
        body.push(tr("§7攻撃対象を選んでください(反撃はありません)。", "§7Choose a target (there is no counterattack)."));
        if (items.length === 0) body.push(tr("§7範囲内に敵ユニットがいません。", "§7No enemy units in range."));
    }

    await showPaginatedMenu(
        getRealPlayer(player), tr("[Siege] 都市の遠距離攻撃", "[Siege] City Ranged Attack"), body.join("\n"), items,
        async (action) => { (await import("./commands.js")).cmdCityRangedAttack(player, cityTx, cityTz, action.tx, action.tz); },
        async () => { await openMainMenu(player); },
    );
}

/**
 * ⚔ 自分が所有する戦闘ユニットの一覧を表示する。
 * マップ上のどこにいても、ここから直接そのユニットの移動・攻撃メニューを開ける
 * (移動・攻撃コマンド自体が座標指定式で、その場にいる必要が無いため)。
 */
async function openMyUnitsMenu(player) {
    // 💡 新しいメニュー(§18)では、スクロールのない一覧にする。
    if (getMenuStyle(getRealPlayer(player)) === HOME_MENU_STYLE) {
        const picked = await showUnitsPicker(player);
        if (picked?.startsWith(PICK_UNIT_PREFIX)) {
            const [unitTx, unitTz] = picked.slice(PICK_UNIT_PREFIX.length).split(",").map(Number);
            await openUnitActionMenu(player, unitTx, unitTz);
        } else if (picked) await openMainMenu(player);
        return;
    }
    const config = getMapConfig();
    const tiles = config ? getTiles() : {};

    const myUnits = [];
    for (const key in tiles) {
        const tile = tiles[key];
        if (tile.combatUnit && tile.combatUnit.ownerId === player.id) {
            const [txStr, tzStr] = key.split(",");
            myUnits.push({ tx: Number(txStr), tz: Number(tzStr), unit: tile.combatUnit, tile });
        }
    }

    const body = [tr(`§f保有している戦闘ユニット: §b${myUnits.length} 体`, `§fCombat units owned: §b${myUnits.length}`)];
    const items = [];

    for (const entry of myUnits) {
        const unit = entry.unit;
        const strengthText = isRangedUnit(unit)
            ? tr(`遠距離${getEffectiveRangedStrength(unit)}/近距離${getEffectiveCombatStrength(unit)}`, `Ranged ${getEffectiveRangedStrength(unit)} / Melee ${getEffectiveCombatStrength(unit)}`)
            : `${getEffectiveCombatStrength(unit)}`;
        const remaining = unit.movementRemaining ?? unit.movement ?? 0;
        const cityText = entry.tile.city ? ` | [City]${entry.tile.city.name}` : "";
        items.push({
            text: tr(`${unit.label ?? unit.id} (${entry.tx},${entry.tz}) HP:${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100} 戦闘力:${strengthText} 移動:${remaining}/${unit.movement ?? 0}${cityText}`, `${unit.label ?? unit.id} (${entry.tx},${entry.tz}) HP:${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100} Strength:${strengthText} Move:${remaining}/${unit.movement ?? 0}${cityText}`),
            action: { tx: entry.tx, tz: entry.tz },
        });
    }

    if (myUnits.length === 0) body.push(tr("§7現在、戦闘ユニットを保有していません。", "§7You don't own any combat units right now."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Combat] 自分の戦闘ユニット一覧", "[Combat] My Combat Units"),
        body.join("\n"),
        items,
        async (action) => { await openUnitActionMenu(player, action.tx, action.tz); },
        async () => { await openMainMenu(player); },
    );
}

/** 一覧から選んだユニットに対して「移動 / 攻撃」を選べる小さなアクションメニュー。 */
async function openUnitActionMenu(player, tx, tz) {
    const tile = getTile(tx, tz);
    const unit = tile?.combatUnit;
    if (!unit || unit.ownerId !== player.id) { await openMyUnitsMenu(player); return; }

    const strengthText = isRangedUnit(unit)
        ? tr(`遠距離${getEffectiveRangedStrength(unit)}(基本${unit.rangedCombatStrength ?? unit.combatStrength ?? 0})/近距離${getEffectiveCombatStrength(unit)}(基本${unit.meleeCombatStrength ?? unit.combatStrength ?? 0})`, `Ranged ${getEffectiveRangedStrength(unit)} (base ${unit.rangedCombatStrength ?? unit.combatStrength ?? 0}) / Melee ${getEffectiveCombatStrength(unit)} (base ${unit.meleeCombatStrength ?? unit.combatStrength ?? 0})`)
        : tr(`${getEffectiveCombatStrength(unit)}(基本${unit.combatStrength ?? 0})`, `${getEffectiveCombatStrength(unit)} (base ${unit.combatStrength ?? 0})`);
    const remaining = unit.movementRemaining ?? unit.movement ?? 0;

    const body = [
        tr(`${unit.label ?? unit.id}  位置: (${tx}, ${tz})`, `${unit.label ?? unit.id}  Location: (${tx}, ${tz})`),
        tr(`HP: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}  戦闘力: ${strengthText}`, `HP: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}  Strength: ${strengthText}`),
        tr(`攻撃距離: ${getAttackRange(unit)} | 残り移動力: ${remaining}/${unit.movement ?? 0}`, `Attack range: ${getAttackRange(unit)} | Movement left: ${remaining}/${unit.movement ?? 0}`),
    ];

    const buttons = [
        { text: tr("§f 移動", "§f Move"), action: "move" },
        { text: tr("§c[Combat] 攻撃", "§c[Combat] Attack"), action: "attack" },
        { text: tr("戻る", "Back"), action: null },
    ];

    const action = await chooseAction(player, unit.label ?? tr("戦闘ユニット", "Combat unit"), body.join("\n"), buttons);
    if (action === undefined) return;

    const backHere = () => openUnitActionMenu(player, tx, tz);
    if (action === "move") await openCombatUnitMoveMenu(player, tx, tz, backHere);
    else if (action === "attack") await openCombatUnitAttackMenu(player, tx, tz, backHere);
    else await openMyUnitsMenu(player);
}

// ==================== §航空戦: 航空ユニットのUI ====================
// 航空ユニットは陸海軍と違ってマス上を移動しないため、myunits/openUnitActionMenuとは別系統の
// メニュー群にする。ここでの「拠点」は都心タイル(tx,tz)+その航空基地内でのユニット番号
// (index、city.airbase.unitsの配列インデックス)の組で1機を指す。

const AIR_ROLE_LABELS = { recon: tr("支援偵察機", "Recon Plane"), defense: tr("支援防御機", "Air Defense Plane"), fighter: tr("戦闘機", "Fighter"), bomber: tr("戦略爆撃機", "Strategic Bomber") };

/**
 * ⚔ §航空戦。自分が航空基地に配置している航空ユニットの一覧を表示する(全都市ぶんまとめて)。
 * openMyUnitsMenuと同じく、そのユニットの拠点にいなくてもここから直接操作メニューを開ける
 * (航空ユニットはそもそも拠点から動かないため、その場にいる必要はなおさら無い)。
 */
async function openAirbaseUnitsMenu(player) {
    const config = getMapConfig();
    const tiles = config ? getTiles() : {};

    const myUnits = [];
    const cityCapacities = [];
    for (const key in tiles) {
        const tile = tiles[key];
        if (!tile.city || tile.ownerId !== player.id) continue;
        const [txStr, tzStr] = key.split(",");
        const tx = Number(txStr), tz = Number(tzStr);
        const basedUnits = getBasedAirUnits(tile.city);
        basedUnits.forEach((unit, index) => {
            if (unit.ownerId === player.id) myUnits.push({ tx, tz, unit, index, city: tile.city });
        });
        cityCapacities.push({ tx, tz, name: tile.city.name, used: basedUnits.length, capacity: getAirbaseCapacity(tile.city, key, tiles) });
    }

    const body = [tr(`§f配置中の航空ユニット: §b${myUnits.length} 機`, `§fStationed air units: §b${myUnits.length}`), tr("§f都市ごとの航空基地 空き枠:", "§fFree airbase slots per city:")];
    for (const c of cityCapacities) body.push(tr(`§7・(${c.tx}, ${c.tz})【${c.name}】: §b${c.used}/${c.capacity}`, `§7- (${c.tx}, ${c.tz}) [${c.name}]: §b${c.used}/${c.capacity}`));
    body.push("");
    const items = [];
    for (const entry of myUnits) {
        const unit = entry.unit;
        const roleLabel = AIR_ROLE_LABELS[unit.airRole] ?? unit.airRole ?? tr("航空", "Air");
        const patrolText = unit.patrol ? tr(" §b[Patrol]哨戒中", " §b[Patrol]Patrolling") : "";
        const actedText = unit.actedThisTurn ? tr(" §7(行動済み)", " §7(acted)") : "";
        items.push({
            text: tr(`${unit.label ?? roleLabel} (拠点:${entry.tx},${entry.tz}【${entry.city.name}】) HP:${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}${patrolText}${actedText}`, `${unit.label ?? roleLabel} (Base: ${entry.tx},${entry.tz} [${entry.city.name}]) HP:${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}${patrolText}${actedText}`),
            action: { tx: entry.tx, tz: entry.tz, index: entry.index },
            icon: "textures/items/feather",
            cell: {
                name: `${unit.actedThisTurn ? "§7" : "§e"}${unit.label ?? roleLabel}`,
                sub: `${entry.tx},${entry.tz} HP${Math.max(0, Math.round(unit.hp ?? 0))}${unit.patrol ? tr(" §b哨戒", " §bPatrol") : ""}`,
            },
        });
    }
    if (myUnits.length === 0) body.push(tr("§7現在、航空基地に配置している航空ユニットはいません。都心には常に1枠あります(飛行場・滑走路でさらに拡張可能)。", "§7No air units are stationed at your airbases right now. Every city center always has 1 slot (expand further with an Airfield or Airstrip)."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Airbase] 航空部隊一覧", "[Airbase] Air Units"),
        body.join("\n"),
        items,
        async (action) => { await openAirUnitActionMenu(player, action.tx, action.tz, action.index); },
        async () => { await openMainMenu(player); },
    );
}

/** 一覧から選んだ航空ユニットに対して「出撃/略奪/哨戒/移設」を選べるアクションメニュー。 */
async function openAirUnitActionMenu(player, baseTx, baseTz, unitIndex) {
    const tile = getTile(baseTx, baseTz);
    const unit = getBasedAirUnits(tile?.city)[unitIndex];
    if (!unit || unit.ownerId !== player.id) { await openAirbaseUnitsMenu(player); return; }

    const roleLabel = AIR_ROLE_LABELS[unit.airRole] ?? unit.airRole ?? tr("航空", "Air");
    const canPatrol = canAirUnitPatrol(unit);
    const body = [
        tr(`${unit.label ?? roleLabel}  拠点: (${baseTx}, ${baseTz})【${tile.city.name}】`, `${unit.label ?? roleLabel}  Base: (${baseTx}, ${baseTz}) [${tile.city.name}]`),
        tr(`HP: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}  遠距離戦闘力: ${unit.rangedCombatStrength ?? 0}  近距離戦闘力: ${unit.meleeCombatStrength ?? 0}`, `HP: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}  Ranged: ${unit.rangedCombatStrength ?? 0}  Melee: ${unit.meleeCombatStrength ?? 0}`),
        canPatrol ? tr(`迎撃戦闘力: ${unit.interceptCombatStrength}${unit.patrol ? " §b[Patrol]哨戒中" : ""}`, `Intercept: ${unit.interceptCombatStrength}${unit.patrol ? " §b[Patrol]Patrolling" : ""}`) : tr("§7このユニットは哨戒できません。", "§7This unit cannot patrol."),
        tr(`攻撃距離: ${getAttackRange(unit)} | 航続距離: ${unit.movement ?? 0} | 今ターン: ${unit.actedThisTurn ? "§7行動済み" : "§a未行動"}`, `Attack range: ${getAttackRange(unit)} | Range: ${unit.movement ?? 0} | This turn: ${unit.actedThisTurn ? "§7Acted" : "§aReady"}`),
    ];

    const buttons = [];
    if (!unit.actedThisTurn) buttons.push({ text: tr("§c[Airstrike] 出撃(攻撃)", "§c[Airstrike] Sortie (attack)"), action: "strike" });
    if (unit.airRole === "bomber" && !unit.actedThisTurn) buttons.push({ text: tr("§c[Pillage] 略奪", "§c[Pillage] Pillage"), action: "pillage" });
    if (canPatrol) buttons.push({ text: unit.patrol ? tr("§b[Patrol] 哨戒を解除する", "§b[Patrol] Stop patrolling") : tr("§b[Patrol] 哨戒を開始する", "§b[Patrol] Start patrolling"), action: "patrol", cell: { name: unit.patrol ? tr("哨戒をやめる", "Stop patrol") : tr("哨戒を始める", "Start patrol") } });
    if (!unit.actedThisTurn) buttons.push({ text: tr("§e[Rebase] 別の航空基地へ移設する", "§e[Rebase] Rebase to another airbase"), action: "rebase", cell: { name: tr("別の基地へ移す", "Rebase") } });
    buttons.push({ text: tr("戻る", "Back"), action: null });

    const action = await chooseAction(player, unit.label ?? roleLabel, body.join("\n"), buttons);
    if (action === undefined) return;

    if (action === "strike") await openAirStrikeMenu(player, baseTx, baseTz, unitIndex);
    else if (action === "pillage") await openAirPillageMenu(player, baseTx, baseTz, unitIndex);
    else if (action === "patrol") {
        (await import("./commands.js")).cmdSetAirPatrol(player, baseTx, baseTz, unitIndex, !unit.patrol);
        await openAirUnitActionMenu(player, baseTx, baseTz, unitIndex);
    } else if (action === "rebase") await openAirRebaseMenu(player, baseTx, baseTz, unitIndex);
    else await openAirbaseUnitsMenu(player);
}

/**
 * 出撃(攻撃)先を選ぶメニュー。戦闘/宗教ユニットの移動・攻撃と同じく、プレイヤー個人の設定
 * (UNIT_ACTION_UI_STYLE_KEY)で文字リスト版/モニター版を振り分ける窓口。
 */
async function openAirStrikeMenu(player, baseTx, baseTz, unitIndex) {
    await dispatchByUnitActionStyle(player, baseTx, baseTz, openAirStrikeMenuList, openAirStrikeMenuMonitor, unitIndex);
}

/** 出撃(攻撃)先を、拠点から攻撃距離内の敵ユニット/敵都市の一覧から選ぶ(文字リスト版)。 */
async function openAirStrikeMenuList(player, baseTx, baseTz, unitIndex) {
    const tile = getTile(baseTx, baseTz);
    const unit = getBasedAirUnits(tile?.city)[unitIndex];
    if (!unit || unit.ownerId !== player.id) { await openAirbaseUnitsMenu(player); return; }

    const config = getMapConfig();
    const tiles = getTiles();
    const hasAgreementFn = (a, b) => !isAtWar(a, b);
    const items = [];
    for (const t of getAttackableTargets(baseTx, baseTz, player.id, unit, tiles, config, hasAgreementFn)) {
        const enemyUnit = t.unit;
        items.push({
            text: `[Combat] (${t.tx}, ${t.tz}) | ${enemyUnit.label ?? enemyUnit.id} HP:${Math.max(0, Math.round(enemyUnit.hp ?? 0))}/${enemyUnit.maxHp ?? 100}`,
            action: { tx: t.tx, tz: t.tz },
        });
    }
    for (const t of getAttackableCityTargets(baseTx, baseTz, player.id, unit, tiles, config, hasAgreementFn)) {
        const wallText = t.city.wall ? ` §b[Wall]${Math.max(0, Math.round(t.city.wallHp ?? WALL_MAX_HP))}/${WALL_MAX_HP}` : "";
        items.push({
            text: tr(`[Siege] (${t.tx}, ${t.tz}) | 都市【${t.city.name}】 HP:${Math.max(0, Math.round(t.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}${wallText}`, `[Siege] (${t.tx}, ${t.tz}) | City [${t.city.name}] HP:${Math.max(0, Math.round(t.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}${wallText}`),
            action: { tx: t.tx, tz: t.tz },
        });
    }

    const body = [tr(`${unit.label ?? "航空ユニット"} の出撃可能な対象(攻撃距離: ${getAttackRange(unit)})`, `Sortie targets for ${unit.label ?? "air unit"} (attack range: ${getAttackRange(unit)})`)];
    if (items.length === 0) body.push(tr("§7攻撃可能な対象(攻撃距離内の敵ユニット・敵都市)がありません。", "§7No targets to attack (enemy units/cities within attack range)."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Airstrike] 出撃先を選択", "[Airstrike] Choose Sortie Target"),
        body.join("\n"),
        items,
        async (action) => { (await import("./commands.js")).cmdAirStrike(player, baseTx, baseTz, unitIndex, action.tx, action.tz); },
        async () => { await openAirUnitActionMenu(player, baseTx, baseTz, unitIndex); },
    );
}

/**
 * 出撃(攻撃)先を、openUnitPickerMonitorを使ったグリッド画面から選ぶ(モニター版)。
 * 攻撃可能なマス(敵ユニット・敵都市)はopenCombatUnitAttackMenuMonitorと同じattack_target
 * マーカー(白枠+赤色)で強調し、選ぶとその場でcmdAirStrikeを呼ぶ。
 */
async function openAirStrikeMenuMonitor(player, baseTx, baseTz, unitIndex) {
    const tile = getTile(baseTx, baseTz);
    const unit = getBasedAirUnits(tile?.city)[unitIndex];
    if (!unit || unit.ownerId !== player.id) { await openAirbaseUnitsMenu(player); return; }

    const config = getMapConfig();
    const tiles = getTiles();
    const hasAgreementFn = (a, b) => !isAtWar(a, b);
    const title = tr(`[Airstrike] 出撃先を選択 - ${unit.label ?? "航空ユニット"} (攻撃距離 ${getAttackRange(unit)})`, `[Airstrike] Choose Sortie Target - ${unit.label ?? "air unit"} (attack range ${getAttackRange(unit)})`);

    const targetsByKey = new Map();
    for (const t of getAttackableTargets(baseTx, baseTz, player.id, unit, tiles, config, hasAgreementFn)) {
        targetsByKey.set(`${t.tx},${t.tz}`, { type: "unit", unit: t.unit });
    }
    for (const t of getAttackableCityTargets(baseTx, baseTz, player.id, unit, tiles, config, hasAgreementFn)) {
        targetsByKey.set(`${t.tx},${t.tz}`, { type: "city", city: t.city });
    }

    const resolveMarker = (tx, tz) => {
        const info = targetsByKey.get(`${tx},${tz}`);
        if (!info) return null;
        if (info.type === "city") {
            const wallText = info.city.wall ? ` §b[Wall]${Math.max(0, Math.round(info.city.wallHp ?? WALL_MAX_HP))}/${WALL_MAX_HP}` : "";
            return {
                icon: "textures/ui/monitor/attack_target",
                name: tr(`§c[Siege] 出撃: 都市【${info.city.name}】`, `§c[Siege] Sortie: City [${info.city.name}]`),
                lore: [`§7HP: ${Math.max(0, Math.round(info.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}${wallText}`],
            };
        }
        const enemyUnit = info.unit;
        return {
            icon: "textures/ui/monitor/attack_target",
            name: tr(`§c[Combat] 出撃: ${enemyUnit.label ?? enemyUnit.id}`, `§c[Combat] Sortie: ${enemyUnit.label ?? enemyUnit.id}`),
            lore: [`§7HP: ${Math.max(0, Math.round(enemyUnit.hp ?? 0))}/${enemyUnit.maxHp ?? 100}`],
        };
    };
    const onSelect = async (tx, tz) => { (await import("./commands.js")).cmdAirStrike(player, baseTx, baseTz, unitIndex, tx, tz); };

    await openUnitPickerMonitor(player, title, baseTx, baseTz, resolveMarker, onSelect, [
        tr("§7矢印ボタンで表示範囲を移動できます。", "§7Use the arrow buttons to move the view."),
        tr("§7赤色のマスが出撃可能な対象(敵ユニット・敵都市)です。", "§7Red tiles are sortie targets (enemy units/cities)."),
    ], () => openAirUnitActionMenu(player, baseTx, baseTz, unitIndex));
}

/**
 * 略奪先を選ぶメニュー。戦闘/宗教ユニットの移動・攻撃と同じく、プレイヤー個人の設定
 * (UNIT_ACTION_UI_STYLE_KEY)で文字リスト版/モニター版を振り分ける窓口。
 */
async function openAirPillageMenu(player, baseTx, baseTz, unitIndex) {
    await dispatchByUnitActionStyle(player, baseTx, baseTz, openAirPillageMenuList, openAirPillageMenuMonitor, unitIndex);
}

/**
 * 拠点から攻撃距離内にある敵国の施設/完成済み区域を、その場で全走査して列挙する共通ロジック
 * (文字リスト版・モニター版どちらからも呼ぶ)。
 */
function findPillageTargets(player, baseTx, baseTz, range, config, tiles) {
    const targets = [];
    if (!config) return targets;
    for (let dz = -range; dz <= range; dz++) {
        for (let dx = -range; dx <= range; dx++) {
            const distance = Math.max(Math.abs(dx), Math.abs(dz));
            if (distance === 0 || distance > range) continue;
            const tx = baseTx + dx, tz = baseTz + dz;
            if (tx < 0 || tz < 0 || tx >= config.width || tz >= config.height) continue;
            const t = tiles[`${tx},${tz}`];
            if (!t || !t.ownerId || t.ownerId === player.id || !isAtWar(player.id, t.ownerId)) continue;
            if (!findPillageTarget(t, tiles)) continue;
            if (t.facility) targets.push({ tx, tz, label: tr(`施設「${t.facility.label ?? "施設"}」`, `Facility "${t.facility.label ?? "Facility"}"`) });
            else if (t.district && !t.underDistrictConstruction) targets.push({ tx, tz, label: tr(`区域「${t.district.label ?? "区域"}」`, `District "${t.district.label ?? "District"}"`) });
        }
    }
    return targets;
}

/** 略奪先を、拠点から攻撃距離内にある敵国の施設/完成済み区域の一覧から選ぶ(戦略爆撃機のみ、文字リスト版)。 */
async function openAirPillageMenuList(player, baseTx, baseTz, unitIndex) {
    const tile = getTile(baseTx, baseTz);
    const unit = getBasedAirUnits(tile?.city)[unitIndex];
    if (!unit || unit.ownerId !== player.id) { await openAirbaseUnitsMenu(player); return; }

    const config = getMapConfig();
    const tiles = getTiles();
    const range = getAttackRange(unit);
    const items = findPillageTargets(player, baseTx, baseTz, range, config, tiles)
        .map(t => ({ text: `[Pillage] (${t.tx}, ${t.tz}) | ${t.label}`, action: { tx: t.tx, tz: t.tz } }));

    const body = [
        tr(`${unit.label ?? "戦略爆撃機"} の略奪可能な対象(攻撃距離: ${range})`, `Pillage targets for ${unit.label ?? "Strategic Bomber"} (attack range: ${range})`),
        tr(`§7HP: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}(略奪には最大値の${Math.round(PILLAGE_MIN_HP_RATIO * 100)}%以上が必要)`, `§7HP: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100} (pillaging requires at least ${Math.round(PILLAGE_MIN_HP_RATIO * 100)}% of max)`),
    ];
    if (items.length === 0) body.push(tr("§7略奪可能な対象(敵国の施設・完成済み区域)がありません。", "§7No pillage targets (enemy facilities/completed districts)."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Pillage] 略奪先を選択", "[Pillage] Choose Pillage Target"),
        body.join("\n"),
        items,
        async (action) => { (await import("./commands.js")).cmdAirPillage(player, baseTx, baseTz, unitIndex, action.tx, action.tz); },
        async () => { await openAirUnitActionMenu(player, baseTx, baseTz, unitIndex); },
    );
}

/**
 * 略奪先を、openUnitPickerMonitorを使ったグリッド画面から選ぶ(モニター版)。
 * 略奪可能なマス(敵国の施設・完成済み区域)はattack_targetマーカーで強調し、
 * 選ぶとその場でcmdAirPillageを呼ぶ。
 */
async function openAirPillageMenuMonitor(player, baseTx, baseTz, unitIndex) {
    const tile = getTile(baseTx, baseTz);
    const unit = getBasedAirUnits(tile?.city)[unitIndex];
    if (!unit || unit.ownerId !== player.id) { await openAirbaseUnitsMenu(player); return; }

    const config = getMapConfig();
    const tiles = getTiles();
    const range = getAttackRange(unit);
    const title = tr(`[Pillage] 略奪先を選択 - ${unit.label ?? "戦略爆撃機"} (攻撃距離 ${range})`, `[Pillage] Choose Pillage Target - ${unit.label ?? "Strategic Bomber"} (attack range ${range})`);

    const targetsByKey = new Map();
    for (const t of findPillageTargets(player, baseTx, baseTz, range, config, tiles)) {
        targetsByKey.set(`${t.tx},${t.tz}`, t);
    }

    const resolveMarker = (tx, tz) => {
        const info = targetsByKey.get(`${tx},${tz}`);
        if (!info) return null;
        return { icon: "textures/ui/monitor/attack_target", name: tr(`§c[Pillage] 略奪: ${info.label}`, `§c[Pillage] Pillage: ${info.label}`), lore: null };
    };
    const onSelect = async (tx, tz) => { (await import("./commands.js")).cmdAirPillage(player, baseTx, baseTz, unitIndex, tx, tz); };

    await openUnitPickerMonitor(player, title, baseTx, baseTz, resolveMarker, onSelect, [
        tr("§7矢印ボタンで表示範囲を移動できます。", "§7Use the arrow buttons to move the view."),
        tr("§7赤色のマスが略奪可能な対象(敵国の施設・完成済み区域)です。", "§7Red tiles are pillage targets (enemy facilities/completed districts)."),
        tr(`§7HP: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}(略奪には最大値の${Math.round(PILLAGE_MIN_HP_RATIO * 100)}%以上が必要)`, `§7HP: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100} (pillaging requires at least ${Math.round(PILLAGE_MIN_HP_RATIO * 100)}% of max)`),
    ], () => openAirUnitActionMenu(player, baseTx, baseTz, unitIndex));
}

/**
 * 移設先を選ぶメニュー。戦闘/宗教ユニットの移動・攻撃と同じく、プレイヤー個人の設定
 * (UNIT_ACTION_UI_STYLE_KEY)で文字リスト版/モニター版を振り分ける窓口。
 */
async function openAirRebaseMenu(player, baseTx, baseTz, unitIndex) {
    await dispatchByUnitActionStyle(player, baseTx, baseTz, openAirRebaseMenuList, openAirRebaseMenuMonitor, unitIndex);
}

/** 移設先を、航続距離内かつ空き枠のある自国都市の一覧から選ぶ(文字リスト版)。 */
async function openAirRebaseMenuList(player, baseTx, baseTz, unitIndex) {
    const tile = getTile(baseTx, baseTz);
    const unit = getBasedAirUnits(tile?.city)[unitIndex];
    if (!unit || unit.ownerId !== player.id) { await openAirbaseUnitsMenu(player); return; }

    const tiles = getTiles();
    const items = [];
    for (const key in tiles) {
        const t = tiles[key];
        if (!t.city || t.ownerId !== player.id || key === `${baseTx},${baseTz}`) continue;
        const [tx, tz] = key.split(",").map(Number);
        if (tileDistance(baseTx, baseTz, tx, tz) > (unit.movement ?? 0)) continue;
        const capacity = getAirbaseCapacity(t.city, key, tiles);
        const based = getBasedAirUnits(t.city).length;
        if (based >= capacity) continue;
        items.push({ text: tr(`[Rebase] (${tx}, ${tz}) 【${t.city.name}】 空き枠: ${based}/${capacity}`, `[Rebase] (${tx}, ${tz}) [${t.city.name}] Slots: ${based}/${capacity}`), action: { tx, tz } });
    }

    const body = [tr(`${unit.label ?? "航空ユニット"} の移設先(航続距離: ${unit.movement ?? 0})`, `Rebase destinations for ${unit.label ?? "air unit"} (range: ${unit.movement ?? 0})`)];
    if (items.length === 0) body.push(tr("§7移設可能な航空基地(空き枠のある自国都市)が航続距離内にありません。", "§7No airbase to rebase to (your city with free slots) within range."));

    await showPaginatedMenu(
        getRealPlayer(player),
        tr("[Rebase] 移設先を選択", "[Rebase] Choose Destination"),
        body.join("\n"),
        items,
        async (action) => { (await import("./commands.js")).cmdRebaseAirUnit(player, baseTx, baseTz, unitIndex, action.tx, action.tz); },
        async () => { await openAirUnitActionMenu(player, baseTx, baseTz, unitIndex); },
    );
}

/**
 * 移設先を、openUnitPickerMonitorを使ったグリッド画面から選ぶ(モニター版)。
 * 移設可能な自国都市はmove_reachableマーカー(白枠+ミント色。移動系アクションの色)で強調し、
 * 選ぶとその場でcmdRebaseAirUnitを呼ぶ。
 */
async function openAirRebaseMenuMonitor(player, baseTx, baseTz, unitIndex) {
    const tile = getTile(baseTx, baseTz);
    const unit = getBasedAirUnits(tile?.city)[unitIndex];
    if (!unit || unit.ownerId !== player.id) { await openAirbaseUnitsMenu(player); return; }

    const tiles = getTiles();
    const title = tr(`[Rebase] 移設先を選択 - ${unit.label ?? "航空ユニット"} (航続距離 ${unit.movement ?? 0})`, `[Rebase] Choose Destination - ${unit.label ?? "air unit"} (range ${unit.movement ?? 0})`);

    const destinationsByKey = new Map();
    for (const key in tiles) {
        const t = tiles[key];
        if (!t.city || t.ownerId !== player.id || key === `${baseTx},${baseTz}`) continue;
        const [tx, tz] = key.split(",").map(Number);
        if (tileDistance(baseTx, baseTz, tx, tz) > (unit.movement ?? 0)) continue;
        const capacity = getAirbaseCapacity(t.city, key, tiles);
        const based = getBasedAirUnits(t.city).length;
        if (based >= capacity) continue;
        destinationsByKey.set(key, { name: t.city.name, based, capacity });
    }

    const resolveMarker = (tx, tz) => {
        const info = destinationsByKey.get(`${tx},${tz}`);
        if (!info) return null;
        return {
            icon: "textures/ui/monitor/move_reachable",
            name: tr(`§a[Rebase] 移設: 【${info.name}】`, `§a[Rebase] Rebase to: [${info.name}]`),
            lore: [tr(`§7空き枠: ${info.based}/${info.capacity}`, `§7Slots: ${info.based}/${info.capacity}`)],
        };
    };
    const onSelect = async (tx, tz) => { (await import("./commands.js")).cmdRebaseAirUnit(player, baseTx, baseTz, unitIndex, tx, tz); };

    await openUnitPickerMonitor(player, title, baseTx, baseTz, resolveMarker, onSelect, [
        tr("§7矢印ボタンで表示範囲を移動できます。", "§7Use the arrow buttons to move the view."),
        tr("§7ミント色のマスが移設可能な自国の航空基地です。", "§7Mint-colored tiles are your airbases you can rebase to."),
    ], () => openAirUnitActionMenu(player, baseTx, baseTz, unitIndex));
}

/**
 * ⛪ 宗教メニュー。
 * ・未創始: 国家全体の信仰力の進捗(現在値/100)と、聖地の有無を表示。条件を満たせば創始できる。
 * ・創始済み: 宗教名の表示・変更、国家の宗教状況(自国の宗教が国家主流かどうか)を表示。
 */
async function openReligionMenu(player) {
    const realPlayer = getRealPlayer(player);
    const allTiles = getTiles();
    const playerCities = [];
    for (const key in allTiles) {
        if (allTiles[key].ownerId === player.id && allTiles[key].city) {
            playerCities.push({ key, tile: allTiles[key] });
        }
    }

    if (!hasFoundedReligion(player)) {
        const totalFaith = getTotalCivFaith(playerCities);
        const hasSacredSite = Object.values(allTiles).some(t => isSacredSiteTile(t, player.id));
        const check = canFoundReligion(player, player.id, playerCities, allTiles);

        const body = [
            tr(`§f国家全体の信仰力: §d[Faith] ${Math.floor(totalFaith)} / 100`, `§fFaith across your civ: §d[Faith] ${Math.floor(totalFaith)} / 100`),
            tr(`§f聖地: ${hasSacredSite ? "§aあり" : "§cなし"}`, `§fHoly Site: ${hasSacredSite ? "§aYes" : "§cNo"}`),
        ];
        if (!check.ok) body.push(`§7${check.message}`);

        const buttons = [];
        if (check.ok) buttons.push({ text: tr("[Religion] 宗教を創始する", "[Religion] Found a religion"), action: "found" });
        buttons.push({ text: tr("戻る", "Back"), action: null });

        const action = await chooseAction(player, tr("[Religion] 宗教", "[Religion] Religion"), body.join("\n"), buttons);
        if (action === undefined) return;

        if (action === "found") (await import("./commands.js")).cmdFoundReligion(player);
        else await openMainMenu(player);
        return;
    }

    const religionName = getReligionName(player) ?? tr("無名の宗教", "Nameless Religion");
    const nationalReligion = getNationalDominantReligion(playerCities);
    const nationalText = nationalReligion === player.id
        ? tr("§a自国の宗教が国家の主流です", "§aYour religion is dominant in your civ")
        : (nationalReligion ? tr("§c他国の宗教が国家の主流になっています", "§cA foreign religion is dominant in your civ") : tr("§7まだどの宗教も都市の過半数を占めていません", "§7No religion holds a majority of cities yet"));

    const body = [
        tr(`§f宗教名: §d${religionName}`, `§fReligion: §d${religionName}`),
        tr(`§f国家の状況: ${nationalText}`, `§fCiv status: ${nationalText}`),
        tr(`§f保有都市: ${playerCities.length}`, `§fCities owned: ${playerCities.length}`),
    ];

    const buttons = [
        { text: tr("[Rename] 宗教の名前を変更する", "[Rename] Rename religion"), action: "rename" },
        { text: tr("戻る", "Back"), action: null },
    ];

    const action = await chooseAction(player, `[Religion] ${religionName}`, body.join("\n"), buttons);
    if (action === undefined) return;

    if (action === "rename") {
        const renameForm = new ModalFormData().title(tr("宗教の名前を変更", "Rename Religion")).textField(tr("新しい名前", "New name"), religionName, { defaultValue: religionName });
        const renameRes = await renameForm.show(realPlayer);
        if (renameRes.canceled) await openReligionMenu(player);
        else {
            const newName = renameRes.formValues[0];
            if (newName && newName.trim() !== "") (await import("./commands.js")).cmdRenameReligion(player, newName.trim());
        }
    } else {
        await openMainMenu(player);
    }
}

/** 🏛️ 区域専用の建造物(社など)の建設メニュー。区域が完成しているマスで表示する。 */
async function openDistrictBuildingMenu(player, tx, tz) {
    const tile = getTile(tx, tz);
    if (!tile?.district) { await openMainMenu(player); return; }

    const allTiles = getTiles();
    const cityKey = resolveOwningCityKey(tx, tz, tile, player.id, allTiles);
    const city = cityKey ? allTiles[cityKey]?.city : null;

    const body = [tr(`(${tx}, ${tz}) の【${tile.district.label ?? tile.district.id}】に建設する建造物を選んでください。`, `Choose a building to construct in [${tile.district.label ?? tile.district.id}] at (${tx}, ${tz}).`), tr("§7建設には帰属都市の生産力を複数ターンかけて使います。", "§7Construction uses the owning city's production over several turns.")];
    // 💡 原子力発電所の老朽化リスク(§24)。事故の抽選と同じ関数で計算する。
    if (city?.nuclearPowerPlant) {
        const age = city.nuclearPowerPlantAge ?? 0;
        const risk = getMeltdownRisk(age);
        body.push(tr(`§c[Reactor] 原子力発電所 稼働年数:${age}ターン(事故発生率:約${risk}%、プロジェクト「原子炉の再稼働」でリセット可)`, `§c[Reactor] Nuclear Power Plant age: ${age} turns (accident chance: ~${risk}%, reset with the "Restart Reactor" project)`));
    }
    const items = [];

    for (const id of getDistrictBuildingIds()) {
        const def = getDistrictBuildingDef(id);
        const check = canStartDistrictBuilding(tile, id, player.id, city, player);
        if (!check.ok) {
            if (def.requiresTechnology && !hasCompletedProgress(player, "technology", def.requiresTechnology)) {
                const techDef = getDefinition("technology", def.requiresTechnology);
                body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 技術【${techDef?.label ?? def.requiresTechnology}】が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires the technology [${techDef?.label ?? def.requiresTechnology}]`));
            } else if (def.requiresCivic && !hasCompletedProgress(player, "civic", def.requiresCivic)) {
                const civicDef = getDefinition("civic", def.requiresCivic);
                body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 社会制度【${civicDef?.label ?? def.requiresCivic}】が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires the civic [${civicDef?.label ?? def.requiresCivic}]`));
            } else {
                body.push(`§7${def.icon} ${def.label}: ${check.message}`);
            }
            continue;
        }
        // 💡 発電所3種はexclusiveGroupで排他(§24)。既に別の発電所が有効な状態でもここには
        //    候補として出るため、選ぶと置き換わることが分かるよう注記する。
        const replaceNote = def.exclusiveGroup && getDistrictBuildingIds().some(
            (otherId) => otherId !== id && getDistrictBuildingDef(otherId).exclusiveGroup === def.exclusiveGroup && city?.[otherId]
        ) ? tr(" §c(既存の発電所と置き換え)", " §c(replaces the existing power plant)") : "";
        items.push({ text: tr(`${def.icon} ${def.label} (コスト:${def.cost})${replaceNote}`, `${def.icon} ${def.label} (Cost: ${def.cost})${replaceNote}`), action: id, cell: { name: def.label, sub: replaceNote ? tr(`コスト${def.cost} §c置き換え`, `Cost ${def.cost} §cswap`) : tr(`コスト${def.cost}`, `Cost ${def.cost}`) } });
    }
    if (items.length === 0) body.push(tr("§7現在建設できる建造物がありません。", "§7No buildings can be constructed right now."));

    await showPaginatedMenu(
        getRealPlayer(player), tr("[District] 区域専用の建造物", "[District] District Buildings"), body.join("\n"), items,
        async (buildingId) => { (await import("./commands.js")).cmdStartDistrictBuilding(player, buildingId); },
        async () => { await openMainMenu(player); },
    );
}

/** 🙏 都市の信仰力で宗教ユニットを購入するメニュー。社を持つ自分の都市で表示する。 */
async function openBuyReligiousUnitMenu(player, tx, tz) {
    const tile = getTile(tx, tz);
    if (!tile?.city) { await openMainMenu(player); return; }

    const body = [tr(`【${tile.city.name}】の信仰力(${Math.floor(tile.city.faithStorage ?? 0)})で購入する宗教ユニットを選んでください。`, `Choose a religious unit to buy with the faith of [${tile.city.name}] (${Math.floor(tile.city.faithStorage ?? 0)}).`)];
    const items = [];

    for (const id of getReligiousUnitIds()) {
        const def = getReligiousUnitDef(id);
        if (def.requiresBuilding && !tile.city[def.requiresBuilding]) {
            body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 建造物が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires a building`));
            continue;
        }
        if (def.requiresInquisitionStarted && !hasStartedInquisition(player)) {
            body.push(tr(`§7[Locked] ${def.icon} ${def.label}: 審問の開始が必要`, `§7[Locked] ${def.icon} ${def.label}: Requires starting the Inquisition`));
            continue;
        }
        if (tile.religiousUnit) { body.push(tr(`§7${def.icon} ${def.label}: このマスには既に宗教ユニットがいます`, `§7${def.icon} ${def.label}: There is already a religious unit on this tile`)); continue; }
        const cost = getReligiousUnitCost(player, def);
        if ((tile.city.faithStorage ?? 0) < cost) { body.push(tr(`§7${def.icon} ${def.label}: 信仰力が足りません(必要:${cost})`, `§7${def.icon} ${def.label}: Not enough faith (needed: ${cost})`)); continue; }
        items.push({ text: tr(`${def.icon} ${def.label} (信仰力:${cost})`, `${def.icon} ${def.label} (Faith: ${cost})`), action: id });
    }
    if (items.length === 0) body.push(tr("§7現在購入できる宗教ユニットがありません。", "§7No religious units can be bought right now."));

    await showPaginatedMenu(
        getRealPlayer(player), tr("[Faith] 宗教ユニットを購入", "[Faith] Buy Religious Unit"), body.join("\n"), items,
        async (unitId) => { (await import("./commands.js")).cmdBuyReligiousUnit(player, unitId); },
        async () => { await openMainMenu(player); },
    );
}

/**
 * 現在位置の宗教ユニットが移動できるマスを表示する。openCombatUnitMoveMenuと同じく、
 * プレイヤー個人の設定(UNIT_ACTION_UI_STYLE_KEY)で文字リスト版/モニター版を振り分ける窓口。
 */
async function openReligiousUnitMoveMenu(player, fromTx, fromTz) {
    await dispatchByUnitActionStyle(player, fromTx, fromTz, openReligiousUnitMoveMenuList, openReligiousUnitMoveMenuMonitor);
}

/** 現在位置の宗教ユニットが移動できるマスを一覧表示する(戦闘ユニットの移動メニューと同型、文字リスト版)。 */
async function openReligiousUnitMoveMenuList(player, fromTx, fromTz) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { await openMainMenu(player); return; }

    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    const items = [];
    const body = [tr(`${unit.label ?? "宗教ユニット"}  HP: ${unit.hp ?? 0}/${unit.maxHp ?? 100}  布教力: ${unit.evangelismPower ?? 0}`, `${unit.label ?? "Religious unit"}  HP: ${unit.hp ?? 0}/${unit.maxHp ?? 100}  Spread: ${unit.evangelismPower ?? 0}`), tr(`残り移動力: ${remaining}`, `Movement left: ${remaining}`)];
    const config = getMapConfig();
    const tiles = getTiles();

    if (remaining > 0 && config) {
        for (let dz = -remaining; dz <= remaining; dz++) {
            for (let dx = -remaining; dx <= remaining; dx++) {
                const tx = fromTx + dx;
                const tz = fromTz + dz;
                const distance = tileDistance(fromTx, fromTz, tx, tz);
                if (distance === 0 || distance > remaining) continue;
                if (tx < 0 || tz < 0 || tx >= config.width || tz >= config.height) continue;
                const tile = tiles[`${tx},${tz}`];
                if (!tile || tile.religiousUnit) continue;
                items.push({ text: tr(`(${tx}, ${tz})${tile.city ? ` | 都市: ${tile.city.name}` : ""}`, `(${tx}, ${tz})${tile.city ? ` | City: ${tile.city.name}` : ""}`), action: { tx, tz } });
            }
        }
    } else {
        body.push(tr("§7移動力が残っていません。次の自分のターン開始時に回復します。", "§7No movement left. It recovers at the start of your next turn."));
    }

    await showPaginatedMenu(
        getRealPlayer(player), tr("[Missionary] 移動", "[Missionary] Move"), body.join("\n"), items,
        async (action) => { (await import("./commands.js")).cmdMoveReligiousUnit(player, fromTx, fromTz, action.tx, action.tz); },
        async () => { await openMainMenu(player); },
    );
}

/**
 * 現在位置の宗教ユニットが移動できるマスを、openUnitPickerMonitorを使ったグリッド画面から
 * 選ぶ(モニター版)。移動可能なマス(距離が移動力以内かつ他の宗教ユニットがいない)は
 * move_reachableマーカーで強調する。
 */
async function openReligiousUnitMoveMenuMonitor(player, fromTx, fromTz) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { await openMainMenu(player); return; }

    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    const title = tr(`[Missionary] 移動 - ${unit.label ?? "宗教ユニット"} (残り移動力 ${remaining})`, `[Missionary] Move - ${unit.label ?? "Religious unit"} (movement left ${remaining})`);

    const resolveMarker = (tx, tz, tile) => {
        const distance = tileDistance(fromTx, fromTz, tx, tz);
        if (distance === 0 || distance > remaining || tile.religiousUnit) return null;
        const cityText = tile.city ? tr(` | 都市: ${tile.city.name}`, ` | City: ${tile.city.name}`) : "";
        return { icon: "textures/ui/monitor/move_reachable", name: tr(`§a[Here] ここへ移動 (${tx}, ${tz})${cityText}`, `§a[Here] Move here (${tx}, ${tz})${cityText}`), lore: [tr(`§7距離: ${distance}`, `§7Distance: ${distance}`)] };
    };
    const onSelect = async (tx, tz) => { (await import("./commands.js")).cmdMoveReligiousUnit(player, fromTx, fromTz, tx, tz); };

    await openUnitPickerMonitor(player, title, fromTx, fromTz, resolveMarker, onSelect, [
        tr("§7矢印ボタンで表示範囲を移動できます。", "§7Use the arrow buttons to move the view."),
        tr("§7ミント色のマスが移動可能な範囲です。", "§7Mint-colored tiles are within movement range."),
    ], () => openMainMenu(player));
}

/** 隣接する都市への布教先を一覧表示する。 */
async function openProselytizeMenu(player, fromTx, fromTz) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { await openMainMenu(player); return; }

    const body = [tr(`${unit.label ?? "宗教ユニット"} の布教力: ${unit.evangelismPower ?? 0}`, `Spread charges of ${unit.label ?? "religious unit"}: ${unit.evangelismPower ?? 0}`)];
    const items = [];

    if (unit.hasProselytizedThisTurn) {
        body.push(tr("§7この宗教ユニットは今ターン既に布教しました。(1ターン1回まで。次の自分のターンで再度布教できます)", "§7This religious unit has already spread religion this turn. (Once per turn; it can spread again on your next turn)"));
    } else {
        const tiles = getTiles();
        for (const { tx, tz, tile } of getAdjacentTileEntries(fromTx, fromTz, tiles)) {
            if (tile.city) items.push({ text: tr(`[Religion] (${tx}, ${tz}) | 都市: ${tile.city.name}`, `[Religion] (${tx}, ${tz}) | City: ${tile.city.name}`), action: { tx, tz } });
        }
        body.push(tr("§7布教先の都市を選んでください(布教力を1消費します)。", "§7Choose a city to spread to (uses 1 spread charge)."));
        if (items.length === 0) body.push(tr("§7隣接する都市がありません。", "§7There are no adjacent cities."));
    }

    await showPaginatedMenu(
        getRealPlayer(player), tr("[Faith] 布教する", "[Faith] Spread Religion"), body.join("\n"), items,
        async (action) => { (await import("./commands.js")).cmdProselytize(player, fromTx, fromTz, action.tx, action.tz); },
        async () => { await openMainMenu(player); },
    );
}

/**
 * 現在位置の宗教ユニットが攻撃できるマスを表示する。openCombatUnitMoveMenuと同じく、
 * プレイヤー個人の設定(UNIT_ACTION_UI_STYLE_KEY)で文字リスト版/モニター版を振り分ける窓口。
 */
async function openReligiousUnitAttackMenu(player, fromTx, fromTz) {
    await dispatchByUnitActionStyle(player, fromTx, fromTz, openReligiousUnitAttackMenuList, openReligiousUnitAttackMenuMonitor);
}

/** 隣接する敵の宗教ユニットへの攻撃先を一覧表示する(使徒・審問官など canAttack:true のユニットのみ、文字リスト版)。 */
async function openReligiousUnitAttackMenuList(player, fromTx, fromTz) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { await openMainMenu(player); return; }

    const def = getReligiousUnitDef(unit.id);
    const body = [tr(`${unit.label ?? "宗教ユニット"}  宗教戦闘力: ${unit.religiousCombatStrength ?? 0}`, `${unit.label ?? "Religious unit"}  Religious strength: ${unit.religiousCombatStrength ?? 0}`)];
    const items = [];

    if (!def?.canAttack) {
        body.push(tr("§7このユニットは敵の宗教ユニットを攻撃できません。", "§7This unit cannot attack enemy religious units."));
    } else if (unit.hasAttackedThisTurn) {
        body.push(tr("§7この宗教ユニットは今ターン既に攻撃しました。(1ターン1回まで)", "§7This religious unit has already attacked this turn. (Once per turn)"));
    } else {
        const tiles = getTiles();
        for (const { tx, tz, tile } of getAdjacentTileEntries(fromTx, fromTz, tiles)) {
            if (tile.religiousUnit && tile.religiousUnit.ownerId !== player.id) {
                const enemy = tile.religiousUnit;
                items.push({
                    text: tr(`[Combat] (${tx}, ${tz}) | ${enemy.ownerName ?? "?"}の${enemy.label ?? "宗教ユニット"} (HP:${Math.max(0, enemy.hp ?? 0)}/${enemy.maxHp ?? 100})`, `[Combat] (${tx}, ${tz}) | ${enemy.ownerName ?? "?"}'s ${enemy.label ?? "religious unit"} (HP:${Math.max(0, enemy.hp ?? 0)}/${enemy.maxHp ?? 100})`),
                    action: { tx, tz },
                });
            }
        }
        body.push(tr("§7攻撃対象を選んでください(反撃はありません)。", "§7Choose a target (there is no counterattack)."));
        if (items.length === 0) body.push(tr("§7隣接するマスに敵の宗教ユニットがいません。", "§7There are no enemy religious units on adjacent tiles."));
    }

    await showPaginatedMenu(
        getRealPlayer(player), tr("[Combat] 宗教ユニットで攻撃", "[Combat] Attack with Religious Unit"), body.join("\n"), items,
        async (action) => { (await import("./commands.js")).cmdAttackReligiousUnit(player, fromTx, fromTz, action.tx, action.tz); },
        async () => { await openMainMenu(player); },
    );
}

/**
 * 隣接する敵の宗教ユニットへの攻撃先を、openUnitPickerMonitorを使ったグリッド画面から選ぶ
 * (モニター版)。宗教ユニットの攻撃は常に隣接マスのみ(getAdjacentTileEntries)なので、
 * 攻撃可能なマーカー(attack_target)が付くのは周囲8マスのうち条件を満たすものだけになる。
 */
async function openReligiousUnitAttackMenuMonitor(player, fromTx, fromTz) {
    const source = getTile(fromTx, fromTz);
    const unit = source?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { await openMainMenu(player); return; }

    const def = getReligiousUnitDef(unit.id);
    const title = tr(`[Combat] 宗教ユニットで攻撃 - ${unit.label ?? "宗教ユニット"}`, `[Combat] Attack with Religious Unit - ${unit.label ?? "Religious unit"}`);

    const targetsByKey = new Map();
    if (def?.canAttack && !unit.hasAttackedThisTurn) {
        const tiles = getTiles();
        for (const { tx, tz, tile } of getAdjacentTileEntries(fromTx, fromTz, tiles)) {
            if (tile.religiousUnit && tile.religiousUnit.ownerId !== player.id) {
                targetsByKey.set(`${tx},${tz}`, tile.religiousUnit);
            }
        }
    }

    const resolveMarker = (tx, tz) => {
        const enemy = targetsByKey.get(`${tx},${tz}`);
        if (!enemy) return null;
        return {
            icon: "textures/ui/monitor/attack_target",
            name: tr(`§c[Combat] 攻撃: ${enemy.ownerName ?? "?"}の${enemy.label ?? "宗教ユニット"}`, `§c[Combat] Attack: ${enemy.ownerName ?? "?"}'s ${enemy.label ?? "religious unit"}`),
            lore: [`§7HP: ${Math.max(0, enemy.hp ?? 0)}/${enemy.maxHp ?? 100}`],
        };
    };
    const onSelect = async (tx, tz) => { (await import("./commands.js")).cmdAttackReligiousUnit(player, fromTx, fromTz, tx, tz); };

    const usageLore = [tr("§7矢印ボタンで表示範囲を移動できます。", "§7Use the arrow buttons to move the view."), tr("§7赤色のマスが攻撃可能な対象です(反撃はありません)。", "§7Red tiles are targets you can attack (there is no counterattack).")];
    if (!def?.canAttack) usageLore.push(tr("§7このユニットは敵の宗教ユニットを攻撃できません。", "§7This unit cannot attack enemy religious units."));
    else if (unit.hasAttackedThisTurn) usageLore.push(tr("§7この宗教ユニットは今ターン既に攻撃しました。(1ターン1回まで)", "§7This religious unit has already attacked this turn. (Once per turn)"));

    await openUnitPickerMonitor(player, title, fromTx, fromTz, resolveMarker, onSelect, usageLore, () => openMainMenu(player));
}