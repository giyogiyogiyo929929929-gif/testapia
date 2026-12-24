// commands.js
import { world, system, BlockPermutation, PlayerPermissionLevel, CustomCommandStatus, CustomCommandParamType, CommandPermissionLevel } from "@minecraft/server";
import { generateMap, TERRAIN_TYPES, worldToTile, TILE_SIZE, RESOURCE_TYPES, ASSUMED_SIMULATION_RANGE_BLOCKS, isImpassableTerrain, isWaterTerrain } from "./mapGen.js";
import { getMapConfig, setMapConfig, getTile, setTile, resetAll, setTiles, getTiles, broadcast, getMatchSettings, getMapGenSettings, claimWonder, releaseWonder } from "./state.js";
import { CITY_PROJECTS, canUseCityProject, getCityProject, forgetTileBlocks, joinGame, turnInfoText, isPlayersTurn, endGame, getTurnState, setTurnState, getCityCurrentYields, resolveMissileImpact, getPlayerColor, checkAndAnnounceVictory, connectTradeRoutes, isAlliedOrSameCiv, findInterceptingAntiAirCity } from "./turns.js";
import { PRODUCTION_DEFS, canStartProduction, startProduction, cancelProduction, tickProduction, addWorkers, consumeWorkerAction, hasAvailableWorkerAction, getProductionIds, RUSH_BUY_GOLD_PER_PRODUCTION, getUnitUpgrade, announceSpaceStart, loseSpaceProgram } from "./production.js";
import { getDefinition, getKindLabel, startProgress, getDefinitions, getGreatPersonPoints, recruitGreatPerson, grantProgressPoints, GREAT_PERSON_THRESHOLD } from "./progression.js";
import { hasDiplomaticAgreement, signAgreement, isAtWar } from "./diplomacy.js";
import {
    getAttackRange, resolveCombat, tileDistance, canUnitEnterTerrain, canUnitEnterOwnership,
    canUnitEnterCityTile, isFallenEnemyCityTile, countFlankingAllies, getFlankingBonus, getReachablePositions,
    getAttackableTargets, getAttackableCityTargets, getCityCombatStrength, getBestRangedCombatStrength,
    resolveCityAttack, resolveCityRangedAttack, resolveAirPatrolInterception, isMeleeUnitClass,
    CITY_MAX_HP, WALL_MAX_HP, CITY_RANGED_ATTACK_RANGE,
} from "./combat.js";
import {
    getAirbaseCapacity, getBasedAirUnits, addBasedAirUnit, removeBasedAirUnit, findInterceptingPatrolUnit,
    PILLAGE_MIN_HP_RATIO, canAirUnitPatrol,
} from "./airbase.js";
import { addVirtualCiv, getControllableCivs, getActiveCivId, setActiveCivId, getActingPlayer, getOnlinePlayerById, getRealPlayer, getCivStorageHandle, resolveCivName } from "./civs.js";
import { getFacilityDef, canInstallFacility, installFacility, getFacilityIds } from "./facilities.js";
import { resolveOwningCityKey, hasFreshWaterNeighbor } from "./adjacency.js";
import { MIN_CITY_SPACING, isFarEnoughFromCities, listCityPositions } from "./citySpacing.js";
import { findPillageTarget, getDistrictDef, canStartDistrict, startDistrictConstruction, getDistrictBuildingDef, canStartDistrictBuilding, startDistrictBuildingConstruction, getDistrictIds, getDistrictBuildingIds, DISTRICT_BUILDING_DEFS } from "./districts.js";
import {
    getReligiousUnitDef, hasFoundedReligion, getReligionName, setReligionName,
    canFoundReligion, foundReligion, calculateProselytizePressure, addReligiousPressure,
    getReligiousUnitIds, getReligiousUnitCost, incrementReligiousUnitPurchaseCount,
    hasStartedInquisition, startInquisition, suppressOtherReligions, resolveReligiousAttack,
    applyReligiousKillPressureShift,
} from "./religion.js";
import { openMainMenu } from "./ui.js";
import { refreshUnitLabelAt, clearAllUnitLabels } from "./unitLabels.js";
import { clearAllUnitModels, animateUnitModelMove } from "./unitModels.js";
// 💡 bots.js は cmdClaim/cmdSettle/cmdBuyRights/cmdStartProduction をBotの行動再現に使うため
//    このファイルを import する(相互import)。実際の呼び出しは関数本体の中でのみ行われるため
//    (モジュール評価順に依存しない)ESモジュールとして安全に解決される。詳細は bots.js を参照。
import { startGameAuto, endTurnAuto, forceEndTurnAuto, addBot } from "./bots.js";
import { tr, bilingual, localizeFor, sendLocalized, broadcastLocalized, setPlayerLang, getPlayerLang, LANGS } from "./i18n.js";

// 💡 都市名の命名プール
const CITY_NAMES_POOL = [
    tr("ローマ", "Rome"), tr("カルタゴ", "Carthage"), tr("アレクサンドリア", "Alexandria"), tr("アテネ", "Athens"), tr("バビロン", "Babylon"), tr("スパルタ", "Sparta"), 
    tr("ペルセポリス", "Persepolis"), tr("テノチティトラン", "Tenochtitlan"), tr("クスコ", "Cusco"), tr("長安", "Chang'an"), tr("京都", "Kyoto"), tr("ロンドン", "London"), 
    tr("パリ", "Paris"), tr("ベルリン", "Berlin"), tr("モスクワ", "Moscow"), tr("ワシントン", "Washington"), tr("イスタンブール", "Istanbul"), tr("カイロ", "Cairo"),
    tr("青森", "Aomori")
];

function isOperator(player) {
    return player.playerPermissionLevel === PlayerPermissionLevel.Operator;
}

function reply(player, text) { sendLocalized(player, text); }

/**
 * `title @a ...` の言語対応版。受け手ごとの言語に解決し、各プレイヤー自身(@s)宛てに実行する。
 * Botのダミー(runCommandが空実装)から呼ばれた場合は、従来通り演出を行わない。
 */
function runTitleForAll(player, command) {
    if (player?.isBot) return;
    for (const p of world.getAllPlayers()) {
        p.runCommand(localizeFor(p, command).replace(/^title @a /, "title @s "));
    }
}

/**
 * title/playsound(`@a`宛て、=全員に届く演出)は、world.sendMessage() と同じく
 * 行動ログの一種として扱う。試合の設定(getMatchSettings().logsEnabled)がオフの間は、
 * これらの演出も一切実行しない(broadcast()と同じ基準。全員Botの対戦を放置観戦している
 * 時に、OP自身やスペクテイターの操作分までタイトル演出・効果音が鳴り続けるのを防ぐ)。
 */
function broadcastEffect(fn) {
    if (getMatchSettings().logsEnabled) fn();
}

world.beforeEvents.chatSend.subscribe(async (ev) => {
    const { sender: realPlayer, message } = ev;
    const player = getActingPlayer(realPlayer);

    if (message === '.missile') {
        ev.cancel = true;
        await Promise.resolve();
        const tiles = getTiles();
        let capitalKey = null;
        for (const key in tiles) {
            if (tiles[key].ownerId === player.id && tiles[key].city && tiles[key].city.isCapital) { capitalKey = key; break; }
        }
        const capitalTile = tiles[capitalKey];
        const city = capitalTile.city;
        city.missiles = 999;
        const [cx, cz] = capitalKey.split(",");
        setTile(parseInt(cx, 10), parseInt(cz, 10), capitalTile);
        reply(player, tr(`§c[Missile][Complete]【${city.name}】ミサイルチート発動！ (在庫: ${city.missiles}発)`, `§c[Missile][Complete] [${city.name}] Missile cheat activated! (Stock: ${city.missiles})`));
    }
    if (message === '.nuke') {
        ev.cancel = true;
        await Promise.resolve();
        const config = getMapConfig();
        for (let i = 0; i < config.width; i++) {
            for (let z = 0; z < config.height; z++) {
                cmdLaunchMissile(player, i, z, { destroysCity: true });
            }
            
        }
        broadcast(tr(`§cミサイルの嵐！`, `§cMissile storm!`));
    }
})

function cmdHelp(player) {
    // 💡 選べるIDは定義から並べる(新しい生産物などを増やしても、ここは変更不要)。
    const ids = (list) => list.join("|");
    reply(player, [
        tr("§6--- Civ Tactics コマンド一覧 ---", "§6--- Civ Tactics Commands ---"),
        tr("§7(スラッシュコマンド入力時、コマンド名・引数はタブ補完/候補表示が効きます)", "§7(When typing slash commands, command names and arguments support tab completion/suggestions)"),
        tr("§e/civ:generate <幅> <高さ> §f: マップ生成(OPのみ)", "§e/civ:generate <width> <height> §f: Generate the map (OP only)"),
        tr("§e/civ:join §f: ゲームに参加", "§e/civ:join §f: Join the game"),
        tr("§d/civ:joinall §f: ワールドにいる全プレイヤーを一括で参加待機状態にする(OPのみ)", "§d/civ:joinall §f: Put every player in the world on the waiting list at once (OP only)"),
        tr("§e/civ:start §f: ゲーム開始(OPのみ)", "§e/civ:start §f: Start the game (OP only)"),
        tr("§c/civ:end §f: ゲームをリセット(OPのみ)", "§c/civ:end §f: Reset the game (OP only)"),
        tr("§e/civ:endturn §f: 自分のターンを終了", "§e/civ:endturn §f: End your turn"),
        tr("§e/civ:forceendturn §f: (OP専用) 手番を強制的にスキップする(応答不能なプレイヤー対策)", "§e/civ:forceendturn §f: (OP only) Force-skip the current turn (for unresponsive players)"),
        tr("§e/civ:claim §f: 周囲の土地を領有 (コスト: 人口1)", "§e/civ:claim §f: Claim nearby land (cost: 1 population)"),
        tr("§e/civ:buyrights §f: 開拓権を獲得 (コスト: 首都人口2)", "§e/civ:buyrights §f: Acquire a settling right (cost: 2 capital population)"),
        tr("§e/civ:settle §f: 都市を建設 (コスト: 開拓権x1)", "§e/civ:settle §f: Found a city (cost: 1 settling right)"),
        tr(`§e/civ:build <${ids(getProductionIds())}> §f: 生産を開始(航空ユニットはマスではなく航空基地に配置される。§航空戦)`, `§e/civ:build <${ids(getProductionIds())}> §f: Start production (air units are placed in the airbase, not on a tile. See Air Combat)`),
        tr("§c/civ:cancelbuild §f: 進行中の生産を中止(蓄積分は次に引き継ぎ)", "§c/civ:cancelbuild §f: Cancel current production (accumulated progress carries over)"),
        tr("§6/civ:rushbuy §f: 進行中の生産をゴールドで即時購入(必要ゴールド = 残り必要生産力×3)", "§6/civ:rushbuy §f: Buy current production instantly with gold (gold needed = remaining production x3)"),
        tr("§6/civ:giftgold <国家ID> <金額> §f: 他国家にゴールドを贈与する", "§6/civ:giftgold <civ ID> <amount> §f: Gift gold to another civ"),
        tr("§e/civ:chop §f: 森林を伐採して住宅上限+1", "§e/civ:chop §f: Chop a forest for +1 housing"),
        tr(`§e/civ:install <${ids(getFacilityIds())}> §f: 足元の空き領有マスに施設を設置(労働者の行動回数を1消費)`, `§e/civ:install <${ids(getFacilityIds())}> §f: Build a facility on the empty owned tile under you (uses 1 worker action)`),
        tr(`§e/civ:district <${ids(getDistrictIds())}> §f: 足元の空き領有マスに区域の建設を開始(帰属都市の生産力を使用)`, `§e/civ:district <${ids(getDistrictIds())}> §f: Start building a district on the empty owned tile under you (uses the owning city's production)`),
        tr(`§e/civ:districtbuilding <${ids(getDistrictBuildingIds())}> §f: 足元の区域に専用の建造物を建設開始(帰属都市の生産力を使用)`, `§e/civ:districtbuilding <${ids(getDistrictBuildingIds())}> §f: Start a district building in the district under you (uses the owning city's production)`),
        tr("§e/civ:foundreligion §f: 宗教を創始する(国家全体の信仰力100以上、かつ聖地が必要)", "§e/civ:foundreligion §f: Found a religion (requires 100+ faith across your civ and a Holy Site)"),
        tr("§e/civ:renamereligion <名前> §f: 創始した宗教の名前を変更する", "§e/civ:renamereligion <name> §f: Rename the religion you founded"),
        tr(`§e/civ:buyreligious <${ids(getReligiousUnitIds())}> §f: 都市の信仰力を使って宗教ユニットを購入(社/大聖堂/審問の開始が必要。購入するたびにコスト+30)`, `§e/civ:buyreligious <${ids(getReligiousUnitIds())}> §f: Buy a religious unit with city faith (requires a Shrine/Cathedral/Inquisition. Cost +30 per purchase)`),
        tr("§e/civ:research <技術ID> §f: 技術の研究を開始する", "§e/civ:research <technology ID> §f: Start researching a technology"),
        tr("§e/civ:civic <社会制度ID> §f: 社会制度の研究を開始する", "§e/civ:civic <civic ID> §f: Start researching a civic"),
        tr("§c/civ:launch <x> <z> §f: 指定マスへミサイルを発射", "§c/civ:launch <x> <z> §f: Launch a missile at a tile"),
        tr("§e/civ:info §f: 現在の情報を表示", "§e/civ:info §f: Show current info"),
        tr("§e/civ:menu §f: メニューを開く", "§e/civ:menu §f: Open the menu"),
        tr("§e/civ:help §f: このコマンド一覧を表示", "§e/civ:help §f: Show this command list"),
        tr("§d/civ:addciv [名前] §f: ソロテスト用の国家を追加(OPのみ)", "§d/civ:addciv [name] §f: Add a civ for solo testing (OP only)"),
        tr("§d/civ:addbot [名前] §f: Botを追加し、ゲーム開始前であれば即座に参加させる(OPのみ)", "§d/civ:addbot [name] §f: Add a Bot and have it join right away if the game hasn't started (OP only)"),
        tr("§d/civ:switchciv [番号] §f: 操作中の国家を切り替える", "§d/civ:switchciv [number] §f: Switch the civ you control"),
        tr("§d/civ:civs §f: 操作できる国家の一覧を表示", "§d/civ:civs §f: List the civs you can control"),
        tr("§b/civ:lang [ja|en] §f: 表示言語を切り替える(自分だけに反映)", "§b/civ:lang [ja|en] §f: Change your display language (only affects you)"),
    ].join("\n"));
}

/**
 * 表示言語(i18n.js)の切り替え。プレイヤー本人の設定なので、操作中の仮想国家に関係なく実プレイヤーに保存する。
 * 引数を省略した場合は日本語/英語を交互に切り替える。
 */
export function cmdSetLanguage(realPlayer, lang) {
    const requested = typeof lang === "string" ? lang.trim().toLowerCase() : "";
    const next = requested || (getPlayerLang(realPlayer) === "en" ? "ja" : "en");
    if (!LANGS.includes(next)) {
        reply(realPlayer, tr(`§c不明な言語です: ${requested} (ja または en を指定してください)`, `§cUnknown language: ${requested} (use ja or en)`));
        return;
    }
    setPlayerLang(realPlayer, next);
    reply(realPlayer, tr("§a表示言語を日本語に切り替えました。", "§aDisplay language set to English."));
}

function cmdEndGame(player) {
    if (!isOperator(player)) { reply(player, tr("§cこのコマンドはOPのみ実行できます。", "§cOnly OPs can run this command.")); return; }
    // 💡 ゲームリセットは勝利メッセージ同様、行動ログの表示設定(logsEnabled)に関わらず
    //    常に表示する(broadcast()を使わずbroadcastLocalized()を直接呼ぶ)。
    broadcastLocalized(endGame(getRealPlayer(player).name).message);
}

/** ソロテスト用に、OPが自分で操作できる国家をもう一つ追加する。 */
function cmdAddCiv(realPlayer, name) {
    if (!isOperator(realPlayer)) { reply(realPlayer, tr("§cこのコマンドはOPのみ実行できます。", "§cOnly OPs can run this command.")); return; }
    const turn = getTurnState();
    if (turn.started) { reply(realPlayer, tr("§cゲーム開始後は国家を追加できません。ゲーム開始前に追加してください。", "§cCivs cannot be added after the game has started. Add them before starting.")); return; }

    const civ = addVirtualCiv(realPlayer, name);
    reply(realPlayer, tr(`§aテスト国家【${civ.name}】を追加しました。§e/civ:switchciv§aで操作を切り替え、§e/civ:join§aで参加させてください。`, `§aAdded test civ [${civ.name}]. Switch to it with §e/civ:switchciv§a and have it join with §e/civ:join§a.`));
}

/** 🛠 OP用: Botを追加し、ゲーム開始前であれば即座に参加させる。 */
function cmdAddBot(realPlayer, name) {
    if (!isOperator(realPlayer)) { reply(realPlayer, tr("§cこのコマンドはOPのみ実行できます。", "§cOnly OPs can run this command.")); return; }
    const result = addBot(realPlayer, name);
    reply(realPlayer, result.message);
}

/** 操作中の国家を切り替える(自分自身、または自分が追加したテスト国家のみ)。 */
function cmdSwitchCiv(realPlayer, arg) {
    const civs = getControllableCivs(realPlayer);
    if (civs.length <= 1) { reply(realPlayer, tr("§c切り替えられる国家がありません。§e/civ:addciv§cでテスト国家を追加してください。", "§cThere are no civs to switch to. Add a test civ with §e/civ:addciv§c.")); return; }

    let target = null;
    if (arg) {
        const idx = parseInt(arg, 10);
        target = (!isNaN(idx) && civs[idx - 1]) ? civs[idx - 1] : civs.find(c => c.id === arg);
    }

    if (!target) {
        const activeId = getActiveCivId(realPlayer);
        reply(realPlayer, [
            tr("§e操作中の国家を切り替えます。番号を指定してください(例: /civ:switchciv 2):", "§eSwitch the civ you control. Specify a number (e.g. /civ:switchciv 2):"),
            ...civs.map((c, i) => tr(`${i + 1}. ${c.name}${c.id === activeId ? " §a(操作中)" : ""}${c.isVirtual ? " §7(テスト国家)" : ""}`, `${i + 1}. ${c.name}${c.id === activeId ? " §a(controlling)" : ""}${c.isVirtual ? " §7(test civ)" : ""}`)),
        ].join("\n"));
        return;
    }

    const result = setActiveCivId(realPlayer, target.id);
    if (!result.ok) { reply(realPlayer, result.message); return; }
    reply(realPlayer, tr(`§a操作中の国家を【${target.name}】に切り替えました。`, `§aNow controlling [${target.name}].`));
}

/** 操作できる国家の一覧を表示する。 */
function cmdListCivs(realPlayer) {
    const civs = getControllableCivs(realPlayer);
    const activeId = getActiveCivId(realPlayer);
    reply(realPlayer, [
        tr("§e--- 操作できる国家一覧 ---", "§e--- Controllable Civs ---"),
        ...civs.map((c, i) => tr(`${i + 1}. ${c.name}${c.id === activeId ? " §a(操作中)" : ""}${c.isVirtual ? " §7(テスト国家)" : ""}`, `${i + 1}. ${c.name}${c.id === activeId ? " §a(controlling)" : ""}${c.isVirtual ? " §7(test civ)" : ""}`)),
    ].join("\n"));
}

export function cmdRenameCity(player, tx, tz, newName) {
    const tiles = getTiles();
    const tileKey = `${tx},${tz}`;
    const tile = tiles[tileKey];

    if (!tile || !tile.city) return;
    if (tile.ownerId !== player.id) {
        reply(player, tr("§c[Fail] 自分の都市の名前しか変更できません。", "§c[Fail] You can only rename your own cities."));
        return;
    }

    const oldName = tile.city.name;
    tile.city.name = newName;
    setTile(tx, tz, tile);

    broadcast(tr(`§e[Rename] 【都市改名】${player.name} が【${oldName}】の名前を【${newName}】に変更しました！`, `§e[Rename] [City Renamed] ${player.name} renamed [${oldName}] to [${newName}]!`));
}

/**
 * @param {boolean} isCapital 首都かどうか。首都の場合、中心にレッドストーンブロックが置かれる分
 *                            旗自体も1マス高い位置(y+1)に設置する。
 */
function placePlayerBannerAtCenter(dimension, tx, tz, config, playerId, isCapital = false) {
    forgetTileBlocks(tx, tz); // 旗と、直前に呼び出し元が置いたブロックを、産出に数え直させる
    const TILE_SIZE = 5;
    const baseX = config.originX + tx * TILE_SIZE;
    const baseZ = config.originZ + tz * TILE_SIZE;
    
    const centerX = baseX + 2;
    const centerZ = baseZ + 2;
    const ySurface = config.ySurface;
    // 💡 首都はマス中心の y+1 にレッドストーンブロックが埋め込まれるため、旗もその分だけ高く設置する
    const yOffset = isCapital ? 1 : 0;

    // 💡 プレイヤーの色はゲーム開始時(startGame)に確定した固有色を使う。
    //    (以前は world.getAllPlayers() の並び順から都度算出していたため、
    //     1ターン中にこの関数を複数回呼ぶと色がずれていく問題があった)
    const color = getPlayerColor(playerId);

    const targetBlock = dimension.getBlock({ x: centerX, y: ySurface + yOffset, z: centerZ });
    if (!targetBlock) return;

    // 🌊 水マス（川や海）だった場合は、水面をウールで染める（棒が立てられないため）
    if (targetBlock.typeId === "minecraft:water" || targetBlock.typeId === "minecraft:flowing_water") {
        try {
            const woolPerm = BlockPermutation.resolve(`minecraft:${color}_wool`);
            targetBlock.setPermutation(woolPerm);
        } catch (e) {
            targetBlock.setPermutation(BlockPermutation.resolve("minecraft:white_wool"));
        }
    } 
    // 🪵 通常の陸地だった場合：立体的な「のぼり旗」を建築する
    else {
        try {
            // 1. 地面の1マス上に「フェンス（旗の棒）」を立てる
            const poleBlock = dimension.getBlock({ x: centerX, y: ySurface + yOffset + 1, z: centerZ });
            poleBlock?.setPermutation(BlockPermutation.resolve("minecraft:oak_fence"));

            // 2. さらにその上（2マス上）に、プレイヤー色の「羊毛（旗の布部分）」を載せる
            const clothBlock = dimension.getBlock({ x: centerX, y: ySurface + yOffset + 2, z: centerZ });
            const woolPerm = BlockPermutation.resolve(`minecraft:${color}_wool`);
            clothBlock?.setPermutation(woolPerm);
        } catch (e) {
            // エラー時のセーフティ（白いウールを直接置く）
            const fallbackBlock = dimension.getBlock({ x: centerX, y: ySurface + yOffset + 1, z: centerZ });
            fallbackBlock?.setPermutation(BlockPermutation.resolve("minecraft:white_wool"));
        }
    }
}

function cmdGenerate(player, args) {
    if (!isOperator(player)) { reply(player, tr("§cこのコマンドはOPのみ実行できます。", "§cOnly OPs can run this command.")); return; }
    const width = Math.max(1, Math.min(100, parseInt(args[0] ?? "10", 10) || 10));
    const height = Math.max(1, Math.min(100, parseInt(args[1] ?? "10", 10) || 10));

    const loc = player.location;
    const dimension = player.dimension;
    const originX = Math.floor(loc.x) - Math.floor((width * TILE_SIZE) / 2);
    const originZ = Math.floor(loc.z) - Math.floor((height * TILE_SIZE) / 2);
    const ySurface = Math.floor(loc.y) - 1;

    resetAll();
    clearAllUnitLabels();
    clearAllUnitModels();
    const config = { originX, originZ, ySurface, width, height, tileSize: TILE_SIZE };
    setMapConfig(config);

    // 💡 マップの生成範囲(4隅のうち最も遠い点)が、プレイヤーを中心としたシミュレーション範囲
    //    (読み込まれるチャンクの範囲)を超えるかどうかを判定する。超える場合のみ、生成中に
    //    小さく分割したtickingareaを一時的に使う(超えないなら、既に読み込まれているはずなので
    //    不要にtickingareaを使わない)。
    const mapMaxX = originX + width * TILE_SIZE - 1;
    const mapMaxZ = originZ + height * TILE_SIZE - 1;
    const farthestBlocks = Math.max(
        Math.abs(originX - loc.x), Math.abs(mapMaxX - loc.x),
        Math.abs(originZ - loc.z), Math.abs(mapMaxZ - loc.z)
    );
    const useTickingArea = farthestBlocks > ASSUMED_SIMULATION_RANGE_BLOCKS;

    reply(player, tr(`§aマップ生成を開始します... (${width} x ${height} マス)${useTickingArea ? " §7(シミュレーション範囲外のため、生成中のみ一時的にtickingareaを使用します。安定性重視のため通常より時間がかかります)" : ""}`, `§aStarting map generation... (${width} x ${height} tiles)${useTickingArea ? " §7(Temporarily using tickingareas during generation because the map exceeds the simulation range. This takes longer than usual for stability)" : ""}`));

    const tiles = {};
    generateMap(dimension, { ...config, seed: Date.now(), useTickingArea, genSettings: getMapGenSettings() }, (tx, tz, type, resource, foodYield, productionYield) => {
        tiles[`${tx},${tz}`] = { type, ownerId: null, ownerName: null, resource: resource ?? null, foodYield, productionYield, city: null, isChopped: false };
    }).then((result) => {
        setTiles(tiles);
        const failedTiles = result?.failedTiles ?? [];
        if (failedTiles.length > 0) {
            const coordText = failedTiles.slice(0, 10).map(f => `(${f.tx},${f.tz})`).join(", ");
            const moreText = failedTiles.length > 10 ? tr(` 他${failedTiles.length - 10}箇所`, ` and ${failedTiles.length - 10} more`) : "";
            broadcast(tr(`§eマップ生成が完了しました(ただし${failedTiles.length}箇所で地形ブロックの反映を確認できませんでした: ${coordText}${moreText})。データ上は登録済みなので、見た目が気になる場合は該当マスを手動で修正してください。`, `§eMap generation finished (but terrain blocks could not be confirmed at ${failedTiles.length} locations: ${coordText}${moreText}). They are registered in the data, so fix those tiles manually if the visuals bother you.`));
        } else {
            broadcast(tr("§a=== マップ生成が完了しました! ===", "§a=== Map generation complete! ==="));
        }
    }).catch((e) => {
        // 💡 生成中に想定外のエラーが起きても、それまでに出来ているタイルは保存しておく
        setTiles(tiles);
        broadcastLocalized(tr(`§cマップ生成中にエラーが発生しました。生成済みの範囲まで保存しています: ${e}`, `§cAn error occurred during map generation. Progress so far has been saved: ${e}`));
    });
}

function cmdJoin(player) { reply(player, joinGame(player).message); }

/** 🛠 OP用: ワールドに今いる全プレイヤーを一括で参加待機状態にする(各自が /civ:join する手間を省く)。 */
export function cmdJoinAll(player) {
    if (!isOperator(player)) { reply(player, tr("§cこのコマンドはOPのみ実行できます。", "§cOnly OPs can run this command.")); return; }
    const turn = getTurnState();
    if (turn.started) { reply(player, tr("§cゲーム進行中です。ゲームをリセットしてから実行してください。", "§cThe game is in progress. Reset the game before running this.")); return; }

    let joined = 0, alreadyJoined = 0;
    for (const p of world.getAllPlayers()) {
        const result = joinGame(p);
        if (result.ok) joined++; else alreadyJoined++;
    }
    broadcast(tr(`§a[Civ Tactics] ワールドにいる${joined}人のプレイヤーを参加待機状態にしました。§7(既に参加済み: ${alreadyJoined}人)`, `§a[Civ Tactics] Put ${joined} players in the world on the waiting list. §7(Already joined: ${alreadyJoined})`));
}

// 💡 ゲーム開始・ターン終了・強制ターン終了は、いずれもbots.jsのAuto版(startGameAuto等)を
//    経由する。手番がBotに回ってきたときに自動で行動→次の手番へ進めるための共通フックが
//    そこに入っているため、turns.js の素の関数を直接呼ばないようにする。
function cmdStart(player) {
    if (!isOperator(player)) return;
    const result = startGameAuto();
    if (!result.ok) reply(player, result.message);
}
function cmdEndTurn(player) { const result = endTurnAuto(player); if (!result.ok) reply(player, result.message); }

/** 🛠 OP用: 現在の手番を強制的にスキップする(手番のプレイヤーが応答不能な場合の保険)。 */
function cmdForceEndTurn(player) {
    if (!isOperator(player)) { reply(player, tr("§cこのコマンドはOPのみ実行できます。", "§cOnly OPs can run this command.")); return; }
    const result = forceEndTurnAuto();
    if (!result.ok) reply(player, result.message);
}

export function cmdBuyRights(player) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return; }
    const allTiles = getTiles();
    let capitalKey = null;
    for (const key in allTiles) {
        if (allTiles[key].ownerId === player.id && allTiles[key].city && allTiles[key].city.isCapital) { capitalKey = key; break; }
    }
    if (!capitalKey) { reply(player, tr("§c首都が存在しません。", "§cYou have no capital.")); return; }
    const capitalTile = allTiles[capitalKey];
    if (capitalTile.city.population < 3) { reply(player, tr("§c首都の人口が足りません(人口3以上必要)。", "§cYour capital's population is too low (3+ required).")); return; }

    capitalTile.city.population -= 2;
    const [cx, cz] = capitalKey.split(",");
    setTile(parseInt(cx, 10), parseInt(cz, 10), capitalTile);

    const turn = getTurnState();
    if (!turn.playerRights) turn.playerRights = {};
    turn.playerRights[player.id] = (turn.playerRights[player.id] ?? 0) + 1;
    setTurnState(turn);

    reply(player, tr(`§a[Complete] 首都の人口を2消費し、開拓権を獲得しました！(ストック: ${turn.playerRights[player.id]}回)`, `§a[Complete] Spent 2 capital population and acquired a settling right! (Stock: ${turn.playerRights[player.id]})`));
}

/**
 * マス(tx, tz)を領有できるか(§5)。領有できるなら、人口を払う都市のキーも返す。何も書き換えない。
 * @returns {{ ok: boolean, message?: string, cityKey?: string }}
 */
export function checkClaim(player, tx, tz) {
    const fail = (message) => ({ ok: false, message });
    if (!isPlayersTurn(player)) return fail(tr("§c手番ではありません。", "§cIt's not your turn."));
    const tile = getTile(tx, tz);
    if (!tile) return fail(tr("§cマス情報がありません。", "§cNo tile data."));
    if (tile.ownerId) return fail(tr(`§cこのマスは既に ${tile.ownerName} の領地です。`, `§cThis tile is already territory of ${tile.ownerName}.`));
    if (tile.combatUnit && tile.combatUnit.ownerId !== player.id) return fail(tr("§cこのマスには他国の戦闘ユニットがいるため領有できません。", "§cThis tile cannot be claimed because a foreign combat unit is on it."));

    const allTiles = getTiles();
    let hasNeighbor = false;
    for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
            if (dx === 0 && dz === 0) continue;
            const neighbor = allTiles[`${tx + dx},${tz + dz}`];
            if (neighbor && neighbor.ownerId === player.id) { hasNeighbor = true; break; }
        }
        if (hasNeighbor) break;
    }

    if (!hasNeighbor) return fail(tr("§c領有できるのは、自分の土地の隣(斜めも可)のマスだけです。", "§cYou can only claim tiles next to your land (diagonals count)."));

    let minDist = Infinity;
    let nearestCityKeys = [];
    for (const key in allTiles) {
        const t = allTiles[key];
        if (t.ownerId === player.id && t.city) {
            const [cxStr, czStr] = key.split(",");
            const dist = Math.abs(tx - parseInt(cxStr, 10)) + Math.abs(tz - parseInt(czStr, 10));
            if (dist < minDist) { minDist = dist; nearestCityKeys = [key]; }
            else if (dist === minDist) { nearestCityKeys.push(key); }
        }
    }

    if (nearestCityKeys.length === 0) return fail(tr("§cコストを支払うための都市が存在しません。", "§cThere is no city to pay the cost."));

    let targetCityKey = nearestCityKeys[0];
    if (nearestCityKeys.length > 1) {
        let minOwned = Infinity;
        for (const ck of nearestCityKeys) {
            let count = 0;
            for (const mk in allTiles) {
                if (allTiles[mk].ownerId === player.id) {
                    const [mx, mz] = mk.split(",");
                    let mMinDist = Infinity;
                    let mNearest = [];
                    for (const ck2 in nearestCityKeys) {
                        const [cx2, cz2] = nearestCityKeys[ck2].split(",");
                        const d = Math.abs(parseInt(mx, 10) - parseInt(cx2, 10)) + Math.abs(parseInt(mz, 10) - parseInt(cz2, 10));
                        if (d < mMinDist) { mMinDist = d; mNearest = [nearestCityKeys[ck2]]; }
                        else if (d === mMinDist) { mNearest.push(nearestCityKeys[ck2]); }
                    }
                    if (mNearest.includes(ck)) count++;
                }
            }
            if (count < minOwned) { minOwned = count; targetCityKey = ck; }
        }
    }

    const { city } = allTiles[targetCityKey];
    if (city.population < 2) return fail(tr(`§c領有には、最寄りの【${city.name}】に人口が2以上必要です。`, `§cThe nearest city [${city.name}] needs 2+ population to claim.`));
    return { ok: true, cityKey: targetCityKey };
}

export function cmdClaim(player) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    if (tx < 0 || tz < 0 || tx >= config.width || tz >= config.height) { reply(player, tr("§c範囲外です。", "§cOut of range.")); return { ok: false }; }

    const check = checkClaim(player, tx, tz);
    if (!check.ok) { reply(player, check.message); return { ok: false }; }

    const tile = getTile(tx, tz);
    const targetCityKey = check.cityKey;
    const sourceCityTile = getTiles()[targetCityKey];
    sourceCityTile.city.population -= 1;
    const [scx, scz] = targetCityKey.split(",");
    setTile(parseInt(scx, 10), parseInt(scz, 10), sourceCityTile);

    setTile(tx, tz, { type: tile.type, ownerId: player.id, ownerName: player.name, resource: tile.resource ?? null, foodYield: tile.foodYield ?? 2, productionYield: tile.productionYield ?? 1, city: null, isChopped: tile.isChopped ?? false, belongsToCityKey: targetCityKey,
        // 💡 マス上のユニットは領有しても残す(新しいデータで上書きして消さない)。
        ...(tile.combatUnit ? { combatUnit: tile.combatUnit } : {}), ...(tile.religiousUnit ? { religiousUnit: tile.religiousUnit } : {}) });

    broadcastEffect(() => {
        player.runCommand(`title @a title §a${player.name}`);
        runTitleForAll(player, tr(`title @a subtitle §fマス (${tx}, ${tz}) を領有！`, `title @a subtitle §fClaimed tile (${tx}, ${tz})!`));
    });

    const dimension = player.dimension;
    const baseX = config.originX + tx * TILE_SIZE;
    const baseZ = config.originZ + tz * TILE_SIZE;
    const y = config.ySurface;
    const markerBlock = BlockPermutation.resolve("minecraft:gold_block");

    [{ x: baseX, y, z: baseZ }, { x: baseX + 4, y, z: baseZ }, { x: baseX, y, z: baseZ + 4 }, { x: baseX + 4, y, z: baseZ + 4 }].forEach(pos => {
        dimension.getBlock(pos)?.setPermutation(markerBlock);
    });
    placePlayerBannerAtCenter(dimension, tx, tz, config, player.id);

    broadcastEffect(() => player.runCommand(`playsound random.levelup @a ${player.location.x} ${player.location.y} ${player.location.z}`));
    broadcast(tr(`§a${player.name} が (${tx}, ${tz}) を領有！ [最寄り都市(${sourceCityTile.city.name})の人口を1消費]`, `§a${player.name} claimed (${tx}, ${tz})! [Spent 1 population of the nearest city (${sourceCityTile.city.name})]`));
    return { ok: true };
}

/**
 * 💡 汎用生産開始コマンド。
 * どの生産物(労働者・ミサイル・交易所…)であっても、この1つの関数だけで処理する。
 * 新しい生産物を増やす場合は production.js の PRODUCTION_DEFS に追加するだけでよく、
 * このコマンド自体は変更不要。
 *
 * @param {string} productionId production.js の PRODUCTION_DEFS のキー(例: "worker", "missile", "tradingPost")
 */
export function cmdStartProduction(player, productionId) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const def = PRODUCTION_DEFS[productionId];
    if (!def) { reply(player, tr("§c不明な生産物です。", "§cUnknown production item.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    const tile = getTile(tx, tz);
    if (!tile || !tile.city) { reply(player, tr("§cここにあなたの都市はありません。", "§cYou have no city here.")); return { ok: false }; }
    if (tile.ownerId !== player.id) { reply(player, tr("§cこの都市の所有権がありません。", "§cYou don't own this city.")); return { ok: false }; }

    const check = canStartProduction(tile.city, productionId, tile, player, `${tx},${tz}`, getTiles());
    if (!check.ok) { reply(player, check.message); return { ok: false }; }

    startProduction(tile.city, productionId);
    // 💡 世界遺産(新要素): 着工した時点で早い者勝ちの予約を確定する(canStartProductionが
    //    既存の予約を弾いているので、ここに来る時点では未予約か自国の予約のどちらか)。
    if (def.isWonder) claimWonder(productionId, player.id);
    setTile(tx, tz, tile);
    if (def.spaceStage) announceSpaceStart(def, tile.city, player.name, `${tx},${tz}`);

    const { production } = getCityCurrentYields(`${tx},${tz}`, getTiles());
    const remaining = Math.max(0, tile.city.production.cost - tile.city.production.progress);
    const estTurns = production > 0 ? Math.ceil(remaining / production) : "--";

    broadcast(
        tr(`§e${def.icon} ${player.name} が都市【${tile.city.name}】で【${def.label}】の生産を開始しました！`, `§e${def.icon} ${player.name} started producing [${def.label}] in the city [${tile.city.name}]!`) +
        tr(` (必要生産力: ${tile.city.production.cost}、現在の生産力: [Prod]x${production}、予測: 約${estTurns}ターン)`, ` (Production needed: ${tile.city.production.cost}, current production: [Prod]x${production}, estimate: about ${estTurns} turns)`)
    );
    return { ok: true };
}

/**
 * 💡 生産中止コマンド。蓄積していた生産力は消滅せず、次の生産に引き継がれる。
 */
export function cmdCancelProduction(player) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    const tile = getTile(tx, tz);
    if (!tile || !tile.city) { reply(player, tr("§cここにあなたの都市はありません。", "§cYou have no city here.")); return { ok: false }; }
    if (tile.ownerId !== player.id) { reply(player, tr("§cこの都市の所有権がありません。", "§cYou don't own this city.")); return { ok: false }; }

    const cancelled = cancelProduction(tile.city);
    if (!cancelled) { reply(player, tr("§c現在、生産中の物がありません。", "§cNothing is being produced right now.")); return { ok: false }; }

    setTile(tx, tz, tile);

    const def = PRODUCTION_DEFS[cancelled.id];
    // 💡 世界遺産(新要素): 中止したら予約を解放し、他国(または自国の別都市)が再度着工できる
    //    ようにする(civIdが一致する場合のみ解放。念のための整合性チェック)。
    if (def?.isWonder) releaseWonder(cancelled.id, player.id);
    const label = def?.label ?? cancelled.id;
    broadcast(tr(`§7[Stop] ${player.name} が都市【${tile.city.name}】の【${label}】の生産を中止しました。(蓄積生産力 ${cancelled.progress} は次の生産へ引き継がれます)`, `§7[Stop] ${player.name} cancelled production of [${label}] in the city [${tile.city.name}]. (Accumulated production ${cancelled.progress} carries over to the next item)`));
    return { ok: true };
}

/** 足元の自都市の、空いたときの使い道(§8の都市プロジェクト)を変える。メニューとBotから使う。 */
export function cmdSetCityProject(player, id) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    const tile = getTile(tx, tz);
    if (!tile?.city) { reply(player, tr("§cここにあなたの都市はありません。", "§cYou have no city here.")); return { ok: false }; }
    if (tile.ownerId !== player.id) { reply(player, tr("§cこの都市の所有権がありません。", "§cYou don't own this city.")); return { ok: false }; }

    const def = CITY_PROJECTS[id];
    if (!def) return { ok: false };
    const cityKey = `${tx},${tz}`;
    if (!canUseCityProject(id, cityKey, getTiles())) {
        reply(player, tr(`§c「${def.label}」にするには、この都市に【${def.districtLabel}】が必要です。`, `§c"${def.label}" requires a [${def.districtLabel}] in this city.`));
        return { ok: false };
    }
    if (id === "gold") delete tile.city.project;
    else tile.city.project = id;
    setTile(tx, tz, tile);
    reply(player, tr(`§a都市【${tile.city.name}】は、何も作っていない間、生産力を${def.output}に変えます。`, `§aWhile idle, [${tile.city.name}] now turns production into ${def.output}.`));
    return { ok: true };
}

/**
 * 💡 ゴールドによる即時購入コマンド。足元の自都市で進行中の生産(city.production)の残り必要
 *    生産力ぶんを、通常のターン経過による完成(turns.js の processPlayerTurnStart)と全く同じ
 *    tickProduction() を直接呼んで即座に完成させる(資源消費・配置失敗時のcancelledなど
 *    既存ロジックがそのまま効く)。区域(district)の建設には使えない(city.production限定)。
 */
export function cmdRushBuyProduction(player) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    const tile = getTile(tx, tz);
    if (!tile || !tile.city) { reply(player, tr("§cここにあなたの都市はありません。", "§cYou have no city here.")); return { ok: false }; }
    if (tile.ownerId !== player.id) { reply(player, tr("§cこの都市の所有権がありません。", "§cYou don't own this city.")); return { ok: false }; }
    if (!tile.city.production) { reply(player, tr("§c現在、生産中の物がありません。", "§cNothing is being produced right now.")); return { ok: false }; }

    const remaining = Math.max(0, tile.city.production.cost - tile.city.production.progress);
    // 💡 (バグ修正) 蓄積済みの生産力が既にコスト以上(remaining=0)の場合、goldCostも0になり
    //    「無料で即時購入できてしまう」うえ、実際には自然完了を待つだけなのに「購入した」と
    //    誤った放送が流れていた。既に完了間近ならそもそも購入の必要が無いとして弾く。
    if (remaining <= 0) { reply(player, tr("§cこの生産は既に完了間近のため、購入の必要はありません。", "§cThis production is almost complete, so there is no need to buy it.")); return { ok: false }; }
    const goldCost = Math.ceil(remaining * RUSH_BUY_GOLD_PER_PRODUCTION);
    const gold = player.getDynamicProperty("strategic_gold") ?? 0;
    if (gold < goldCost) {
        reply(player, tr(`§cゴールドが足りません。(必要: ${goldCost}、保有: ${gold})`, `§cNot enough gold. (Needed: ${goldCost}, have: ${gold})`));
        return { ok: false };
    }

    const allTiles = getTiles();
    const def = PRODUCTION_DEFS[tile.city.production.id];
    const progressBefore = tile.city.production.progress + (tile.city.productionCarry ?? 0);
    const result = tickProduction(tile.city, remaining, { cityKey: `${tx},${tz}`, tiles: allTiles, connectTradeRoutes, isAllied: isAlliedOrSameCiv, player });
    // 💡 中止された場合に持ち越すのは購入前の進行度だけにする(購入で足した分まで残すと、
    //    ゴールドを払わずに生産力だけを何度でも得られてしまう)。
    if (result?.cancelled) tile.city.productionCarry = progressBefore;
    setTiles(allTiles);
    if (!result) { reply(player, tr("§c購入に失敗しました。", "§cPurchase failed.")); return { ok: false }; }
    // 💡 (バグ修正) 資源不足・配置先の空きマス無しなどでtickProductionが完成を中止した場合
    //    (result.cancelled)、ゴールドを消費せず「購入成功」の一斉放送も行わない
    //    (以前は中止時もゴールドが減り、実際には配置されていないのに購入成功のメッセージが
    //    全員に流れてしまっていた)。購入前の進行度はproductionCarryとして保持される。
    if (result.cancelled) { reply(player, result.message); return { ok: false }; }

    player.setDynamicProperty("strategic_gold", gold - goldCost);
    broadcast(tr(`§6[Gold] ${player.name} が都市【${tile.city.name}】の【${def?.label ?? tile.city.production?.id}】をゴールド${goldCost}で即時購入しました！ (残高: ${gold - goldCost})`, `§6[Gold] ${player.name} instantly bought [${def?.label ?? tile.city.production?.id}] in the city [${tile.city.name}] for ${goldCost} gold! (Balance: ${gold - goldCost})`));
    reply(player, result.message);
    return { ok: true };
}

/**
 * 💡 他国家へのゴールドの贈与(§23)。相手の承諾は不要な一方的な取引として最小実装する。
 */
export function cmdGiftGold(player, targetCivId, amount) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }
    const goldAmount = Math.floor(Number(amount));
    if (!Number.isFinite(goldAmount) || goldAmount <= 0) { reply(player, tr("§c金額は1以上の整数で指定してください。", "§cThe amount must be an integer of 1 or more.")); return { ok: false }; }
    if (targetCivId === player.id) { reply(player, tr("§c自国には贈与できません。", "§cYou cannot gift to yourself.")); return { ok: false }; }

    const targetHandle = getCivStorageHandle(targetCivId);
    if (!targetHandle) { reply(player, tr("§c対象の国家が見つかりません(オフラインの可能性があります)。", "§cTarget civ not found (they may be offline).")); return { ok: false }; }

    const gold = player.getDynamicProperty("strategic_gold") ?? 0;
    if (gold < goldAmount) { reply(player, tr(`§cゴールドが足りません。(必要: ${goldAmount}、保有: ${gold})`, `§cNot enough gold. (Needed: ${goldAmount}, have: ${gold})`)); return { ok: false }; }

    player.setDynamicProperty("strategic_gold", gold - goldAmount);
    targetHandle.setDynamicProperty("strategic_gold", (targetHandle.getDynamicProperty("strategic_gold") ?? 0) + goldAmount);

    const targetName = resolveCivName(targetCivId) ?? targetCivId;
    broadcast(tr(`§6[Gold] ${player.name} が【${targetName}】にゴールド${goldAmount}を贈与しました！`, `§6[Gold] ${player.name} gifted ${goldAmount} gold to [${targetName}]!`));
    return { ok: true };
}

const GREAT_PERSON_BONUS_POINTS = 250; // 大科学者/大文人が即時付与する技術/社会制度ポイント
const GREAT_PERSON_FAITH_BONUS = 50; // 大預言者が自国の都市1つあたりに加算する信仰力備蓄
export const GREAT_PERSON_LABELS = { science: tr("大科学者", "Great Scientist"), civic: tr("大文人", "Great Writer"), faith: tr("大預言者", "Great Prophet") };
const PROGRESS_KIND_LABELS = { technology: tr("技術ポイント", "Tech points"), civic: tr("社会制度ポイント", "Civic points") };
// 💡 (簡素化) science/civicは即時付与する研究種別が違うだけの同じ操作(grantProgressPoints)、
//    faithだけ自国の全都市に信仰力備蓄を加算する別種の操作のため、種別ごとに1エントリの
//    テーブルとしてまとめる(4種目以降を足すときもここに1行足すだけでよい)。ボーナス量は
//    openGreatPersonMenu(ui.js)からも参照するため export する。
export const GREAT_PERSON_EFFECTS = {
    science: { progressKind: "technology", points: GREAT_PERSON_BONUS_POINTS },
    civic: { progressKind: "civic", points: GREAT_PERSON_BONUS_POINTS },
    faith: { faithBonus: GREAT_PERSON_FAITH_BONUS },
};

/**
 * 偉人を招聘する(新要素)。技術/文化力/信仰力の産出の一部から貯まる偉人ポイント
 * (progression.jsのGREAT_PERSON_THRESHOLD分)を使って即時ボーナスを得る。
 */
export function cmdRecruitGreatPerson(player, type) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }
    const effect = GREAT_PERSON_EFFECTS[type];
    if (!effect) { reply(player, tr("§c不明な偉人種別です。", "§cUnknown great person type.")); return { ok: false }; }

    const result = recruitGreatPerson(player, type);
    if (!result.ok) { reply(player, tr(`§c偉人ポイントが不足しています。(必要: ${GREAT_PERSON_THRESHOLD})`, `§cNot enough great person points. (Needed: ${GREAT_PERSON_THRESHOLD})`)); return { ok: false }; }

    const label = GREAT_PERSON_LABELS[type];
    if (effect.progressKind) {
        const msg = grantProgressPoints(player, effect.progressKind, effect.points);
        broadcast(tr(`§b*** [Great] ${player.name} が【${label}】を招聘しました！ (${PROGRESS_KIND_LABELS[effect.progressKind]}+${effect.points}) ***`, `§b*** [Great] ${player.name} recruited a [${label}]! (${PROGRESS_KIND_LABELS[effect.progressKind]} +${effect.points}) ***`));
        if (msg) broadcast(msg);
    } else {
        const tiles = getTiles();
        let count = 0;
        for (const key in tiles) {
            const t = tiles[key];
            if (t.ownerId === player.id && t.city) { t.city.faithStorage = (t.city.faithStorage ?? 0) + effect.faithBonus; count++; }
        }
        if (count) setTiles(tiles);
        broadcast(tr(`§b*** [Great] ${player.name} が【${label}】を招聘しました！ (自国の全都市の信仰力備蓄+${effect.faithBonus}) ***`, `§b*** [Great] ${player.name} recruited a [${label}]! (Faith stored in all your cities +${effect.faithBonus}) ***`));
    }
    return { ok: true };
}

// 💡 新機能: ミサイル発射コマンド。targetTx/targetTzはマス座標(tx, tz)を指定する。
//    destroysCityはチート「.nuke」専用(着弾した都市を消滅させる。§17)。
export function cmdLaunchMissile(player, targetTx, targetTz, { destroysCity = false } = {}) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    const tile = getTile(tx, tz);
    if (!tile || !tile.city) { reply(player, tr("§cここにあなたの都市はありません。", "§cYou have no city here.")); return { ok: false }; }
    if (tile.ownerId !== player.id) { reply(player, tr("§cこの都市の所有権がありません。", "§cYou don't own this city.")); return { ok: false }; }
    if (!tile.city.missiles || tile.city.missiles <= 0) { reply(player, tr("§c[Missile] 発射可能なミサイルがありません。", "§c[Missile] No missiles available to launch.")); return { ok: false }; }
    if (tile.city.missileLaunchedThisTurn) { reply(player, tr("§c[Missile] この都市からは、このターンすでにミサイルを発射済みです。(1ターンに1発まで)", "§c[Missile] This city has already launched a missile this turn. (Up to 1 per turn)")); return { ok: false }; }

    const ttx = Math.floor(targetTx);
    const ttz = Math.floor(targetTz);
    if (isNaN(ttx) || isNaN(ttz) || ttx < 0 || ttz < 0 || ttx >= config.width || ttz >= config.height) {
        reply(player, tr("§c座標がマップ範囲外、または不正な値です。", "§cThe coordinates are outside the map or invalid."));
        return { ok: false };
    }

    // 💡 着弾地点に他国の都市がある場合、宣戦布告済み(戦争状態)の相手にしか発射できない
    //    (攻撃・都市占領と同じ制約。無所属マス・空きマスへの発射は制限しない)。
    const targetTile = getTile(ttx, ttz);
    if (targetTile?.city && targetTile.ownerId && targetTile.ownerId !== player.id && !isAtWar(player.id, targetTile.ownerId)) {
        reply(player, tr("§c宣戦布告していない相手の都市にはミサイルを発射できません。外交メニューから宣戦布告してください。", "§cYou cannot launch missiles at the cities of civs you haven't declared war on. Declare war from the diplomacy menu."));
        return { ok: false };
    }

    tile.city.missiles -= 1;
    tile.city.missileLaunchedThisTurn = true;
    setTile(tx, tz, tile);

    broadcast(tr(`§c[Missile] ${player.name} の都市【${tile.city.name}】から (${ttx}, ${ttz}) へミサイルが発射されました！`, `§c[Missile] A missile was launched from ${player.name}'s city [${tile.city.name}] toward (${ttx}, ${ttz})!`));
    broadcastEffect(() => player.runCommand(`playsound random.bow @a ${player.location.x} ${player.location.y} ${player.location.z}`));

    // 💡 演出用に少し間を置いてから着弾させる（2秒後）
    system.runTimeout(() => {
        const impactMessage = resolveMissileImpact(config, ttx, ttz, player.id, { destroysCity });
        if (impactMessage) broadcast(impactMessage);
    }, 40);

    return { ok: true };
}

export function cmdSettle(player) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return; }
    if (!isPlayersTurn(player)) { reply(player, tr("§c手番ではありません。", "§cIt's not your turn.")); return; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    if (tx < 0 || tz < 0 || tx >= config.width || tz >= config.height) { reply(player, tr("§c範囲外です。", "§cOut of range.")); return; }

    const tile = getTile(tx, tz);
    if (!tile) { reply(player, tr("§cマス情報がありません。", "§cNo tile data.")); return; }
    if (tile.ownerId && tile.ownerId !== player.id) { reply(player, tr("§c他領地には建設できません。", "§cYou cannot build in another civ's territory.")); return; }
    if (tile.city) { reply(player, tr("§c既に都市が存在します。", "§cThere is already a city here.")); return; }
    if (isImpassableTerrain(tile.type)) { reply(player, tr("§c山脈マスには都市を建設できません。", "§cCities cannot be founded on Mountain Range tiles.")); return; }
    if (isWaterTerrain(tile.type)) { reply(player, tr("§c水上マスには都市を建設できません。", "§cCities cannot be founded on water tiles.")); return; }
    if (tile.combatUnit && tile.combatUnit.ownerId !== player.id) { reply(player, tr("§cこのマスには他国の戦闘ユニットがいるため都市を建設できません。", "§cA city cannot be founded here because a foreign combat unit is on this tile.")); return; }

    const allTiles = getTiles();
    if (!isFarEnoughFromCities(tx, tz, listCityPositions(allTiles))) { reply(player, tr(`§cほかの都市に近すぎます。どの都市からも${MIN_CITY_SPACING}マス以上離してください。`, `§cToo close to another city. Cities must be at least ${MIN_CITY_SPACING} tiles apart.`)); return; }
    let hasAnyCity = false;
    for (const key in allTiles) {
        if (allTiles[key].ownerId === player.id && allTiles[key].city) { hasAnyCity = true; break; }
    }

    // 💡 首都は生涯で1度だけ自動設置される。一度でも首都を持ったことがあるプレイヤーは、
    //    (占領やミサイル攻撃で首都を失い、都市を1つも持っていない状態になったとしても)
    //    /civ:settle で新しい首都が自動的に立つことはない。以後、首都を取り戻すには
    //    既存の都市で「遷都」を生産する必要がある(cmdSettleでは常に通常の都市になる)。
    const hasFoundedCapitalBefore = player.getDynamicProperty("civ:hasFoundedCapital") === true;
    const isCapital = !hasAnyCity && !hasFoundedCapitalBefore;

    const turn = getTurnState();
    if (!turn.playerRights) turn.playerRights = {};
    const rights = turn.playerRights[player.id] ?? 0;

    // 💡 「初めての首都」だけが無料。都市を全て失って hasAnyCity が false になっていても、
    //    既に一度首都を持っていた(=isCapitalがfalseになる)場合は、通常の都市と同様に
    //    開拓の権利を消費する(無料で無制限に再入植できてしまう抜け穴の修正)。
    if (!isCapital && rights <= 0) {
        reply(player, tr("§c開拓する権利がありません。首都で /civ:buyrights を実行してください。", "§cYou don't have a settling right. Run /civ:buyrights in your capital."));
        return;
    }

    const initPopulation = isCapital ? 2 : 1;
    const initWorkers = isCapital ? 1 : 0;

    const hasRiver = hasFreshWaterNeighbor(tx, tz, allTiles);
    let hasSea = false;
    const adjDirections = [{ x: tx + 1, z: tz }, { x: tx - 1, z: tz }, { x: tx, z: tz + 1 }, { x: tx, z: tz - 1 }];
    for (const dir of adjDirections) {
        const adj = allTiles[`${dir.x},${dir.z}`];
        if (adj) {
            if (adj.type === "sea") hasSea = true;
        }
    }

    let housing = 2;
    let waterText = tr("淡水なし", "no fresh water");
    if (hasRiver) { housing = 5; waterText = tr("淡水隣接", "next to fresh water"); }
    else if (hasSea) { housing = 3; waterText = tr("海水隣接", "next to sea water"); }

    let hasEnemyNeighbor = false;
    for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
            if (dx === 0 && dz === 0) continue;
            const neighbor = allTiles[`${tx + dx},${tz + dz}`];
            if (neighbor && neighbor.ownerId && neighbor.ownerId !== player.id && !hasDiplomaticAgreement(player.id, neighbor.ownerId)) {
                hasEnemyNeighbor = true;
                break;
            }
        }
        if (hasEnemyNeighbor) break;
    }

    if (hasEnemyNeighbor) {
        housing = Math.max(0, housing - 1);
        waterText += tr(" ＆ §c国境隣接ペナルティ住宅-1", " & §cborder penalty: housing -1");
    }

    // 💡 首都は必ず一定水準以上のマス産出量を持つようにする。ランダム生成の結果、
    //    首都を建てたマスの基礎産出量(食料・生産力それぞれ)が2以下だった場合は3まで引き上げる
    //    (弱い立地に首都を建ててしまい詰むのを防ぐための最低保証。他の通常マスはそのまま)。
    if (isCapital) {
        if ((tile.foodYield ?? 0) <= 2) tile.foodYield = 3;
        if ((tile.productionYield ?? 0) <= 2) tile.productionYield = 3;
    }

    // 💡 新機能: ランダムに選んだ都市名に座標を添えてユニーク命名
    const pickedBaseName = CITY_NAMES_POOL[Math.floor(Math.random() * CITY_NAMES_POOL.length)];
    const cityUniqueName = tr(`${pickedBaseName}・市`, `${pickedBaseName} City`);

    tile.city = {
        name: cityUniqueName, // 👈 名前をセット
        population: initPopulation,
        workers: 0,
        workerUnits: [],       // 💡 各労働者の残り行動回数(addWorkersで付与する)
        housing: housing,
        foodStorage: 0,
        starvationTurns: 0,
        isCapital: isCapital,
        tradingPost: null,     // 交易所データ用の初期スロット(完成すると { status: "active", routes: [] } になる)
        production: null,      // 💡 進行中の生産 { id, progress, cost } | null (production.js で管理)
        productionCarry: 0,    // 💡 中断/完了時に余った生産力(次の生産に引き継ぐ)
        hp: CITY_MAX_HP,        // 💡 都心のHP(§13)。0になるまで敵ユニットは進入できない
    };
    if (initWorkers > 0) addWorkers(tile.city, initWorkers);
    if (isCapital) player.setDynamicProperty("civ:hasFoundedCapital", true);
    tile.ownerId = player.id;
    tile.ownerName = player.name;
    // 💡 領有時の帰属先(元の都市)を外す。残すと、元の都市が占領されたときにこの都市まで一緒に奪われる。
    tile.belongsToCityKey = null;
    setTile(tx, tz, tile);

    // 💡 勝利判定(checkAndAnnounceVictory)が、オフラインの国家でも首都の設置済みを確認できるようにする。
    turn.foundedCapitals = { ...turn.foundedCapitals, [player.id]: true };
    if (!isCapital) turn.playerRights[player.id] -= 1;
    setTurnState(turn);

    const dimension = player.dimension;
    const cx = config.originX + tx * TILE_SIZE + 2;
    const cz = config.originZ + tz * TILE_SIZE + 2;
    const y = config.ySurface;
    const air = BlockPermutation.resolve("minecraft:air");

    for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
            for (let dy = 1; dy <= 3; dy++) {
                dimension.getBlock({ x: cx + dx, y: y + dy, z: cz + dz })?.setPermutation(air);
            }
        }
    }
    const blockId = isCapital ? "minecraft:redstone_block" : "minecraft:iron_block";
    dimension.getBlock({ x: cx, y: y + 1, z: cz })?.setPermutation(BlockPermutation.resolve(blockId));

    const labelName = isCapital ? tr("首都", "Capital") : tr("都市", "City");
    placePlayerBannerAtCenter(dimension, tx, tz, config, player.id, isCapital);
    broadcastEffect(() => runTitleForAll(player, tr(`title @a title §6${labelName}【${cityUniqueName}】建設！`, `title @a title §6${labelName} [${cityUniqueName}] founded!`)));
    broadcast(tr(`§6[New City] ${player.name} が (${tx}, ${tz}) に${labelName}【${cityUniqueName}】を創設！ (${waterText}, 住宅上限: ${housing})`, `§6[New City] ${player.name} founded the ${labelName} [${cityUniqueName}] at (${tx}, ${tz})! (${waterText}, housing limit: ${housing})`));
}

// 💡 交易所の建設も、労働者・ミサイルと同じ汎用生産コマンド cmdStartProduction("tradingPost") で行う。
//    (以前はここに専用の cmdBuildTradingPost 関数があったが、生産システム統合により不要になった)

export function cmdChop(player) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    if (tx < 0 || tz < 0 || tx >= config.width || tz >= config.height) { reply(player, tr("§c範囲外です。", "§cOut of range.")); return { ok: false }; }

    const tile = getTile(tx, tz);
    if (!tile || tile.ownerId !== player.id) { reply(player, tr("§cあなたの領地ではありません。", "§cThis is not your territory.")); return { ok: false }; }
    if (tile.type !== "forest" && tile.type !== "rainforest") { reply(player, tr("§c森林マスではありません。", "§cThis is not a forest tile.")); return { ok: false }; }
    if (tile.isChopped) { reply(player, tr("§c既に伐採済みです。", "§cAlready chopped.")); return { ok: false }; }

    // 💡 労働者の所属・帰属先都市を決定する
    const cityKey = tile.city ? `${tx},${tz}` : resolveOwningCityKey(tx, tz, tile, player.id, getTiles());
    if (cityKey && !tile.city && tile.belongsToCityKey !== cityKey) { tile.belongsToCityKey = cityKey; setTile(tx, tz, tile); }

    if (!cityKey) { reply(player, tr("§c作業エラー: このマスが帰属する都市が存在しません。", "§cWork error: No city owns this tile.")); return { ok: false }; }

    const allTiles = getTiles();
    const cityTile = allTiles[cityKey];
    if (!cityTile || !cityTile.city) { reply(player, tr("§c帰属先の都市が見つかりません。", "§cThe owning city was not found.")); return { ok: false }; }

    // 💡 労働者の行動回数チェック(労働者1人あたり行動回数WORKER_ACTIONS_PER_UNIT。1消費するごとに-1)
    if (!hasAvailableWorkerAction(cityTile.city)) {
        reply(player, tr(`§c[Fail] 労働者が足りません！この作業には帰属都市【${cityTile.city.name}】の労働者が必要です。`, `§c[Fail] Not enough workers! This job needs a worker from the owning city [${cityTile.city.name}].`));
        return { ok: false };
    }

    // 💡 労働者の行動回数を1消費し、伐採効果（住宅上限+1）をその帰属都市に付与
    consumeWorkerAction(cityTile.city);
    cityTile.city.housing += 1;
    
    const [cxStr, czStr] = cityKey.split(",");
    setTile(parseInt(cxStr, 10), parseInt(czStr, 10), cityTile);

    tile.isChopped = true;
    setTile(tx, tz, tile);

    // (演出ブロック消去処理)
    const dimension = player.dimension;
    const blockCx = config.originX + tx * TILE_SIZE + 2;
    const blockCz = config.originZ + tz * TILE_SIZE + 2;
    const y = config.ySurface;
    const air = BlockPermutation.resolve("minecraft:air");

    for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
            for (let dy = 1; dy <= 8; dy++) {
                const block = dimension.getBlock({ x: blockCx + dx, y: y + dy, z: blockCz + dz });
                if (block && (block.typeId.includes("log") || block.typeId.includes("leaves"))) { block.setPermutation(air); }
            }
        }
    }

    broadcastEffect(() => player.runCommand(`playsound dig.wood @a ${player.location.x} ${player.location.y} ${player.location.z}`));
    broadcast(tr(`§d[Chop] ${player.name} が (${tx}, ${tz}) の森を伐採！【${cityTile.city.name}】の労働者の行動回数を1消費し、同都市の住宅上限が +1！`, `§d[Chop] ${player.name} chopped the forest at (${tx}, ${tz})! Used 1 worker action of [${cityTile.city.name}], and that city's housing limit is +1!`));
    return { ok: true };
}

/**
 * 施設をこのプレイヤーの足元のマスに設置する。
 * ・対象マスは自分の領有マスで、都市も施設も無い空きマスである必要がある。
 * ・設置には、帰属都市の労働者の行動回数を1消費する(cmdChopと同じ考え方)。
 */
export function cmdInstallFacility(player, facilityId) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    if (tx < 0 || tz < 0 || tx >= config.width || tz >= config.height) { reply(player, tr("§c範囲外です。", "§cOut of range.")); return { ok: false }; }

    const tile = getTile(tx, tz);
    const check = canInstallFacility(tile, facilityId, player.id, player);
    if (!check.ok) { reply(player, check.message); return { ok: false }; }

    // 💡 労働者の所属・帰属先都市を決定する(cmdChopと同じロジック)
    const allTiles = getTiles();
    const cityKey = resolveOwningCityKey(tx, tz, tile, player.id, allTiles);
    if (!cityKey) { reply(player, tr("§c作業エラー: このマスが帰属する都市が存在しません。", "§cWork error: No city owns this tile.")); return { ok: false }; }
    tile.belongsToCityKey = cityKey;

    const cityTile = allTiles[cityKey];
    if (!cityTile || !cityTile.city) { reply(player, tr("§c帰属先の都市が見つかりません。", "§cThe owning city was not found.")); return { ok: false }; }

    // 💡 労働者の行動回数チェック(伐採と同じ、労働者1人あたり行動回数WORKER_ACTIONS_PER_UNIT)
    if (!hasAvailableWorkerAction(cityTile.city)) {
        reply(player, tr(`§c[Fail] 労働者が足りません！この作業には帰属都市【${cityTile.city.name}】の労働者が必要です。`, `§c[Fail] Not enough workers! This job needs a worker from the owning city [${cityTile.city.name}].`));
        return { ok: false };
    }

    // 💡 労働者の行動回数を1消費してから設置する
    consumeWorkerAction(cityTile.city);
    const [cxStr, czStr] = cityKey.split(",");
    setTile(parseInt(cxStr, 10), parseInt(czStr, 10), cityTile);

    installFacility(tile, facilityId, player.id, player.name);
    setTile(tx, tz, tile);

    const def = getFacilityDef(facilityId);
    const message = def?.installMessage?.(tile, tx, tz) ?? tr(`§e[Complete] ${player.name} が (${tx}, ${tz}) に${def?.label ?? facilityId}を設置しました！`, `§e[Complete] ${player.name} built ${def?.label ?? facilityId} at (${tx}, ${tz})!`);
    broadcast(message);
    return { ok: true };
}

/**
 * 区域の建設をこのプレイヤーの足元のマスに開始する。
 * ・対象マスは自分の領有マスで、都市も区域も無い空きマスである必要がある。
 * ・建設には、帰属都市の生産力を複数ターンかけて使う(施設の即時設置とは異なる)。
 * ・区域を建設中のあいだ、その都市は新しい建造物を着工できない(ユニットは着工できる)。
 */
export function cmdStartDistrict(player, districtId) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    if (tx < 0 || tz < 0 || tx >= config.width || tz >= config.height) { reply(player, tr("§c範囲外です。", "§cOut of range.")); return { ok: false }; }

    const tileKey = `${tx},${tz}`;
    const tile = getTile(tx, tz);

    // 💡 帰属先都市を決定する(cmdChop/cmdInstallFacilityと同じロジック)
    const allTiles = getTiles();
    const cityKey = resolveOwningCityKey(tx, tz, tile, player.id, allTiles);
    if (!cityKey) { reply(player, tr("§c作業エラー: このマスが帰属する都市が存在しません。", "§cWork error: No city owns this tile.")); return { ok: false }; }

    const cityTile = allTiles[cityKey];
    if (!cityTile || !cityTile.city) { reply(player, tr("§c帰属先の都市が見つかりません。", "§cThe owning city was not found.")); return { ok: false }; }

    const check = canStartDistrict(tile, districtId, player.id, cityTile.city, player, allTiles, cityKey);
    if (!check.ok) { reply(player, check.message); return { ok: false }; }

    tile.belongsToCityKey = cityKey;
    startDistrictConstruction(cityTile.city, tile, districtId, tileKey);
    setTile(tx, tz, tile);
    const [cxStr, czStr] = cityKey.split(",");
    setTile(parseInt(cxStr, 10), parseInt(czStr, 10), cityTile);

    const def = getDistrictDef(districtId);
    broadcast(tr(`§e[District] ${player.name} が (${tx}, ${tz}) に、【${cityTile.city.name}】の生産力を使って${def?.label ?? districtId}の建設を開始しました！ (コスト: ${def?.cost ?? "?"})`, `§e[District] ${player.name} started building ${def?.label ?? districtId} at (${tx}, ${tz}) using the production of [${cityTile.city.name}]! (Cost: ${def?.cost ?? "?"})`));
    return { ok: true };
}

/**
 * 区域専用の建造物(社など)の建設を、このプレイヤーの足元にある区域のマスで開始する。
 * ・区域の建設(cmdStartDistrict)と同じ仕組み(都市の生産力・city.districtConstruction)を使う。
 */
export function cmdStartDistrictBuilding(player, buildingId) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    if (tx < 0 || tz < 0 || tx >= config.width || tz >= config.height) { reply(player, tr("§c範囲外です。", "§cOut of range.")); return { ok: false }; }

    const tileKey = `${tx},${tz}`;
    const tile = getTile(tx, tz);

    const allTiles = getTiles();
    const cityKey = resolveOwningCityKey(tx, tz, tile, player.id, allTiles);
    if (!cityKey) { reply(player, tr("§c作業エラー: このマスが帰属する都市が存在しません。", "§cWork error: No city owns this tile.")); return { ok: false }; }

    const cityTile = allTiles[cityKey];
    if (!cityTile || !cityTile.city) { reply(player, tr("§c帰属先の都市が見つかりません。", "§cThe owning city was not found.")); return { ok: false }; }

    const check = canStartDistrictBuilding(tile, buildingId, player.id, cityTile.city, player);
    if (!check.ok) { reply(player, check.message); return { ok: false }; }

    tile.belongsToCityKey = cityKey;
    startDistrictBuildingConstruction(cityTile.city, buildingId, tileKey);
    setTile(tx, tz, tile);
    const [cxStr, czStr] = cityKey.split(",");
    setTile(parseInt(cxStr, 10), parseInt(czStr, 10), cityTile);

    const def = getDistrictBuildingDef(buildingId);
    broadcast(tr(`§e[District] ${player.name} が (${tx}, ${tz}) に、【${cityTile.city.name}】の生産力を使って${def?.label ?? buildingId}の建設を開始しました！ (コスト: ${def?.cost ?? "?"})`, `§e[District] ${player.name} started building ${def?.label ?? buildingId} at (${tx}, ${tz}) using the production of [${cityTile.city.name}]! (Cost: ${def?.cost ?? "?"})`));
    return { ok: true };
}

/** 宗教を創始する(国家全体の信仰力が100に達し、聖地を持っている場合のみ)。 */
export function cmdFoundReligion(player) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const allTiles = getTiles();
    const playerCities = [];
    for (const key in allTiles) {
        if (allTiles[key].ownerId === player.id && allTiles[key].city) {
            playerCities.push({ key, tile: allTiles[key] });
        }
    }

    const check = canFoundReligion(player, player.id, playerCities, allTiles);
    if (!check.ok) { reply(player, check.message); return { ok: false }; }

    const { name } = foundReligion(player);
    broadcast(tr(`§d[Religion] ${player.name} の国家が宗教【${name}】を創始しました！`, `§d[Religion] ${player.name}'s civ founded the religion [${name}]!`));
    return { ok: true };
}

/** 宗教の名前を変更する(創始済みの場合のみ)。 */
export function cmdRenameReligion(player, newName) {
    const result = setReligionName(player, (newName ?? []).join ? newName.join(" ") : newName);
    reply(player, result.message);
    return result;
}

/**
 * 宗教ユニットを、都市の貯留信仰力を使って足元のマスに購入する。
 * ・購入した都市自身のマスに配置する(そのマスに既に宗教ユニットが無いことが条件)。
 */
export function cmdBuyReligiousUnit(player, unitId) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }
    if (!hasFoundedReligion(player)) { reply(player, tr("§c宗教を創始していないと宗教ユニットは購入できません。", "§cYou cannot buy religious units without founding a religion.")); return { ok: false }; }

    const def = getReligiousUnitDef(unitId);
    if (!def) { reply(player, tr("§c不明な宗教ユニットです。", "§cUnknown religious unit.")); return { ok: false }; }

    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    const tile = getTile(tx, tz);
    if (!tile?.city || tile.ownerId !== player.id) { reply(player, tr("§cあなたの都市の上でのみ購入できます。", "§cYou can only buy this while standing on your own city.")); return { ok: false }; }
    if (def.requiresBuilding && !tile.city[def.requiresBuilding]) {
        reply(player, tr(`§cこの都市には【${def.label}】の購入に必要な建造物がありません。`, `§cThis city lacks the building needed to buy [${def.label}].`));
        return { ok: false };
    }
    if (def.requiresInquisitionStarted && !hasStartedInquisition(player)) {
        reply(player, tr(`§c【${def.label}】の購入には審問の開始が必要です。`, `§cBuying [${def.label}] requires starting the Inquisition.`));
        return { ok: false };
    }
    if (tile.religiousUnit) { reply(player, tr("§cこのマスには既に宗教ユニットが存在します。", "§cThere is already a religious unit on this tile.")); return { ok: false }; }

    const cost = getReligiousUnitCost(player, def);
    if ((tile.city.faithStorage ?? 0) < cost) {
        reply(player, tr(`§c信仰力が足りません。(必要: ${cost}、現在: ${Math.floor(tile.city.faithStorage ?? 0)})`, `§cNot enough faith. (Needed: ${cost}, current: ${Math.floor(tile.city.faithStorage ?? 0)})`));
        return { ok: false };
    }

    tile.city.faithStorage -= cost;
    tile.religiousUnit = {
        id: unitId, label: def.label, ownerId: player.id, ownerName: player.name,
        hp: def.hp, maxHp: def.maxHp, movement: def.movement, movementRemaining: def.movement,
        religiousCombatStrength: def.religiousCombatStrength, evangelismPower: def.evangelismPower,
        hasProselytizedThisTurn: false, hasAttackedThisTurn: false,
    };
    setTile(tx, tz, tile);
    // 💡 種別を問わず、宗教ユニットを購入するたびに次回以降の購入コストが上昇する(§11参照)。
    incrementReligiousUnitPurchaseCount(player);

    broadcast(tr(`§d[Faith] ${player.name} が【${tile.city.name}】の信仰力${cost}を使って${def.label}を購入しました！ (次回以降の購入コストは+30されます)`, `§d[Faith] ${player.name} bought a ${def.label} with ${cost} faith from [${tile.city.name}]! (Future purchases cost +30)`));
    return { ok: true };
}

/** 宗教ユニットを移動する(戦闘ユニットとは別レイヤー。移動先に他の制約はない)。 */
export function cmdMoveReligiousUnit(player, fromTx, fromTz, toTx, toTz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const source = getTile(fromTx, fromTz);
    const target = getTile(toTx, toTz);
    const unit = source?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこのマスに移動可能なあなたの宗教ユニットはいません。", "§cYou have no movable religious unit on this tile.")); return { ok: false }; }
    if (!target) { reply(player, tr("§c移動先がマップ外です。", "§cThe destination is outside the map.")); return { ok: false }; }
    if (target.religiousUnit) { reply(player, tr("§c移動先には既に宗教ユニットが存在します。", "§cThere is already a religious unit at the destination.")); return { ok: false }; }

    const distance = Math.max(Math.abs(toTx - fromTx), Math.abs(toTz - fromTz));
    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    if (distance < 1 || distance > remaining) { reply(player, tr("§cそのマスへ移動するには移動力が足りません。", "§cNot enough movement to reach that tile.")); return { ok: false }; }

    source.religiousUnit = null;
    unit.movementRemaining = remaining - distance;
    target.religiousUnit = unit;
    setTile(fromTx, fromTz, source);
    setTile(toTx, toTz, target);
    broadcast(tr(`§d[Missionary] ${player.name} の${unit.label ?? "宗教ユニット"}が (${fromTx}, ${fromTz}) から (${toTx}, ${toTz}) へ移動しました。 (残り移動力: ${unit.movementRemaining})`, `§d[Missionary] ${player.name}'s ${unit.label ?? "religious unit"} moved from (${fromTx}, ${fromTz}) to (${toTx}, ${toTz}). (Movement left: ${unit.movementRemaining})`));
    return { ok: true };
}

/** 隣接する都市に布教する(布教力を1消費し、宗教的圧力を加える。布教力が0になると消滅する)。 */
export function cmdProselytize(player, fromTx, fromTz, targetTx, targetTz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const source = getTile(fromTx, fromTz);
    const unit = source?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこのマスにあなたの宗教ユニットはいません。", "§cYou have no religious unit on this tile.")); return { ok: false }; }
    if (getReligiousUnitDef(unit.id)?.canProselytize === false) {
        reply(player, tr(`§c【${unit.label ?? "この宗教ユニット"}】は布教できません。`, `§c[${unit.label ?? "This religious unit"}] cannot spread religion.`));
        return { ok: false };
    }
    if (unit.hasProselytizedThisTurn) { reply(player, tr("§cこの宗教ユニットは今ターン既に布教しました。(1ターン1回まで)", "§cThis religious unit has already spread religion this turn. (Once per turn)")); return { ok: false }; }

    const distance = Math.max(Math.abs(targetTx - fromTx), Math.abs(targetTz - fromTz));
    if (distance !== 1) { reply(player, tr("§c布教は隣接する都市に対してのみ行えます。", "§cReligion can only be spread to an adjacent city.")); return { ok: false }; }

    const targetTile = getTile(targetTx, targetTz);
    if (!targetTile?.city) { reply(player, tr("§cそのマスには都市がありません。", "§cThere is no city on that tile.")); return { ok: false }; }
    if ((unit.evangelismPower ?? 0) <= 0) { reply(player, tr("§c布教力が残っていません。", "§cNo spread charges left.")); return { ok: false }; }

    const pressure = calculateProselytizePressure(unit);
    addReligiousPressure(targetTile.city, player.id, pressure);
    unit.evangelismPower -= 1;
    unit.hasProselytizedThisTurn = true;

    const religionName = getReligionName(player) ?? tr("自国の宗教", "your religion");
    let message = tr(`§d[Faith] ${player.name} の${unit.label ?? "宗教ユニット"}が【${targetTile.city.name}】で布教し、【${religionName}】の宗教的圧力+${Math.floor(pressure)}！ (残り布教力: ${unit.evangelismPower})`, `§d[Faith] ${player.name}'s ${unit.label ?? "religious unit"} spread religion in [${targetTile.city.name}], +${Math.floor(pressure)} pressure for [${religionName}]! (Spread charges left: ${unit.evangelismPower})`);

    if (unit.evangelismPower <= 0) {
        source.religiousUnit = null;
        message += tr(` §7(布教力を使い果たし、${unit.label ?? "宗教ユニット"}は解散しました)`, ` §7(Out of spread charges, the ${unit.label ?? "religious unit"} disbanded)`);
        setTile(fromTx, fromTz, source);
        refreshUnitLabelAt(fromTx, fromTz);
    } else {
        setTile(fromTx, fromTz, source);
    }
    setTile(targetTx, targetTz, targetTile);
    broadcast(message);
    return { ok: true };
}

/**
 * 戦闘ユニットで、同じマスにいる敵の宗教ユニットを排除する(異教徒の排除)。
 * ・戦闘ユニットの移動力が満タンである必要があり、実行すると移動力を全て消費する。
 * ・宗教ユニットとは無条件で「戦闘」にはならず、一方的に消滅させる。
 * ・同盟関係にある国家の宗教ユニットは排除できない。
 */
export function cmdPurgeHeretic(player, tx, tz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const tile = getTile(tx, tz);
    const combatUnit = tile?.combatUnit;
    const religiousUnit = tile?.religiousUnit;
    if (!combatUnit || combatUnit.ownerId !== player.id) { reply(player, tr("§cこのマスにあなたの戦闘ユニットはいません。", "§cYou have no combat unit on this tile.")); return { ok: false }; }
    if (!religiousUnit) { reply(player, tr("§cこのマスに宗教ユニットはいません。", "§cThere is no religious unit on this tile.")); return { ok: false }; }
    if (religiousUnit.ownerId === player.id) { reply(player, tr("§c自分の宗教ユニットは排除できません。", "§cYou cannot remove your own religious unit.")); return { ok: false }; }
    if (hasDiplomaticAgreement(player.id, religiousUnit.ownerId)) {
        reply(player, tr("§c不可侵条約・同盟を結んでいる国家の宗教ユニットは排除できません。", "§cYou cannot remove religious units of civs you have a non-aggression pact or alliance with."));
        return { ok: false };
    }

    const remaining = combatUnit.movementRemaining ?? combatUnit.movement ?? 0;
    const full = combatUnit.movement ?? 0;
    if (remaining < full) { reply(player, tr("§c移動力が満タンでないと異教徒を排除できません。(今ターンは既に行動済みです)", "§cYou need full movement to remove heretics. (This unit has already acted this turn)")); return { ok: false }; }

    const removedLabel = religiousUnit.label ?? tr("宗教ユニット", "religious unit");
    const removedOwnerName = religiousUnit.ownerName ?? tr("不明な国家", "Unknown civ");
    const defeatedOwnerId = religiousUnit.ownerId;
    tile.religiousUnit = null;
    combatUnit.movementRemaining = 0;
    setTile(tx, tz, tile);
    refreshUnitLabelAt(tx, tz);

    // 💡 異教徒の排除も「宗教ユニットが倒された」扱いとして、最寄りの都市(所有者問わず)の
    //    宗教的圧力を±1000変動させる(§11、宗教ユニット同士の攻撃と共通のルール)。
    let pressureNote = "";
    const shiftedKey = applyReligiousKillPressureShift(getTiles(), tx, tz, player.id, defeatedOwnerId);
    if (shiftedKey) {
        const [skx, skz] = shiftedKey.split(",").map(Number);
        setTile(skx, skz, getTiles()[shiftedKey]);
        pressureNote = tr(` §7(最寄りの都市の宗教的圧力: 自国+1000/${removedOwnerName}-1000)`, ` §7(Religious pressure in the nearest city: yours +1000 / ${removedOwnerName} -1000)`);
    }

    broadcast(tr(`§c[Combat] ${player.name} の${combatUnit.label ?? "戦闘ユニット"}が、(${tx}, ${tz}) にいた${removedOwnerName}の${removedLabel}を排除しました！(異教徒の排除)${pressureNote}`, `§c[Combat] ${player.name}'s ${combatUnit.label ?? "combat unit"} removed ${removedOwnerName}'s ${removedLabel} at (${tx}, ${tz})! (Heretics removed)${pressureNote}`));
    return { ok: true };
}

/**
 * 使徒・審問官(canAttack:trueの宗教ユニット)で、隣接する敵の宗教ユニットを攻撃する。
 * ・戦闘ユニットの攻撃と違い反撃は発生しない、一方的な攻撃。
 * ・1ターンに1回まで(移動力ではなく hasAttackedThisTurn で管理する。布教とは独立した行動)。
 * ・自国の領有マスに立っている側は宗教戦闘力に homeTerritoryCombatBonus が加算される。
 * ・撃破に成功した場合、最寄りの都市(所有者問わず)の宗教的圧力が±1000変動する(§11)。
 */
export function cmdAttackReligiousUnit(player, fromTx, fromTz, targetTx, targetTz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const allTiles = getTiles();
    const source = allTiles[`${fromTx},${fromTz}`];
    const unit = source?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこのマスにあなたの宗教ユニットはいません。", "§cYou have no religious unit on this tile.")); return { ok: false }; }
    const def = getReligiousUnitDef(unit.id);
    if (!def?.canAttack) { reply(player, tr(`§c【${unit.label ?? "この宗教ユニット"}】は敵の宗教ユニットを攻撃できません。`, `§c[${unit.label ?? "This religious unit"}] cannot attack enemy religious units.`)); return { ok: false }; }
    if (unit.hasAttackedThisTurn) { reply(player, tr("§cこの宗教ユニットは今ターン既に攻撃しました。(1ターン1回まで)", "§cThis religious unit has already attacked this turn. (Once per turn)")); return { ok: false }; }

    const distance = Math.max(Math.abs(targetTx - fromTx), Math.abs(targetTz - fromTz));
    if (distance !== 1) { reply(player, tr("§c宗教ユニットへの攻撃は隣接するマスに対してのみ行えます。", "§cReligious units can only attack adjacent tiles.")); return { ok: false }; }

    const targetTile = allTiles[`${targetTx},${targetTz}`];
    const targetUnit = targetTile?.religiousUnit;
    if (!targetUnit) { reply(player, tr("§cそのマスに宗教ユニットはいません。", "§cThere is no religious unit on that tile.")); return { ok: false }; }
    if (targetUnit.ownerId === player.id) { reply(player, tr("§c自分の宗教ユニットは攻撃できません。", "§cYou cannot attack your own religious unit.")); return { ok: false }; }
    if (hasDiplomaticAgreement(player.id, targetUnit.ownerId)) {
        reply(player, tr("§c不可侵条約・同盟を結んでいる国家の宗教ユニットは攻撃できません。", "§cYou cannot attack religious units of civs you have a non-aggression pact or alliance with."));
        return { ok: false };
    }

    const targetDef = getReligiousUnitDef(targetUnit.id);
    const attackerBonus = source.ownerId === player.id ? (def.homeTerritoryCombatBonus ?? 0) : 0;
    const defenderBonus = targetTile.ownerId === targetUnit.ownerId ? (targetDef?.homeTerritoryCombatBonus ?? 0) : 0;
    const damage = resolveReligiousAttack(
        (unit.religiousCombatStrength ?? 0) + attackerBonus,
        (targetUnit.religiousCombatStrength ?? 0) + defenderBonus,
    );
    targetUnit.hp = (targetUnit.hp ?? 0) - damage;
    unit.hasAttackedThisTurn = true;

    let message = tr(`§4[Faith][Combat] ${player.name} の${unit.label ?? "宗教ユニット"}が (${targetTx}, ${targetTz}) の${targetUnit.ownerName ?? "不明な国家"}の${targetUnit.label ?? "宗教ユニット"}に${damage}ダメージ！`, `§4[Faith][Combat] ${player.name}'s ${unit.label ?? "religious unit"} dealt ${damage} damage to ${targetUnit.ownerName ?? "Unknown civ"}'s ${targetUnit.label ?? "religious unit"} at (${targetTx}, ${targetTz})!`);

    if (targetUnit.hp <= 0) {
        const defeatedOwnerId = targetUnit.ownerId;
        const defeatedLabel = targetUnit.label ?? tr("宗教ユニット", "religious unit");
        targetTile.religiousUnit = null;
        message += tr(` §c撃破した！`, ` §cDefeated it!`);
        const shiftedKey = applyReligiousKillPressureShift(allTiles, targetTx, targetTz, player.id, defeatedOwnerId);
        if (shiftedKey) {
            const [skx, skz] = shiftedKey.split(",").map(Number);
            setTile(skx, skz, allTiles[shiftedKey]);
            message += tr(` §7(最寄りの都市の宗教的圧力: 自国+1000/${defeatedLabel}の宗教-1000)`, ` §7(Religious pressure in the nearest city: yours +1000 / ${defeatedLabel}'s religion -1000)`);
        }
    } else {
        message += tr(` §7(残りHP: ${Math.max(0, targetUnit.hp)}/${targetUnit.maxHp ?? 100})`, ` §7(HP left: ${Math.max(0, targetUnit.hp)}/${targetUnit.maxHp ?? 100})`);
    }

    setTile(fromTx, fromTz, source);
    setTile(targetTx, targetTz, targetTile);
    if (targetUnit.hp <= 0) refreshUnitLabelAt(targetTx, targetTz);
    broadcast(message);
    return { ok: true };
}

/**
 * 使徒(canStartInquisition:true)が審問を開始する。布教力が満タン(=一度も布教していない)場合
 * のみ行える一度きりの特殊能力。開始すると国家全体が以後ずっと審問済み扱いになり(再開始不要)、
 * 審問官(requiresInquisitionStarted:trueの宗教ユニット)を購入できるようになる。
 * 実行した使徒自身は使命を終えて消滅する。
 */
export function cmdStartInquisition(player, tx, tz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const tile = getTile(tx, tz);
    const unit = tile?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこのマスにあなたの宗教ユニットはいません。", "§cYou have no religious unit on this tile.")); return { ok: false }; }
    const def = getReligiousUnitDef(unit.id);
    if (!def?.canStartInquisition) { reply(player, tr(`§c【${unit.label ?? "この宗教ユニット"}】は審問を開始できません。`, `§c[${unit.label ?? "This religious unit"}] cannot start the Inquisition.`)); return { ok: false }; }
    if (hasStartedInquisition(player)) { reply(player, tr("§c審問は既に開始されています。", "§cThe Inquisition has already started.")); return { ok: false }; }
    if ((unit.evangelismPower ?? 0) < (def.evangelismPower ?? 0)) {
        reply(player, tr("§c布教力が満タンの使徒のみ審問を開始できます。(一度でも布教した使徒は開始できません)", "§cOnly an Apostle with full spread charges can start the Inquisition. (An Apostle that has spread religion even once cannot)"));
        return { ok: false };
    }

    startInquisition(player);
    const label = unit.label ?? tr("使徒", "Apostle");
    tile.religiousUnit = null;
    setTile(tx, tz, tile);
    refreshUnitLabelAt(tx, tz);

    broadcast(tr(`§4[Inquisition] ${player.name} の${label}が (${tx}, ${tz}) で審問の開始を宣言し、使命を終えて姿を消しました！ 以後、審問官を購入できます。`, `§4[Inquisition] ${player.name}'s ${label} declared the start of the Inquisition at (${tx}, ${tz}) and vanished, its mission complete! Inquisitors can now be purchased.`));
    return { ok: true };
}

/**
 * 審問官(canSuppress:trueの宗教ユニット)が、自分のいるマスが属する都市(所有者問わず。
 * 領地に属していなければ失敗)で弾圧を行う。布教力を1消費し、その都市の自国以外の宗教の
 * 圧力を一律80%削減する(suppressOtherReligions)。布教力を使い果たすと解散する(布教と同じ)。
 */
export function cmdInquisitorSuppress(player, tx, tz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const allTiles = getTiles();
    const tile = allTiles[`${tx},${tz}`];
    const unit = tile?.religiousUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこのマスにあなたの宗教ユニットはいません。", "§cYou have no religious unit on this tile.")); return { ok: false }; }
    const def = getReligiousUnitDef(unit.id);
    if (!def?.canSuppress) { reply(player, tr(`§c【${unit.label ?? "この宗教ユニット"}】は弾圧を行えません。`, `§c[${unit.label ?? "This religious unit"}] cannot perform suppression.`)); return { ok: false }; }
    if ((unit.evangelismPower ?? 0) <= 0) { reply(player, tr("§c布教力が残っていません。", "§cNo spread charges left.")); return { ok: false }; }

    const cityKey = resolveOwningCityKey(tx, tz, tile, tile.ownerId, allTiles);
    const cityTile = cityKey ? allTiles[cityKey] : null;
    if (!cityTile?.city) { reply(player, tr("§cこのマスは、どの都市の領地にも属していません。", "§cThis tile does not belong to any city's territory.")); return { ok: false }; }

    suppressOtherReligions(cityTile.city, player.id);
    unit.evangelismPower -= 1;

    let message = tr(`§4[Inquisition] ${player.name} の${unit.label ?? "審問官"}が【${cityTile.city.name}】で弾圧を行い、自国以外の宗教的圧力を80%削減しました！ (残り布教力: ${unit.evangelismPower})`, `§4[Inquisition] ${player.name}'s ${unit.label ?? "Inquisitor"} suppressed [${cityTile.city.name}], cutting foreign religious pressure by 80%! (Spread charges left: ${unit.evangelismPower})`);
    const dissolved = unit.evangelismPower <= 0;
    if (dissolved) {
        tile.religiousUnit = null;
        message += tr(` §7(布教力を使い果たし、${unit.label ?? "宗教ユニット"}は解散しました)`, ` §7(Out of spread charges, the ${unit.label ?? "religious unit"} disbanded)`);
    }

    setTile(tx, tz, tile);
    if (cityKey !== `${tx},${tz}`) {
        const [ckx, ckz] = cityKey.split(",").map(Number);
        setTile(ckx, ckz, cityTile);
    }
    if (dissolved) refreshUnitLabelAt(tx, tz);
    broadcast(message);
    return { ok: true };
}

function cmdInfo(player) {
    const config = getMapConfig(); reply(player, turnInfoText()); if (!config) return;
    const { tx, tz } = worldToTile(config, Math.floor(player.location.x), Math.floor(player.location.z));
    const tile = getTile(tx, tz);
    if (tile) {
        const chopStatus = tile.isChopped ? tr(" (伐採済)", " (chopped)") : "";
        reply(player, tr(`§b現在地 (${tx}, ${tz}) : [${TERRAIN_TYPES[tile.type]?.label ?? tile.type}${chopStatus}]`, `§bCurrent location (${tx}, ${tz}) : [${TERRAIN_TYPES[tile.type]?.label ?? tile.type}${chopStatus}]`));
        if (tile.city) {
            reply(player, tr(`  - §6【${tile.city.name}】人口: ${tile.city.population}/${tile.city.housing}`, `  - §6[${tile.city.name}] Pop: ${tile.city.population}/${tile.city.housing}`));
        }
    }
}

export function registerScriptCommands() {
    system.afterEvents.scriptEventReceive.subscribe((eventData) => {
        if (eventData.id !== "civ:cmd") return;
        const realPlayer = eventData.sourceEntity;
        if (!realPlayer || realPlayer.typeId !== "minecraft:player") return;

        const args = (eventData.message ? eventData.message.trim() : "").split(/\s+/);
        const sub = (args.shift() ?? "help").toLowerCase();

        system.run(() => {
            // 💡 国家の追加・切替・一覧は「実プレイヤー」自身の操作。現在操作中の国家に関係なく、
            //    常に実プレイヤー本人の権限・所有物として処理する。
            if (sub === "addciv") { cmdAddCiv(realPlayer, args.join(" ")); return; }
            if (sub === "addbot") { cmdAddBot(realPlayer, args.join(" ")); return; }
            if (sub === "switchciv") { cmdSwitchCiv(realPlayer, args[0]); return; }
            if (sub === "civs") { cmdListCivs(realPlayer); return; }
            if (sub === "lang") { cmdSetLanguage(realPlayer, args[0]); return; }

            const player = getActingPlayer(realPlayer); // 💡 現在操作中の国家として振る舞う
            switch (sub) {
                case "generate": cmdGenerate(player, args); break;
                case "join": cmdJoin(player); break;
                case "joinall": cmdJoinAll(player); break;
                case "start": cmdStart(player); break;
                case "end": cmdEndGame(player); break;
                case "endturn": cmdEndTurn(player); break;
                case "forceendturn": cmdForceEndTurn(player); break;
                case "claim": cmdClaim(player); break;
                case "buyrights": cmdBuyRights(player); break;
                case "settle": cmdSettle(player); break;
                case "chop": cmdChop(player); break;
                case "install": cmdInstallFacility(player, args[0]); break;
                case "district": cmdStartDistrict(player, args[0]); break;
                case "districtbuilding": cmdStartDistrictBuilding(player, args[0]); break;
                case "foundreligion": cmdFoundReligion(player); break;
                case "renamereligion": cmdRenameReligion(player, args); break;
                case "buyreligious": cmdBuyReligiousUnit(player, args[0]); break;
                case "info": cmdInfo(player); break;
                case "menu": openMainMenu(player); break;
                // 💡 生産コマンドは統一: /civ:build <worker|missile|tradingPost>
                case "build": cmdStartProduction(player, args[0]); break;
                case "buildworker": cmdStartProduction(player, "worker"); break; // 互換用エイリアス
                case "buildmissile": cmdStartProduction(player, "missile"); break; // 互換用エイリアス
                case "buildtp": cmdStartProduction(player, "tradingPost"); break; // 互換用エイリアス
                case "cancelbuild": cmdCancelProduction(player); break;
                case "rushbuy": cmdRushBuyProduction(player); break;
                case "giftgold": cmdGiftGold(player, args[0], args[1]); break;
                case "research": cmdStartProgress(player, "technology", args[0]); break;
                case "civic": cmdStartProgress(player, "civic", args[0]); break;
                case "launch": {
                    const ltx = parseInt(args[0], 10);
                    const ltz = parseInt(args[1], 10);
                    if (isNaN(ltx) || isNaN(ltz)) { reply(player, tr("§c使用法: /civ:launch <x> <z>", "§cUsage: /civ:launch <x> <z>")); break; }
                    cmdLaunchMissile(player, ltx, ltz);
                    break;
                }
                default: cmdHelp(player);
            }
        });
    });
}

/**
 * 本物のカスタムスラッシュコマンド(例: /civ:settle、/civ:build worker)を登録する。
 * registerScriptCommands() の /scriptevent civ:cmd ... 経由の呼び出しとは独立した、
 * 追加の入り口。コマンド名の入力補完・引数候補が効くバニラのコマンドUIをそのまま使える。
 *
 * 【登録タイミングの制約】
 * カスタムコマンドは system.beforeEvents.startup イベント内でのみ登録できるため、
 * このイベントの購読自体は他のイベントに依存せず、スクリプト読み込み時に直接呼ぶ必要がある
 * (main.js が読み込み時に同期的に呼び出す)。
 *
 * 【権限について】
 * permissionLevel は全コマンドで Any にし、OPのみ実行可能かどうかの判定は既存の
 * 各cmd*関数の内部にある isOperator(player) チェックにそのまま任せる(コマンド一覧に
 * 出るが実行時にメッセージで弾かれる、という従来と同じ挙動を保つ)。
 *
 * 【reload時の制約について】
 * カスタムコマンドの登録内容(引数の型など)は、一度ワールドが読み込まれると
 * 「/reload」だけでは更新できない(既存コマンドの再登録が
 * "cannot change parameters for '<id>' during reload" で失敗する、既知のエンジン側の制約)。
 * この失敗を無視して先に進めないと、1つのコマンドの登録失敗で以降すべてのコマンドが
 * 登録されなくなってしまうため、コマンド/列挙型の登録は1つずつ try/catch で独立させている。
 * 定義を変えた場合は、/reload ではなくワールドを一度抜けて入り直す(またはワールド新規作成)
 * ことで反映される。
 */
export function registerCustomCommands() {
    system.beforeEvents.startup.subscribe((init) => {
        const registry = init.customCommandRegistry;

        const registerEnumSafe = (name, values) => {
            try {
                registry.registerEnum(name, values);
            } catch (e) {
                console.warn?.(`[civ] 列挙型 ${name} の登録に失敗しました(reload時は正常な場合があります。ワールドを一度抜けて入り直してください): ${e}`);
            }
        };

        // 💡 <id|...> のように選べる引数は、PRODUCTION_DEFS などの定義から自動生成する。
        //    新しい生産物/施設/区域などを増やしても、ここのコードは変更不要。
        registerEnumSafe("civ:productionId", getProductionIds());
        registerEnumSafe("civ:facilityId", getFacilityIds());
        registerEnumSafe("civ:districtId", getDistrictIds());
        registerEnumSafe("civ:districtBuildingId", getDistrictBuildingIds());
        registerEnumSafe("civ:religiousUnitId", getReligiousUnitIds());
        registerEnumSafe("civ:technologyId", Object.keys(getDefinitions("technology")));
        registerEnumSafe("civ:civicId", Object.keys(getDefinitions("civic")));
        registerEnumSafe("civ:lang", LANGS);

        /**
         * コマンド実行者が実プレイヤーであることを確認し、実際の処理を呼び出す。
         * fn には (realPlayer, player) が渡される。player は「現在操作中の国家」(civs.js)。
         *
         * 💡 カスタムコマンドのコールバック中は、ブロックの変更やrunCommandなどワールドを変える処理が
         *    できない(beforeイベントと同じ制限)。そのため、scriptEventReceive版と同じく
         *    system.run() で遅らせて実行する。
         * 💡 origin.sourceEntity をそのまま使うと、Player::sendMessage が
         *    "object bound to prototype does not exist" で失敗することがある
         *    (カスタムコマンド用の一時的なハンドルであり、getActingPlayer() の
         *    Object.create() による委譲パターンと相性が悪いとみられる)。
         *    world.getAllPlayers() から同じIDの「本物の」Playerハンドルを取り直すことで回避する。
         */
        function runCivCommand(origin, fn) {
            const sourceEntity = origin?.sourceEntity;
            if (!sourceEntity || sourceEntity.typeId !== "minecraft:player") {
                return { status: CustomCommandStatus.Failure, message: bilingual(tr("§cこのコマンドはプレイヤーからのみ実行できます。", "§cThis command can only be run by a player.")) };
            }
            const realPlayer = getOnlinePlayerById(sourceEntity.id) ?? sourceEntity;
            system.run(() => fn(realPlayer, getActingPlayer(realPlayer)));
            return { status: CustomCommandStatus.Success };
        }

        const cmd = (name, description, params, callback) => {
            try {
                registry.registerCommand(
                    { name: `civ:${name}`, description: bilingual(description), permissionLevel: CommandPermissionLevel.Any, ...params },
                    callback,
                );
            } catch (e) {
                // 💡 1つの登録失敗で以降のコマンドが軒並み登録されなくなるのを防ぐため、
                //    ここで握りつぶして次のコマンドの登録に進む(詳細は関数コメント参照)。
                console.warn?.(`[civ] コマンド civ:${name} の登録に失敗しました(reload時は正常な場合があります。ワールドを一度抜けて入り直してください): ${e}`);
            }
        };

        cmd("generate", tr("マップを生成する(OPのみ)", "Generate the map (OP only)"), {
            mandatoryParameters: [
                { name: "width", type: CustomCommandParamType.Integer },
                { name: "height", type: CustomCommandParamType.Integer },
            ],
        }, (origin, width, height) => runCivCommand(origin, (r, player) => cmdGenerate(player, [String(width), String(height)])));

        cmd("join", tr("ゲームに参加する", "Join the game"), {}, (origin) => runCivCommand(origin, (r, player) => cmdJoin(player)));
        cmd("joinall", tr("ワールドにいる全プレイヤーを一括で参加待機状態にする(OPのみ)", "Put every player in the world on the waiting list at once (OP only)"), {}, (origin) => runCivCommand(origin, (r, player) => cmdJoinAll(player)));
        cmd("start", tr("ゲームを開始する(OPのみ)", "Start the game (OP only)"), {}, (origin) => runCivCommand(origin, (r, player) => cmdStart(player)));
        cmd("end", tr("ゲームをリセットする(OPのみ)", "Reset the game (OP only)"), {}, (origin) => runCivCommand(origin, (r, player) => cmdEndGame(player)));
        cmd("endturn", tr("自分のターンを終了する", "End your turn"), {}, (origin) => runCivCommand(origin, (r, player) => cmdEndTurn(player)));
        cmd("forceendturn", tr("手番を強制的にスキップする(OPのみ)", "Force-skip the current turn (OP only)"), {}, (origin) => runCivCommand(origin, (r, player) => cmdForceEndTurn(player)));
        cmd("claim", tr("周囲の土地を領有する(コスト: 人口1)", "Claim nearby land (cost: 1 population)"), {}, (origin) => runCivCommand(origin, (r, player) => cmdClaim(player)));
        cmd("buyrights", tr("開拓権を獲得する(コスト: 首都人口2)", "Acquire a settling right (cost: 2 capital population)"), {}, (origin) => runCivCommand(origin, (r, player) => cmdBuyRights(player)));
        cmd("settle", tr("都市を建設する(コスト: 開拓権x1)", "Found a city (cost: 1 settling right)"), {}, (origin) => runCivCommand(origin, (r, player) => cmdSettle(player)));
        cmd("chop", tr("足元の森林を伐採して住宅上限+1する", "Chop the forest under you for +1 housing"), {}, (origin) => runCivCommand(origin, (r, player) => cmdChop(player)));

        cmd("install", tr("足元の空き領有マスに施設を設置する", "Build a facility on the empty owned tile under you"), {
            mandatoryParameters: [{ name: "civ:facilityId", type: CustomCommandParamType.Enum }],
        }, (origin, facilityId) => runCivCommand(origin, (r, player) => cmdInstallFacility(player, facilityId)));

        cmd("district", tr("足元の空き領有マスで区域の建設を開始する", "Start building a district on the empty owned tile under you"), {
            mandatoryParameters: [{ name: "civ:districtId", type: CustomCommandParamType.Enum }],
        }, (origin, districtId) => runCivCommand(origin, (r, player) => cmdStartDistrict(player, districtId)));

        cmd("districtbuilding", tr("足元の区域に専用の建造物の建設を開始する", "Start a district building in the district under you"), {
            mandatoryParameters: [{ name: "civ:districtBuildingId", type: CustomCommandParamType.Enum }],
        }, (origin, buildingId) => runCivCommand(origin, (r, player) => cmdStartDistrictBuilding(player, buildingId)));

        cmd("foundreligion", tr("宗教を創始する", "Found a religion"), {}, (origin) => runCivCommand(origin, (r, player) => cmdFoundReligion(player)));

        cmd("renamereligion", tr("創始した宗教の名前を変更する", "Rename the religion you founded"), {
            mandatoryParameters: [{ name: "name", type: CustomCommandParamType.String }],
        }, (origin, name) => runCivCommand(origin, (r, player) => cmdRenameReligion(player, name)));

        cmd("buyreligious", tr("都市の信仰力を使って宗教ユニットを購入する", "Buy a religious unit with city faith"), {
            mandatoryParameters: [{ name: "civ:religiousUnitId", type: CustomCommandParamType.Enum }],
        }, (origin, unitId) => runCivCommand(origin, (r, player) => cmdBuyReligiousUnit(player, unitId)));

        cmd("info", tr("現在の情報を表示する", "Show current info"), {}, (origin) => runCivCommand(origin, (r, player) => cmdInfo(player)));
        cmd("menu", tr("メインメニューを開く", "Open the main menu"), {}, (origin) => runCivCommand(origin, (r, player) => openMainMenu(player)));

        cmd("build", tr("生産(ユニット/建造物)を開始する", "Start production (unit/building)"), {
            mandatoryParameters: [{ name: "civ:productionId", type: CustomCommandParamType.Enum }],
        }, (origin, productionId) => runCivCommand(origin, (r, player) => cmdStartProduction(player, productionId)));

        cmd("cancelbuild", tr("進行中の生産を中止する(蓄積分は次に引き継ぎ)", "Cancel current production (progress carries over)"), {}, (origin) => runCivCommand(origin, (r, player) => cmdCancelProduction(player)));

        cmd("rushbuy", tr("進行中の生産をゴールドで即時購入する", "Buy current production instantly with gold"), {}, (origin) => runCivCommand(origin, (r, player) => cmdRushBuyProduction(player)));

        cmd("giftgold", tr("他国家にゴールドを贈与する", "Gift gold to another civ"), {
            mandatoryParameters: [
                { name: "civId", type: CustomCommandParamType.String },
                { name: "amount", type: CustomCommandParamType.Integer },
            ],
        }, (origin, civId, amount) => runCivCommand(origin, (r, player) => cmdGiftGold(player, civId, amount)));

        cmd("research", tr("技術の研究を開始する", "Start researching a technology"), {
            mandatoryParameters: [{ name: "civ:technologyId", type: CustomCommandParamType.Enum }],
        }, (origin, techId) => runCivCommand(origin, (r, player) => cmdStartProgress(player, "technology", techId)));

        cmd("civic", tr("社会制度の研究を開始する", "Start researching a civic"), {
            mandatoryParameters: [{ name: "civ:civicId", type: CustomCommandParamType.Enum }],
        }, (origin, civicId) => runCivCommand(origin, (r, player) => cmdStartProgress(player, "civic", civicId)));

        cmd("launch", tr("指定マスへミサイルを発射する", "Launch a missile at a tile"), {
            mandatoryParameters: [
                { name: "x", type: CustomCommandParamType.Integer },
                { name: "z", type: CustomCommandParamType.Integer },
            ],
        }, (origin, x, z) => runCivCommand(origin, (r, player) => cmdLaunchMissile(player, x, z)));

        // 💡 国家の追加・切替・一覧は「実プレイヤー」自身の操作(現在操作中の国家に関係なく常に本人扱い)。
        cmd("addciv", tr("ソロテスト用の国家を追加する(OPのみ)", "Add a civ for solo testing (OP only)"), {
            optionalParameters: [{ name: "name", type: CustomCommandParamType.String }],
        }, (origin, name) => runCivCommand(origin, (realPlayer) => cmdAddCiv(realPlayer, name)));

        cmd("addbot", tr("Botを追加し、ゲーム開始前であれば即座に参加させる(OPのみ)", "Add a Bot and have it join right away if the game hasn't started (OP only)"), {
            optionalParameters: [{ name: "name", type: CustomCommandParamType.String }],
        }, (origin, name) => runCivCommand(origin, (realPlayer) => cmdAddBot(realPlayer, name)));

        cmd("switchciv", tr("操作中の国家を切り替える", "Switch the civ you control"), {
            optionalParameters: [{ name: "index", type: CustomCommandParamType.Integer }],
        }, (origin, index) => runCivCommand(origin, (realPlayer) => cmdSwitchCiv(realPlayer, index !== undefined ? String(index) : undefined)));

        cmd("civs", tr("操作できる国家の一覧を表示する", "List the civs you can control"), {}, (origin) => runCivCommand(origin, (realPlayer) => cmdListCivs(realPlayer)));

        // 💡 表示言語は実プレイヤー本人の設定(操作中の国家に関係なく本人に保存する)。
        cmd("lang", tr("表示言語を切り替える(省略時は日本語/英語を交互に切替)", "Change your display language (toggles Japanese/English if omitted)"), {
            optionalParameters: [{ name: "civ:lang", type: CustomCommandParamType.Enum }],
        }, (origin, lang) => runCivCommand(origin, (realPlayer) => cmdSetLanguage(realPlayer, lang)));

        cmd("help", tr("コマンド一覧を表示する", "Show the command list"), {}, (origin) => runCivCommand(origin, (r, player) => cmdHelp(player)));
    });
}

/** 研究・社会制度は都市ではなくプレイヤー全体に属する。 */
export function cmdStartProgress(player, kind, id) {
    if (!isPlayersTurn(player)) {
        reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn."));
        return { ok: false };
    }
    if (!getDefinition(kind, id)) {
        reply(player, tr(`§c不明な${getKindLabel(kind) || "項目"}です。`, `§cUnknown ${getKindLabel(kind) || "item"}.`));
        return { ok: false };
    }
    const result = startProgress(player, kind, id);
    reply(player, result.message);
    return result;
}

export function cmdSignAgreement(player, type, targetId) {
    if (!isPlayersTurn(player)) {
        reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn."));
        return { ok: false };
    }
    const result = signAgreement(player, targetId, type);
    if (result.ok) broadcast(result.message);
    else reply(player, result.message);
    return result;
}

/**
 * 戦闘ユニットをマス間で移動する。戦闘・都市占領はここでは扱わない。
 * 💡 人間プレイヤーの操作(player.isBotが立っていない)の場合のみ、見た目モデルが直進していく
 *    アニメーション(unitModels.js)の完了を待ってから返す。Botは体感速度を落とさないため
 *    アニメーションを待たない(タイルデータの更新自体はどちらも同期的に完了済み)。
 */
export async function cmdMoveCombatUnit(player, fromTx, fromTz, toTx, toTz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const source = getTile(fromTx, fromTz);
    const target = getTile(toTx, toTz);
    const unit = source?.combatUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこのマスに移動可能なあなたの戦闘ユニットはいません。", "§cYou have no movable combat unit on this tile.")); return { ok: false }; }
    if (!target) { reply(player, tr("§c移動先がマップ外です。", "§cThe destination is outside the map.")); return { ok: false }; }
    // 💡 (バグ修正・§13) 敵の都心が陥落(HP<=0)している場合は、駐留ユニットがいても進入できる
    //    (都心のHPは駐留ユニットも含めた防衛力を表す数値であり、陥落=駐留ユニットも共に敗北した
    //    扱いとする)。これが無いと、都心マスにユニットを置いたまま放置するだけでその都市は
    //    HPを0にしても永久に占領不可能になってしまう(都市自体が攻撃対象になり駐留ユニットは
    //    直接の攻撃対象にならない設計のため、駐留ユニットを倒す手段が他に無いことに起因する)。
    // 💡 (バグ修正) canUnitEnterCityTile ではなく isFallenEnemyCityTile を使う。前者は
    //    「進入できるか」の判定で同盟国/不可侵条約相手の健在な都市にもtrueを返すため、
    //    それをそのまま「陥落判定」に使うと健在な味方の都市に進入しただけで駐留ユニットが
    //    「陥落と共に敗北した」扱いで消えてしまっていた(戦争相手かつHP<=0の場合のみに限定)。
    const enemyCityFallen = isFallenEnemyCityTile(unit, target);
    if (target.combatUnit && !enemyCityFallen) { reply(player, tr("§c移動先にはすでに戦闘ユニットが存在します。", "§cThere is already a combat unit at the destination.")); return { ok: false }; }
    if (!canUnitEnterTerrain(unit, target)) {
        reply(player, unit.domain === "naval" ? tr("§c海軍ユニットは水上マス(海・川・池・湖)にしか移動できません。", "§cNaval units can only move on water tiles (sea, river, pond, lake).") : tr("§c陸軍ユニットは陸地マスにしか移動できません(水上・山脈マスには移動できません)。", "§cLand units can only move on land tiles (not water or Mountain Range tiles)."));
        return { ok: false };
    }
    if (!canUnitEnterOwnership(unit, target)) {
        reply(player, tr("§c「関係なし」の相手の領土には移動できません。宣戦布告するか、不可侵条約/同盟を結んでください。", "§cYou cannot enter the territory of a civ you have no relationship with. Declare war, or make a non-aggression pact/alliance."));
        return { ok: false };
    }
    if (!canUnitEnterCityTile(unit, target)) {
        reply(player, tr(`§c【${target.city.name}】はまだ都心のHPが残っているため進入できません。(現在HP: ${Math.max(0, Math.round(target.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP})`, `§c[${target.city.name}] cannot be entered because its city center still has HP. (Current HP: ${Math.max(0, Math.round(target.city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP})`));
        return { ok: false };
    }

    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    if ((fromTx === toTx && fromTz === toTz) || remaining <= 0) { reply(player, tr("§cそのマスへ移動するには移動力が足りません。", "§cNot enough movement to reach that tile.")); return { ok: false }; }
    const reachable = getReachablePositions(unit, fromTx, fromTz, getTiles(), config, remaining);
    const cost = reachable.get(`${toTx},${toTz}`);
    if (cost === undefined) {
        reply(player, tr("§cそのマスへ移動する経路がありません。(移動力が足りないか、経路が他国領土・地形・他ユニットなどに塞がれています)", "§cThere is no path to that tile. (Not enough movement, or the path is blocked by foreign territory, terrain, or other units)"));
        return { ok: false };
    }

    const defeatedGarrison = enemyCityFallen ? target.combatUnit : null;

    source.combatUnit = null;
    unit.movementRemaining = remaining - cost;
    target.combatUnit = unit;
    setTile(fromTx, fromTz, source);
    setTile(toTx, toTz, target);
    const garrisonText = defeatedGarrison ? tr(` §c(駐留していた${defeatedGarrison.label ?? "戦闘ユニット"}は陥落した都心と共に敗北した)`, ` §c(The garrisoned ${defeatedGarrison.label ?? "combat unit"} was defeated along with the fallen city center)`) : "";
    broadcast(tr(`§e[Warrior] ${player.name} の${unit.label ?? "戦闘ユニット"}が (${fromTx}, ${fromTz}) から (${toTx}, ${toTz}) へ移動しました。 (残り移動力: ${unit.movementRemaining})${garrisonText}`, `§e[Warrior] ${player.name}'s ${unit.label ?? "combat unit"} moved from (${fromTx}, ${fromTz}) to (${toTx}, ${toTz}). (Movement left: ${unit.movementRemaining})${garrisonText}`));
    if (!player.isBot) await animateUnitModelMove(fromTx, fromTz, toTx, toTz);
    return { ok: true };
}

/**
 * 戦闘ユニットで隣接(攻撃距離内)の敵ユニットを攻撃する。
 * 先制攻撃(攻撃側→防御側) → 生存していれば反撃(防御側→攻撃側)、の順で解決する。
 * 攻撃を行うと、そのユニットは今ターンの残り移動力を使い切る(以後の移動・再攻撃は不可)。
 */
export function cmdAttackCombatUnit(player, fromTx, fromTz, toTx, toTz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const source = getTile(fromTx, fromTz);
    const target = getTile(toTx, toTz);
    const attacker = source?.combatUnit;
    if (!attacker || attacker.ownerId !== player.id) { reply(player, tr("§cこのマスに攻撃可能なあなたの戦闘ユニットはいません。", "§cYou have no combat unit that can attack on this tile.")); return { ok: false }; }
    if (!target) { reply(player, tr("§c攻撃先がマップ外です。", "§cThe attack target is outside the map.")); return { ok: false }; }
    // 💡 都市が健在なマスに駐留するユニットは、都市自身が防衛の主体になるため直接攻撃できない
    //    (§13)。都市そのものを攻撃するには cmdAttackCity を使う。ただし都心のHPが既に0
    //    (陥落済み)なら、駐留ユニットはもう都市に守られていないので通常通り直接攻撃できる。
    if (target.city && !isFallenEnemyCityTile(attacker, target)) { reply(player, tr("§cこのマスには都市があります。都市への攻撃は別のコマンド/メニューから行ってください。", "§cThere is a city on this tile. Attack cities with a different command/menu.")); return { ok: false }; }

    const defender = target.combatUnit;
    if (!defender) { reply(player, tr("§c攻撃先に戦闘ユニットが存在しません。", "§cThere is no combat unit at the target.")); return { ok: false }; }
    if (defender.ownerId === player.id) { reply(player, tr("§c自分のユニットは攻撃できません。", "§cYou cannot attack your own units.")); return { ok: false }; }
    if (!isAtWar(player.id, defender.ownerId)) { reply(player, tr("§c宣戦布告していない相手のユニットは攻撃できません。外交メニューから宣戦布告してください。", "§cYou cannot attack units of civs you haven't declared war on. Declare war from the diplomacy menu.")); return { ok: false }; }

    const remaining = attacker.movementRemaining ?? attacker.movement ?? 0;
    if (remaining <= 0) { reply(player, tr("§c移動力が残っていないため攻撃できません。", "§cCannot attack because no movement is left.")); return { ok: false }; }

    const range = getAttackRange(attacker);
    const distance = tileDistance(fromTx, fromTz, toTx, toTz);
    if (distance < 1 || distance > range) { reply(player, tr("§cそのマスは攻撃距離外です。", "§cThat tile is out of attack range.")); return { ok: false }; }

    const attackerLabel = attacker.label ?? tr("戦闘ユニット", "combat unit");
    const defenderLabel = defender.label ?? tr("戦闘ユニット", "combat unit");

    // 💡 防御側に隣接する自軍ユニット(攻撃側自身を除く)の数に応じた包囲ボーナスを算出する。
    const flankingAllies = countFlankingAllies(toTx, toTz, player.id, fromTx, fromTz, getTiles());
    const flankingBonus = getFlankingBonus(flankingAllies);
    // 💡 攻撃側と防御側の間のマス距離を算出し、反撃の可否・反撃時の戦闘力選択に用いる。
    const result = resolveCombat(attacker, defender, distance, flankingBonus);
    // 攻撃を行うと、このユニットは今ターンの行動を終える(以後の移動・再攻撃は不可)。
    attacker.movementRemaining = 0;

    source.combatUnit = attacker;
    target.combatUnit = defender;

    const lines = [];
    lines.push(tr(`§c[Combat] ${player.name} の${attackerLabel} (${fromTx}, ${fromTz}) が ${defenderLabel} (${toTx}, ${toTz}) を攻撃！`, `§c[Combat] ${player.name}'s ${attackerLabel} (${fromTx}, ${fromTz}) attacks ${defenderLabel} (${toTx}, ${toTz})!`));
    if (flankingBonus > 0) lines.push(tr(`§7[包囲] 隣接する味方ユニット${flankingAllies}体分のボーナス: 先制攻撃力+${flankingBonus}`, `§7[Flanking] Bonus for ${flankingAllies} adjacent friendly units: first-strike power +${flankingBonus}`));
    lines.push(tr(`§7先制ダメージ: ${result.firstDamage}`, `§7First-strike damage: ${result.firstDamage}`));

    if (result.defenderDestroyed) {
        lines.push(tr(`§c[Defeated] ${defenderLabel}は撃破されました！`, `§c[Defeated] ${defenderLabel} was destroyed!`));
        target.combatUnit = null;
        refreshUnitLabelAt(toTx, toTz);
    } else {
        lines.push(tr(`§7  -> ${defenderLabel} 残りHP: ${Math.max(0, Math.round(defender.hp))}/${defender.maxHp ?? 100}`, `§7  -> ${defenderLabel} HP left: ${Math.max(0, Math.round(defender.hp))}/${defender.maxHp ?? 100}`));
        if (result.counterSkippedReason === "outOfDefenderRange") {
            lines.push(tr(`§7${defenderLabel}の攻撃範囲外からの攻撃のため、反撃はありません。`, `§7No counterattack, because the attack came from outside ${defenderLabel}'s range.`));
        } else {
            lines.push(tr(`§7反撃ダメージ: ${result.counterDamage}`, `§7Counterattack damage: ${result.counterDamage}`));
            if (result.attackerDestroyed) {
                lines.push(tr(`§c[Defeated] ${attackerLabel}は反撃により撃破されました！`, `§c[Defeated] ${attackerLabel} was destroyed by the counterattack!`));
                source.combatUnit = null;
                refreshUnitLabelAt(fromTx, fromTz);
            } else {
                lines.push(tr(`§7  -> ${attackerLabel} 残りHP: ${Math.max(0, Math.round(attacker.hp))}/${attacker.maxHp ?? 100}`, `§7  -> ${attackerLabel} HP left: ${Math.max(0, Math.round(attacker.hp))}/${attacker.maxHp ?? 100}`));
            }
        }
    }

    setTile(fromTx, fromTz, source);
    setTile(toTx, toTz, target);
    broadcast(lines.join("\n"));
    return { ok: true, result };
}

/**
 * 戦闘ユニットで、攻撃距離内にある敵の都市(都心)を攻撃する。都市のマスに戦闘ユニットが
 * 駐留していても、都市自身が防衛の主体になるため(§13)、cmdAttackCombatUnitとは別のこの
 * コマンドを使う(駐留ユニット自体は直接の攻撃対象にならない。都市戦闘力の算出に寄与するのみ)。
 * 攻撃を行うと、そのユニットは今ターンの残り移動力を使い切る。
 */
export function cmdAttackCity(player, fromTx, fromTz, cityTx, cityTz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const source = getTile(fromTx, fromTz);
    const attacker = source?.combatUnit;
    if (!attacker || attacker.ownerId !== player.id) { reply(player, tr("§cこのマスに攻撃可能なあなたの戦闘ユニットはいません。", "§cYou have no combat unit that can attack on this tile.")); return { ok: false }; }

    const allTiles = getTiles();
    const target = allTiles[`${cityTx},${cityTz}`];
    if (!target?.city) { reply(player, tr("§c攻撃先に都市がありません。", "§cThere is no city at the target.")); return { ok: false }; }
    if (target.ownerId === player.id) { reply(player, tr("§c自分の都市は攻撃できません。", "§cYou cannot attack your own city.")); return { ok: false }; }
    if (!isAtWar(player.id, target.ownerId)) { reply(player, tr("§c宣戦布告していない相手の都市は攻撃できません。外交メニューから宣戦布告してください。", "§cYou cannot attack cities of civs you haven't declared war on. Declare war from the diplomacy menu.")); return { ok: false }; }
    // 💡 都心のHPが既に0(陥落済み)の都市はこれ以上攻撃する意味が無い。駐留ユニットが
    //    残っていればcmdAttackCombatUnitで直接攻撃できる(isFallenEnemyCityTile)。
    if ((target.city.hp ?? CITY_MAX_HP) <= 0) {
        reply(player, target.combatUnit
            ? tr("§cこの都市は既に陥落しています。駐留ユニットは通常の攻撃で直接狙えます。", "§cThis city has already fallen. You can target the garrisoned unit directly with a normal attack.")
            : tr("§cこの都市は既に陥落しています。そのマスへ移動して占領してください。", "§cThis city has already fallen. Move onto that tile to capture it."));
        return { ok: false };
    }

    const remaining = attacker.movementRemaining ?? attacker.movement ?? 0;
    if (remaining <= 0) { reply(player, tr("§c移動力が残っていないため攻撃できません。", "§cCannot attack because no movement is left.")); return { ok: false }; }

    const range = getAttackRange(attacker);
    const distance = tileDistance(fromTx, fromTz, cityTx, cityTz);
    if (distance < 1 || distance > range) { reply(player, tr("§cそのマスは攻撃距離外です。", "§cThat tile is out of attack range.")); return { ok: false }; }

    const attackerLabel = attacker.label ?? tr("戦闘ユニット", "combat unit");
    const cityName = target.city.name;

    const garrisonUnit = target.combatUnit?.ownerId === target.ownerId ? target.combatUnit : null;
    const cityStrength = getCityCombatStrength(target.ownerId, allTiles, garrisonUnit);
    const result = resolveCityAttack(attacker, target.city, cityStrength, garrisonUnit);
    attacker.movementRemaining = 0;
    source.combatUnit = attacker;

    const lines = [];
    lines.push(tr(`§c[Siege] ${player.name} の${attackerLabel} (${fromTx}, ${fromTz}) が【${cityName}】(${cityTx}, ${cityTz}) を攻撃！`, `§c[Siege] ${player.name}'s ${attackerLabel} (${fromTx}, ${fromTz}) attacks [${cityName}] (${cityTx}, ${cityTz})!`));
    lines.push(target.city.wall
        ? tr(`§7防壁軽減後ダメージ: ${result.damage} (シールド: -${result.wallDamage} / 都心HP: -${result.hpDamage})`, `§7Damage after walls: ${result.damage} (Shield: -${result.wallDamage} / City center HP: -${result.hpDamage})`)
        : tr(`§7ダメージ: ${result.damage}`, `§7Damage: ${result.damage}`));

    // 💡 都心HPに届いたダメージ(hpDamage)は駐留ユニットのHPにも並列で入る(resolveCityAttack参照)。
    //    都市が陥落したかどうかとは独立に、駐留ユニット単体が力尽きることがある。
    if (garrisonUnit) {
        if (result.garrisonDestroyed) {
            lines.push(tr(`§c[Defeated] 駐留していた${garrisonUnit.label ?? "戦闘ユニット"}は撃破されました！`, `§c[Defeated] The garrisoned ${garrisonUnit.label ?? "combat unit"} was destroyed!`));
            target.combatUnit = null;
            refreshUnitLabelAt(cityTx, cityTz);
        } else {
            lines.push(tr(`§7  -> 駐留${garrisonUnit.label ?? "戦闘ユニット"} 残りHP: ${Math.max(0, Math.round(garrisonUnit.hp))}/${garrisonUnit.maxHp ?? 100}`, `§7  -> Garrisoned ${garrisonUnit.label ?? "combat unit"} HP left: ${Math.max(0, Math.round(garrisonUnit.hp))}/${garrisonUnit.maxHp ?? 100}`));
        }
    }

    if (result.cityDestroyed) {
        lines.push(tr(`§c[Fall]【${cityName}】の都心HPが0になりました！ 敵ユニットが進入・占領できるようになります。`, `§c[Fall] The city center HP of [${cityName}] reached 0! Enemy units can now enter and capture it.`));
    } else {
        const wallText = target.city.wall ? tr(` §7| シールド: ${Math.max(0, Math.round(target.city.wallHp ?? 0))}/${WALL_MAX_HP}`, ` §7| Shield: ${Math.max(0, Math.round(target.city.wallHp ?? 0))}/${WALL_MAX_HP}`) : "";
        lines.push(tr(`§7  -> 【${cityName}】 残りHP: ${Math.max(0, Math.round(target.city.hp))}/${CITY_MAX_HP}${wallText}`, `§7  -> [${cityName}] HP left: ${Math.max(0, Math.round(target.city.hp))}/${CITY_MAX_HP}${wallText}`));
        if (result.counterSkippedReason === "notMelee") {
            lines.push(tr(`§7遠距離/攻城ユニットのため、都市からの反撃はありません。`, `§7No counterattack from the city against ranged/siege units.`));
        } else {
            lines.push(tr(`§7都市からの反撃ダメージ: ${result.counterDamage} (都市戦闘力: ${cityStrength})`, `§7City counterattack damage: ${result.counterDamage} (City strength: ${cityStrength})`));
            if (result.attackerDestroyed) {
                lines.push(tr(`§c[Defeated] ${attackerLabel}は都市の反撃により撃破されました！`, `§c[Defeated] ${attackerLabel} was destroyed by the city's counterattack!`));
                source.combatUnit = null;
                refreshUnitLabelAt(fromTx, fromTz);
            } else {
                lines.push(tr(`§7  -> ${attackerLabel} 残りHP: ${Math.max(0, Math.round(attacker.hp))}/${attacker.maxHp ?? 100}`, `§7  -> ${attackerLabel} HP left: ${Math.max(0, Math.round(attacker.hp))}/${attacker.maxHp ?? 100}`));
            }
        }
    }

    setTile(fromTx, fromTz, source);
    setTile(cityTx, cityTz, target);
    broadcast(lines.join("\n"));
    return { ok: true, result };
}

// ==================== §航空戦: 航空ユニット(支援偵察・支援防御・戦闘機・戦略爆撃機) ====================
// 陸軍/海軍と違ってマス上を移動しない。都市の航空基地(city.airbase.units、airbase.js)に
// 配置され、そこから出撃・略奪・哨戒・帰投(移設)する。命令の対象は「拠点(baseTx,baseTz)」+
// 「その拠点内でのユニット番号(unitIndex、city.airbase.unitsの配列インデックス)」で指定する。

/**
 * baseTx,baseTz の自国都市の航空基地から、unitIndex番目の自国航空ユニットを取得する
 * (cmdAirStrike/cmdAirPillage/cmdSetAirPatrol/cmdRebaseAirUnitで共通のルックアップ)。
 */
function getOwnBasedAirUnit(player, baseTx, baseTz, unitIndex) {
    const baseTile = getTile(baseTx, baseTz);
    if (!baseTile?.city) return { ok: false, message: tr("§cこのマスに都市がありません。", "§cThere is no city on this tile.") };
    if (baseTile.ownerId !== player.id) return { ok: false, message: tr("§cこの都市の所有権がありません。", "§cYou don't own this city.") };
    const unit = getBasedAirUnits(baseTile.city)[unitIndex];
    if (!unit || unit.ownerId !== player.id) return { ok: false, message: tr("§cこの航空基地にそのユニットはいません。", "§cThat unit is not at this airbase.") };
    return { ok: true, baseTile, unit };
}

/**
 * 航空ユニットが出撃(cmdAirStrike/cmdAirPillage)する際、対空砲(antiAir。確実な迎撃・撃墜、
 * 既存のミサイル迎撃と同じヘルパー)→哨戒中の迎撃ユニット(airbase.js の
 * findInterceptingPatrolUnit。ダメージを与えるのみで、撃墜しない限り出撃自体は成立する)の順で
 * 迎撃を試みる。対空砲が迎撃した場合は出撃元の航空基地からユニットを除去するところまで行う。
 * @returns {{ destroyed: boolean } | null} 迎撃が発生しなければ null。
 */
function tryInterceptAirStrike(tiles, player, attacker, baseTile, targetTx, targetTz) {
    const antiAir = findInterceptingAntiAirCity(tiles, targetTx, targetTz, attacker.ownerId);
    if (antiAir) {
        antiAir.city.antiAirUsedThisTurn = true;
        const [itx, itz] = antiAir.key.split(",").map(Number);
        setTile(itx, itz, tiles[antiAir.key]);
        removeBasedAirUnit(baseTile.city, attacker);
        broadcast(tr(`§b[AntiAir]【${antiAir.city.name}】の対空砲が ${player.name} の${attacker.label ?? "航空ユニット"}を迎撃・撃墜しました！`, `§b[AntiAir] The Anti-Air Gun of [${antiAir.city.name}] intercepted and shot down ${player.name}'s ${attacker.label ?? "air unit"}!`));
        return { destroyed: true };
    }

    const patrol = findInterceptingPatrolUnit(tiles, targetTx, targetTz, attacker.ownerId);
    if (patrol) {
        const result = resolveAirPatrolInterception(patrol.unit, attacker, patrol.bonus);
        patrol.unit.interceptedThisTurn = true;
        patrol.unit.actedThisTurn = true;
        const [ptx, ptz] = patrol.cityKey.split(",").map(Number);
        setTile(ptx, ptz, tiles[patrol.cityKey]);
        if (result.attackerDestroyed) {
            removeBasedAirUnit(baseTile.city, attacker);
            broadcast(tr(`§b[Intercept]【${patrol.city.name}】の${patrol.unit.label ?? "哨戒機"}が ${player.name} の${attacker.label ?? "航空ユニット"}を迎撃・撃墜しました！`, `§b[Intercept] The ${patrol.unit.label ?? "patrol plane"} of [${patrol.city.name}] intercepted and shot down ${player.name}'s ${attacker.label ?? "air unit"}!`));
            return { destroyed: true };
        }
        broadcast(tr(`§b[Intercept]【${patrol.city.name}】の${patrol.unit.label ?? "哨戒機"}が ${player.name} の${attacker.label ?? "航空ユニット"}を迎撃(ダメージ: ${result.damage}、残りHP: ${Math.max(0, Math.round(attacker.hp))}/${attacker.maxHp ?? 100})！このまま出撃が続行されます。`, `§b[Intercept] The ${patrol.unit.label ?? "patrol plane"} of [${patrol.city.name}] intercepted ${player.name}'s ${attacker.label ?? "air unit"} (Damage: ${result.damage}, HP left: ${Math.max(0, Math.round(attacker.hp))}/${attacker.maxHp ?? 100})! The sortie continues.`));
        return { destroyed: false };
    }
    return null;
}

/**
 * 航空ユニットが拠点(baseTx,baseTz)から出撃し、攻撃距離内にある敵ユニット/敵都市を直接攻撃する
 * (拠点そのものは移動しない。§航空戦)。tryInterceptAirStrikeを経てから、通常の戦闘解決
 * (resolveCombat/resolveCityAttack。既存の陸海軍ユニットの攻撃と同じ計算式)を行う。
 * 1ユニット1ターン1回まで(actedThisTurn。哨戒の切り替えは対象外)。
 */
export function cmdAirStrike(player, baseTx, baseTz, unitIndex, targetTx, targetTz) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const lookup = getOwnBasedAirUnit(player, baseTx, baseTz, unitIndex);
    if (!lookup.ok) { reply(player, lookup.message); return { ok: false }; }
    const { baseTile, unit } = lookup;
    if (unit.actedThisTurn) { reply(player, tr("§cこのユニットは今ターン既に行動済みです。", "§cThis unit has already acted this turn.")); return { ok: false }; }

    const range = getAttackRange(unit);
    const distance = tileDistance(baseTx, baseTz, targetTx, targetTz);
    if (distance < 1 || distance > range) { reply(player, tr("§cそのマスは攻撃距離外です。", "§cThat tile is out of attack range.")); return { ok: false }; }

    const tiles = getTiles();
    const config = getMapConfig();
    const hasAgreementFn = (a, b) => !isAtWar(a, b);
    const cityTarget = getAttackableCityTargets(baseTx, baseTz, player.id, unit, tiles, config, hasAgreementFn)
        .find((t) => t.tx === targetTx && t.tz === targetTz);
    const unitTarget = cityTarget ? null : getAttackableTargets(baseTx, baseTz, player.id, unit, tiles, config, hasAgreementFn)
        .find((t) => t.tx === targetTx && t.tz === targetTz);
    if (!cityTarget && !unitTarget) { reply(player, tr("§c有効な攻撃対象がそのマスにありません。", "§cThere is no valid attack target on that tile.")); return { ok: false }; }

    const interception = tryInterceptAirStrike(tiles, player, unit, baseTile, targetTx, targetTz);
    if (interception?.destroyed) {
        setTile(baseTx, baseTz, baseTile);
        return { ok: true, intercepted: true };
    }

    const attackerLabel = unit.label ?? tr("航空ユニット", "air unit");
    const lines = [];

    if (cityTarget) {
        const target = cityTarget.tile;
        const cityName = target.city.name;
        const garrisonUnit = target.combatUnit?.ownerId === target.ownerId ? target.combatUnit : null;
        const cityStrength = getCityCombatStrength(target.ownerId, tiles, garrisonUnit);
        const result = resolveCityAttack(unit, target.city, cityStrength, garrisonUnit);

        lines.push(tr(`§c[Airstrike] ${player.name} の${attackerLabel}(拠点: ${baseTx}, ${baseTz})が【${cityName}】(${targetTx}, ${targetTz})を空爆！`, `§c[Airstrike] ${player.name}'s ${attackerLabel} (base: ${baseTx}, ${baseTz}) bombed [${cityName}] (${targetTx}, ${targetTz})!`));
        lines.push(target.city.wall
            ? tr(`§7防壁軽減後ダメージ: ${result.damage} (シールド: -${result.wallDamage} / 都心HP: -${result.hpDamage})`, `§7Damage after walls: ${result.damage} (Shield: -${result.wallDamage} / City center HP: -${result.hpDamage})`)
            : tr(`§7ダメージ: ${result.damage}`, `§7Damage: ${result.damage}`));
        if (garrisonUnit) {
            if (result.garrisonDestroyed) {
                lines.push(tr(`§c[Defeated] 駐留していた${garrisonUnit.label ?? "戦闘ユニット"}は撃破されました！`, `§c[Defeated] The garrisoned ${garrisonUnit.label ?? "combat unit"} was destroyed!`));
                target.combatUnit = null;
                refreshUnitLabelAt(targetTx, targetTz);
            } else {
                lines.push(tr(`§7  -> 駐留${garrisonUnit.label ?? "戦闘ユニット"} 残りHP: ${Math.max(0, Math.round(garrisonUnit.hp))}/${garrisonUnit.maxHp ?? 100}`, `§7  -> Garrisoned ${garrisonUnit.label ?? "combat unit"} HP left: ${Math.max(0, Math.round(garrisonUnit.hp))}/${garrisonUnit.maxHp ?? 100}`));
            }
        }
        if (result.cityDestroyed) {
            lines.push(tr(`§c[Fall]【${cityName}】の都心HPが0になりました！ 敵ユニットが進入・占領できるようになります。`, `§c[Fall] The city center HP of [${cityName}] reached 0! Enemy units can now enter and capture it.`));
        } else {
            lines.push(tr(`§7  -> 【${cityName}】 残りHP: ${Math.max(0, Math.round(target.city.hp))}/${CITY_MAX_HP}`, `§7  -> [${cityName}] HP left: ${Math.max(0, Math.round(target.city.hp))}/${CITY_MAX_HP}`));
        }
        setTile(targetTx, targetTz, target);
    } else {
        const target = unitTarget.tile;
        const defender = unitTarget.unit;
        const defenderLabel = defender.label ?? tr("戦闘ユニット", "combat unit");
        const flankingAllies = countFlankingAllies(targetTx, targetTz, player.id, baseTx, baseTz, tiles);
        const result = resolveCombat(unit, defender, distance, getFlankingBonus(flankingAllies));

        lines.push(tr(`§c[Airstrike] ${player.name} の${attackerLabel}(拠点: ${baseTx}, ${baseTz})が ${defenderLabel}(${targetTx}, ${targetTz})を空爆！`, `§c[Airstrike] ${player.name}'s ${attackerLabel} (base: ${baseTx}, ${baseTz}) bombed ${defenderLabel} (${targetTx}, ${targetTz})!`));
        lines.push(tr(`§7ダメージ: ${result.firstDamage}`, `§7Damage: ${result.firstDamage}`));
        if (result.defenderDestroyed) {
            lines.push(tr(`§c[Defeated] ${defenderLabel}は撃破されました！`, `§c[Defeated] ${defenderLabel} was destroyed!`));
            target.combatUnit = null;
            refreshUnitLabelAt(targetTx, targetTz);
        } else {
            lines.push(tr(`§7  -> ${defenderLabel} 残りHP: ${Math.max(0, Math.round(defender.hp))}/${defender.maxHp ?? 100}`, `§7  -> ${defenderLabel} HP left: ${Math.max(0, Math.round(defender.hp))}/${defender.maxHp ?? 100}`));
            if (result.counterSkippedReason === "outOfDefenderRange") {
                lines.push(tr(`§7${defenderLabel}の攻撃範囲外からの出撃のため、反撃はありません。`, `§7No counterattack, because the sortie came from outside ${defenderLabel}'s range.`));
            } else {
                lines.push(tr(`§7反撃ダメージ: ${result.counterDamage}`, `§7Counterattack damage: ${result.counterDamage}`));
                if (result.attackerDestroyed) {
                    lines.push(tr(`§c[Defeated] ${attackerLabel}は反撃により撃墜されました！`, `§c[Defeated] ${attackerLabel} was shot down by the counterattack!`));
                } else {
                    lines.push(tr(`§7  -> ${attackerLabel} 残りHP: ${Math.max(0, Math.round(unit.hp))}/${unit.maxHp ?? 100}`, `§7  -> ${attackerLabel} HP left: ${Math.max(0, Math.round(unit.hp))}/${unit.maxHp ?? 100}`));
                }
            }
        }
        setTile(targetTx, targetTz, target);
    }

    unit.actedThisTurn = true;
    if ((unit.hp ?? 0) <= 0) removeBasedAirUnit(baseTile.city, unit);
    setTile(baseTx, baseTz, baseTile);
    broadcast(lines.join("\n"));
    return { ok: true };
}

/**
 * 略奪(§航空戦)。戦略爆撃機のみ実行できる(哨戒できない代わりに持つ能力)。HPが最大値の
 * PILLAGE_MIN_HP_RATIO(50%)以上残っている場合のみ実行でき、対象マスの施設、または完成済みの
 * 区域にある区域専用建造物を1つ破壊する(陸軍の略奪と違い戦利品・ゴールドは得られない)。
 */
export function cmdAirPillage(player, baseTx, baseTz, unitIndex, targetTx, targetTz) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const lookup = getOwnBasedAirUnit(player, baseTx, baseTz, unitIndex);
    if (!lookup.ok) { reply(player, lookup.message); return { ok: false }; }
    const { baseTile, unit } = lookup;
    if (unit.airRole !== "bomber") { reply(player, tr("§c略奪は戦略爆撃機のみ実行できます。", "§cOnly Strategic Bombers can pillage.")); return { ok: false }; }
    if (unit.actedThisTurn) { reply(player, tr("§cこのユニットは今ターン既に行動済みです。", "§cThis unit has already acted this turn.")); return { ok: false }; }
    if ((unit.hp ?? 0) < (unit.maxHp ?? 100) * PILLAGE_MIN_HP_RATIO) {
        reply(player, tr(`§c略奪にはHPが最大値の${Math.round(PILLAGE_MIN_HP_RATIO * 100)}%以上残っている必要があります。(現在: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100})`, `§cPillaging requires at least ${Math.round(PILLAGE_MIN_HP_RATIO * 100)}% of max HP. (Current: ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100})`));
        return { ok: false };
    }

    const range = getAttackRange(unit);
    const distance = tileDistance(baseTx, baseTz, targetTx, targetTz);
    if (distance < 1 || distance > range) { reply(player, tr("§cそのマスは攻撃距離外です。", "§cThat tile is out of attack range.")); return { ok: false }; }

    const tiles = getTiles();
    const targetKey = `${targetTx},${targetTz}`;
    const target = tiles[targetKey];
    if (!target || !target.ownerId || target.ownerId === player.id) { reply(player, tr("§c略奪対象は敵国の領有マスである必要があります。", "§cThe pillage target must be a tile owned by an enemy civ.")); return { ok: false }; }
    if (!isAtWar(player.id, target.ownerId)) { reply(player, tr("§c宣戦布告していない相手は略奪できません。外交メニューから宣戦布告してください。", "§cYou cannot pillage civs you haven't declared war on. Declare war from the diplomacy menu.")); return { ok: false }; }

    // 💡 壊せるものが無いマスには出撃しない(迎撃判定より先に確かめ、無駄に撃墜されるのを防ぐ)。
    const pillageTarget = findPillageTarget(target, tiles);
    if (!pillageTarget) { reply(player, tr("§cそのマスには略奪できる施設・建造物がありません。", "§cThere are no facilities or buildings to pillage on that tile.")); return { ok: false }; }

    const interception = tryInterceptAirStrike(tiles, player, unit, baseTile, targetTx, targetTz);
    if (interception?.destroyed) {
        setTile(baseTx, baseTz, baseTile);
        return { ok: true, intercepted: true };
    }

    let pillageMessage;
    if (pillageTarget.kind === "facility") {
        pillageMessage = tr(`§c[Pillage] ${player.name} の${unit.label ?? "戦略爆撃機"}(拠点: ${baseTx}, ${baseTz})が (${targetTx}, ${targetTz}) の${target.facility.label ?? "施設"}を破壊しました！`, `§c[Pillage] ${player.name}'s ${unit.label ?? "Strategic Bomber"} (base: ${baseTx}, ${baseTz}) destroyed the ${target.facility.label ?? "facility"} at (${targetTx}, ${targetTz})!`);
        target.facility = null;
    } else {
        const { ownerCity, buildingId } = pillageTarget;
        const def = DISTRICT_BUILDING_DEFS[buildingId];
        ownerCity[buildingId] = false;
        def.onReplaced?.(ownerCity);
        pillageMessage = tr(`§c[Pillage] ${player.name} の${unit.label ?? "戦略爆撃機"}(拠点: ${baseTx}, ${baseTz})が (${targetTx}, ${targetTz}) の${target.district.label ?? "区域"}にある${def.label}を破壊しました！`, `§c[Pillage] ${player.name}'s ${unit.label ?? "Strategic Bomber"} (base: ${baseTx}, ${baseTz}) destroyed the ${def.label} in the ${target.district.label ?? "district"} at (${targetTx}, ${targetTz})!`);
    }

    unit.actedThisTurn = true;
    setTile(baseTx, baseTz, baseTile);
    setTile(targetTx, targetTz, target);
    if (target.belongsToCityKey && target.belongsToCityKey !== targetKey) {
        const [otx, otz] = target.belongsToCityKey.split(",").map(Number);
        setTile(otx, otz, tiles[target.belongsToCityKey]);
    }
    broadcast(pillageMessage);
    return { ok: true };
}

/**
 * 航空ユニットの哨戒状態を切り替える(戦略爆撃機・支援偵察機は哨戒できない)。哨戒中は、
 * 拠点からAIR_PATROL_INTERCEPT_RADIUSマス以内への敵の空爆を迎撃できる(airbase.js参照)。
 * 行動回数(actedThisTurn)を消費しないため、いつでも切り替えられる。
 */
export function cmdSetAirPatrol(player, baseTx, baseTz, unitIndex, patrol) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const lookup = getOwnBasedAirUnit(player, baseTx, baseTz, unitIndex);
    if (!lookup.ok) { reply(player, lookup.message); return { ok: false }; }
    const { baseTile, unit } = lookup;
    if (!canAirUnitPatrol(unit)) {
        reply(player, tr("§cこのユニットは哨戒できません。", "§cThis unit cannot patrol."));
        return { ok: false };
    }

    unit.patrol = !!patrol;
    setTile(baseTx, baseTz, baseTile);
    broadcast(tr(`§b[Patrol] ${player.name} の${unit.label ?? "航空ユニット"}(拠点: ${baseTx}, ${baseTz})が哨戒を${unit.patrol ? "開始" : "解除"}しました。`, `§b[Patrol] ${player.name}'s ${unit.label ?? "air unit"} (base: ${baseTx}, ${baseTz}) ${unit.patrol ? "started" : "stopped"} patrolling.`));
    return { ok: true };
}

/**
 * 航空ユニットを、航続距離(movement)以内にある自国の別の航空基地へ移設する(§航空戦。
 * 陸海軍の移動に相当する)。移設先に空き枠が必要。1ユニット1ターン1回まで(actedThisTurn。
 * 出撃・略奪と共有)。
 */
export function cmdRebaseAirUnit(player, baseTx, baseTz, unitIndex, targetBaseTx, targetBaseTz) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const lookup = getOwnBasedAirUnit(player, baseTx, baseTz, unitIndex);
    if (!lookup.ok) { reply(player, lookup.message); return { ok: false }; }
    const { baseTile, unit } = lookup;
    if (unit.actedThisTurn) { reply(player, tr("§cこのユニットは今ターン既に行動済みです。", "§cThis unit has already acted this turn.")); return { ok: false }; }
    if (baseTx === targetBaseTx && baseTz === targetBaseTz) { reply(player, tr("§c同じ航空基地には移設できません。", "§cCannot rebase to the same airbase.")); return { ok: false }; }

    const targetTile = getTile(targetBaseTx, targetBaseTz);
    if (!targetTile?.city || targetTile.ownerId !== player.id) { reply(player, tr("§c移設先は自国の都市である必要があります。", "§cThe rebase destination must be one of your cities.")); return { ok: false }; }

    const distance = tileDistance(baseTx, baseTz, targetBaseTx, targetBaseTz);
    if (distance > (unit.movement ?? 0)) {
        reply(player, tr(`§c航続距離が足りません。(必要: ${distance}、航続距離: ${unit.movement ?? 0})`, `§cNot enough range. (Needed: ${distance}, range: ${unit.movement ?? 0})`));
        return { ok: false };
    }

    const tiles = getTiles();
    const targetKey = `${targetBaseTx},${targetBaseTz}`;
    const capacity = getAirbaseCapacity(targetTile.city, targetKey, tiles);
    const basedCount = getBasedAirUnits(targetTile.city).length;
    if (basedCount >= capacity) {
        reply(player, tr(`§c移設先の航空基地に空き枠がありません。(枠: ${basedCount}/${capacity})`, `§cThe destination airbase has no free slots. (Slots: ${basedCount}/${capacity})`));
        return { ok: false };
    }

    removeBasedAirUnit(baseTile.city, unit);
    addBasedAirUnit(targetTile.city, unit);
    unit.actedThisTurn = true;

    setTile(baseTx, baseTz, baseTile);
    setTile(targetBaseTx, targetBaseTz, targetTile);
    broadcast(tr(`§e[Rebase] ${player.name} の${unit.label ?? "航空ユニット"}が (${baseTx}, ${baseTz}) から (${targetBaseTx}, ${targetBaseTz}) の航空基地へ移設しました。`, `§e[Rebase] ${player.name}'s ${unit.label ?? "air unit"} rebased from (${baseTx}, ${baseTz}) to the airbase at (${targetBaseTx}, ${targetBaseTz}).`));
    return { ok: true };
}

/**
 * 都市に自分の戦闘ユニットが存在し、かつそのユニットの移動力が最大値のまま(今ターン未行動)
 * であれば、その都市を占領してオーナーを自分に切り替える。
 * この都市に帰属していた領有マス(belongsToCityKey が一致するマス)も同時に占領する。
 */
export function cmdCaptureCity(player, tx, tz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const cityKey = `${tx},${tz}`;
    const tiles = getTiles();
    const tile = tiles[cityKey];
    if (!tile || !tile.city) { reply(player, tr("§cこのマスに都市がありません。", "§cThere is no city on this tile.")); return { ok: false }; }
    if (!tile.ownerId || tile.ownerId === player.id) { reply(player, tr("§cこの都市はすでにあなたのものです。", "§cThis city is already yours.")); return { ok: false }; }
    if (!isAtWar(player.id, tile.ownerId)) { reply(player, tr("§c宣戦布告していない相手の都市は占領できません。外交メニューから宣戦布告してください。", "§cYou cannot capture cities of civs you haven't declared war on. Declare war from the diplomacy menu.")); return { ok: false }; }

    const unit = tile.combatUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこの都市にあなたの戦闘ユニットがいません。", "§cYou have no combat unit in this city.")); return { ok: false }; }

    const maxMovement = unit.movement ?? 0;
    const remaining = unit.movementRemaining ?? maxMovement;
    if (remaining < maxMovement) { reply(player, tr("§c占領するには移動力が最大値残っている必要があります。(今ターンは既に行動済みです)", "§cCapturing requires full movement. (This unit has already acted this turn)")); return { ok: false }; }

    const previousOwnerId = tile.ownerId;
    const previousOwnerName = tile.ownerName ?? tr("不明", "Unknown");
    const cityName = tile.city.name;

    tile.ownerId = player.id;
    tile.ownerName = player.name;
    unit.movementRemaining = 0;
    tile.combatUnit = unit;

    // 💡 占領した都市の都心HP・防壁シールドは満タンに戻す(占領直後にすぐ奪い返されるのを防ぐ、
    //    新しい統治下での再出発という位置づけ)。防壁そのものは破壊せず引き継ぐ(他の建造物と同じ)。
    loseSpaceProgram(tile.city, previousOwnerName);
    delete tile.city.project; // 前の持ち主が選んだ使い道(§8)は引き継がない
    tile.city.hp = CITY_MAX_HP;
    if (tile.city.wall) tile.city.wallHp = WALL_MAX_HP;
    tile.city.attackedRecently = false;
    tile.city.attackedSinceOwnerTurn = false;
    tile.city.rangedAttackUsedThisTurn = false;

    // 💡 世界遺産(新要素)の予約は着工した civId に紐づくため、その civ から都市そのものを
    //    奪っても予約は自動では移らない。生産中だった世界遺産があれば、旧オーナーの予約を
    //    解放して占領側の予約に付け替える(そのままだと旧オーナーが二度とその都市を
    //    触れなくなった後、生産中止や都市破壊でも解放条件(civId一致)を満たせず、
    //    その世界遺産が試合中ずっと誰も着工できなくなってしまう)。
    const capturedWonderId = tile.city.production?.id;
    if (capturedWonderId && PRODUCTION_DEFS[capturedWonderId]?.isWonder) {
        releaseWonder(capturedWonderId, previousOwnerId);
        claimWonder(capturedWonderId, player.id);
    }
    // 💡 (バグ修正) 建設中だけでなく、完成済みの世界遺産(city.pyramids等)も占領側にそのまま
    //    引き継がれる。旧オーナーの予約を解放して占領側の予約に付け替えないと、その遺産IDが
    //    永久にロックされ、誰も(占領側含め)二度と建設できなくなってしまう。
    for (const id in PRODUCTION_DEFS) {
        if (PRODUCTION_DEFS[id].isWonder && tile.city[id]) {
            releaseWonder(id, previousOwnerId);
            claimWonder(id, player.id);
        }
    }

    // 💡 占領した都市はそのまま自分の首都にはならない(通常の都市として扱う)。
    //    首都を占領しても占領側にそのまま首都権が移ってしまうバグの修正。
    //    占領側がここを首都にしたい場合は、改めて「遷都」を生産する必要がある。
    const capturedCapital = !!tile.city.isCapital;
    if (capturedCapital) {
        tile.city.isCapital = false;
    }

    // 💡 §航空戦。この都市の航空基地に配置中だった旧オーナーの航空ユニットは、地上で
    //    捕捉されたものとして撃墜扱いにする(マス上に存在しないため、占領側が引き継ぐ・
    //    逃げる、といった選択肢を実装するスコープ外。滑走路・飛行場の枠自体は施設/区域として
    //    そのまま占領側に引き継がれるので、次に生産する航空ユニットからはそのまま使える)。
    const lostAirUnitCount = getBasedAirUnits(tile.city).length;
    if (lostAirUnitCount > 0) tile.city.airbase = { units: [] };

    // 💡 この都市に帰属していた領有マス(belongsToCityKey が一致するマス)も同時に占領する
    let capturedTileCount = 0;
    let capturedFacilityCount = 0;
    let capturedDistrictCount = 0;
    const capturedTileKeys = [];
    for (const key in tiles) {
        if (key === cityKey) continue;
        const t = tiles[key];
        if (t.city) continue; // 💡 別の都市は、帰属先の記録が残っていても一緒には占領しない。
        if (t.ownerId === previousOwnerId && t.belongsToCityKey === cityKey) {
            t.ownerId = player.id;
            t.ownerName = player.name;
            // 💡 このマスに施設があれば、所有者情報もタイルと一緒に占領側へ引き継ぐ
            //    (施設そのものは破壊されず、新しいオーナーの資産として残る)
            if (t.facility) {
                t.facility.ownerId = player.id;
                t.facility.ownerName = player.name;
                capturedFacilityCount++;
            }
            // 💡 完成済みの区域も、施設と同様にそのまま占領側の資産として引き継ぐ。
            //    (建設中の区域は turns.js の tickDistrictConstruction が、次ターンの
            //     処理時に所有者の一致を見て自動的に継続/中止を判定する)
            if (t.district) {
                t.district.ownerId = player.id;
                t.district.ownerName = player.name;
                capturedDistrictCount++;
            }
            capturedTileCount++;
            capturedTileKeys.push(key);
        }
    }

    setTiles(tiles);

    // 💡 占領した都市・帰属マスの旗(banner)を、占領した自分の色に塗り替える。
    //    placePlayerBannerAtCenter は新規領有(cmdClaim/cmdSettle)時にしか呼ばれないため、
    //    占領時にここで呼び直さないと旧オーナーの色のまま残ってしまう。
    //    都市タイルの isCapital には、既に false へ書き換えた後の値(capturedCapital取得前)
    //    ではなく capturedCapital(占領前の実際の首都フラグ)を渡す。物理的な旗の高さは
    //    設置時に置いたレッドストーン/鉄ブロックの位置に合わせる必要があり、占領しても
    //    そのブロック自体は動かない(「占領した都市は首都にならない」というゲーム上の
    //    ルールとは別に、ワールド上の見た目の整合性のための調整)。
    const dimension = player.dimension;
    placePlayerBannerAtCenter(dimension, tx, tz, config, player.id, capturedCapital);
    for (const key of capturedTileKeys) {
        const [ctx, ctz] = key.split(",").map(Number);
        placePlayerBannerAtCenter(dimension, ctx, ctz, config, player.id);
    }

    const captureDetails = [];
    if (capturedFacilityCount > 0) captureDetails.push(tr(`施設${capturedFacilityCount}個`, `${capturedFacilityCount} facilities`));
    if (capturedDistrictCount > 0) captureDetails.push(tr(`区域${capturedDistrictCount}個`, `${capturedDistrictCount} districts`));
    if (lostAirUnitCount > 0) captureDetails.push(tr(`§c配置中の航空ユニット${lostAirUnitCount}機は地上で撃墜§7`, `§c${lostAirUnitCount} stationed air units shot down on the ground§7`));
    const extraText = capturedTileCount > 0
        ? tr(` (帰属していた領有マス${capturedTileCount}マスも同時に占領${captureDetails.length > 0 ? `、うち${captureDetails.join("・")}を接収` : ""})`, ` (Also captured its ${capturedTileCount} territory tiles${captureDetails.length > 0 ? `, seizing ${captureDetails.join(", ")}` : ""})`)
        : "";
    const capitalText = capturedCapital ? tr(" §c(相手の首都を陥落させました！)", " §c(Their capital has fallen!)") : "";
    broadcast(tr(`§6[Capture] ${player.name} が ${previousOwnerName} の【${cityName}】を占領しました！${extraText}${capitalText}`, `§6[Capture] ${player.name} captured ${previousOwnerName}'s [${cityName}]!${extraText}${capitalText}`));
    checkAndAnnounceVictory(tiles);
    return { ok: true };
}

/**
 * 防壁(city.wall)を持つ都市が、範囲CITY_RANGED_ATTACK_RANGE内の敵ユニットへ遠距離攻撃する。
 * 戦闘力は自国最強の遠距離系ユニットの遠距離戦闘力(getBestRangedCombatStrength)と等しい。
 * 反撃は発生しない(都市は動けないため、防御側の攻撃範囲を問わず一方的に成立する)。
 * 1都市につき1ターン1回まで(city.rangedAttackUsedThisTurn。processPlayerTurnStartでリセット)。
 */
export function cmdCityRangedAttack(player, cityTx, cityTz, targetTx, targetTz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const allTiles = getTiles();
    const cityTile = allTiles[`${cityTx},${cityTz}`];
    if (!cityTile?.city || cityTile.ownerId !== player.id) { reply(player, tr("§cそのマスにあなたの都市がありません。", "§cYou have no city on that tile.")); return { ok: false }; }
    if (!cityTile.city.wall) { reply(player, tr("§cこの都市には防壁が無いため、遠距離攻撃できません。", "§cThis city has no walls, so it cannot make ranged attacks.")); return { ok: false }; }
    if (cityTile.city.rangedAttackUsedThisTurn) { reply(player, tr("§cこの都市は今ターン既に遠距離攻撃を行いました。(1ターン1回まで)", "§cThis city has already made a ranged attack this turn. (Once per turn)")); return { ok: false }; }

    const distance = tileDistance(cityTx, cityTz, targetTx, targetTz);
    if (distance < 1 || distance > CITY_RANGED_ATTACK_RANGE) { reply(player, tr("§cそのマスは都市の遠距離攻撃範囲外です。", "§cThat tile is outside the city's ranged attack range.")); return { ok: false }; }

    const targetTile = allTiles[`${targetTx},${targetTz}`];
    const defender = targetTile?.combatUnit;
    if (!defender) { reply(player, tr("§c攻撃先に戦闘ユニットが存在しません。", "§cThere is no combat unit at the target.")); return { ok: false }; }
    if (defender.ownerId === player.id) { reply(player, tr("§c自分のユニットは攻撃できません。", "§cYou cannot attack your own units.")); return { ok: false }; }
    if (!isAtWar(player.id, defender.ownerId)) { reply(player, tr("§c宣戦布告していない相手のユニットは攻撃できません。外交メニューから宣戦布告してください。", "§cYou cannot attack units of civs you haven't declared war on. Declare war from the diplomacy menu.")); return { ok: false }; }

    const cityRangedStrength = getBestRangedCombatStrength(player.id, allTiles);
    const result = resolveCityRangedAttack(cityRangedStrength, defender);
    cityTile.city.rangedAttackUsedThisTurn = true;

    const defenderLabel = defender.label ?? tr("戦闘ユニット", "combat unit");
    let message = tr(`§c[Siege] ${player.name} の【${cityTile.city.name}】(遠距離戦闘力:${cityRangedStrength})が (${targetTx}, ${targetTz}) の${defenderLabel}に${result.damage}ダメージ！`, `§c[Siege] ${player.name}'s [${cityTile.city.name}] (Ranged strength: ${cityRangedStrength}) dealt ${result.damage} damage to ${defenderLabel} at (${targetTx}, ${targetTz})!`);

    if (result.defenderDestroyed) {
        message += tr(` §c撃破した！`, ` §cDefeated it!`);
        targetTile.combatUnit = null;
        refreshUnitLabelAt(targetTx, targetTz);
    } else {
        message += tr(` §7(残りHP: ${Math.max(0, Math.round(defender.hp))}/${defender.maxHp ?? 100})`, ` §7(HP left: ${Math.max(0, Math.round(defender.hp))}/${defender.maxHp ?? 100})`);
    }

    setTile(cityTx, cityTz, cityTile);
    setTile(targetTx, targetTz, targetTile);
    broadcast(message);
    return { ok: true };
}

/**
 * 防壁の耐久(city.wallHp)を修理する。都市が直近で攻撃を受けていない(city.attackedRecently が
 * false)場合のみ、帰属都市の労働者の行動回数を1消費して、シールドHPを満タンまで回復する。
 */
export function cmdRepairWall(player, tx, tz) {
    const config = getMapConfig();
    if (!config) { reply(player, tr("§cマップ未生成です。", "§cThe map has not been generated.")); return { ok: false }; }
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const tile = getTile(tx, tz);
    if (!tile?.city || tile.ownerId !== player.id) { reply(player, tr("§cそのマスにあなたの都市がありません。", "§cYou have no city on that tile.")); return { ok: false }; }
    if (!tile.city.wall) { reply(player, tr("§cこの都市には防壁がありません。", "§cThis city has no walls.")); return { ok: false }; }
    if ((tile.city.wallHp ?? WALL_MAX_HP) >= WALL_MAX_HP) { reply(player, tr("§c防壁は既に満タンです。", "§cThe walls are already at full strength.")); return { ok: false }; }
    if (tile.city.attackedRecently) { reply(player, tr("§c直近のターンで攻撃を受けた都市の防壁は修理できません。", "§cWalls of a city attacked in recent turns cannot be repaired.")); return { ok: false }; }
    if (!hasAvailableWorkerAction(tile.city)) { reply(player, tr(`§c[Fail] 労働者が足りません！この作業には帰属都市【${tile.city.name}】の労働者が必要です。`, `§c[Fail] Not enough workers! This job needs a worker from the owning city [${tile.city.name}].`)); return { ok: false }; }

    consumeWorkerAction(tile.city);
    tile.city.wallHp = WALL_MAX_HP;
    setTile(tx, tz, tile);

    broadcast(tr(`§e[Repair] ${player.name} が【${tile.city.name}】の防壁を修理しました！ (シールドHP: ${WALL_MAX_HP}/${WALL_MAX_HP})`, `§e[Repair] ${player.name} repaired the walls of [${tile.city.name}]! (Shield HP: ${WALL_MAX_HP}/${WALL_MAX_HP})`));
    return { ok: true };
}

/**
 * 戦闘ユニットを、ゴールドを払って新しいユニットに変える(§23)。自分の領土にいて、今ターンまだ
 * 行動していないユニットだけが対象。HPは引き継ぎ、移動力は0になる。
 */
export function cmdUpgradeCombatUnit(player, tx, tz) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const tile = getTile(tx, tz);
    const unit = tile?.combatUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこのマスに更新できるあなたの戦闘ユニットはいません。", "§cYou have no combat unit to upgrade on this tile.")); return { ok: false }; }
    if (tile.ownerId !== player.id) { reply(player, tr("§cユニットを更新できるのは、自分の領土の中だけです。", "§cUnits can only be upgraded inside your own territory.")); return { ok: false }; }

    const maxMovement = unit.movement ?? 0;
    if ((unit.movementRemaining ?? maxMovement) < maxMovement) { reply(player, tr("§c今ターン既に行動したユニットは更新できません。", "§cUnits that have already acted this turn cannot be upgraded.")); return { ok: false }; }

    const upgrade = getUnitUpgrade(player, unit.id);
    if (!upgrade) { reply(player, tr("§cこのユニットを今更新できる、新しいユニットはありません。(技術・社会制度・資源が必要です)", "§cThere is no newer unit available for this unit right now. (Requires technology, civics and resources)")); return { ok: false }; }

    const { def, goldCost } = upgrade;
    const gold = player.getDynamicProperty("strategic_gold") ?? 0;
    if (gold < goldCost) { reply(player, tr(`§cゴールドが足りません。(必要: ${goldCost}、保有: ${gold})`, `§cNot enough gold. (Needed: ${goldCost}, have: ${gold})`)); return { ok: false }; }

    player.setDynamicProperty("strategic_gold", gold - goldCost);
    if (def.consumesResource) player.setDynamicProperty(def.consumesResource, player.getDynamicProperty(def.consumesResource) - 1);
    const upgraded = def.createUnit(unit.ownerId, unit.ownerName);
    upgraded.hp = Math.min(upgraded.maxHp, unit.hp ?? upgraded.maxHp);
    upgraded.movementRemaining = 0;
    tile.combatUnit = upgraded;
    setTile(tx, tz, tile);
    refreshUnitLabelAt(tx, tz);

    broadcast(tr(`§6[Upgrade] ${player.name} の${unit.label ?? "戦闘ユニット"} (${tx}, ${tz}) が${upgraded.label}に更新されました！ (ゴールド-${goldCost}、残高: ${gold - goldCost})`, `§6[Upgrade] ${player.name}'s ${unit.label ?? "combat unit"} (${tx}, ${tz}) was upgraded to ${upgraded.label}! (Gold -${goldCost}, balance: ${gold - goldCost})`));
    return { ok: true };
}

// 💡 行動力を消費して回復する際、最大HPに対して回復する割合。
const HEAL_ACTION_HP_RATIO = 0.3;

/**
 * 戦闘ユニットが今ターンの行動力を全て消費して、その場で休息しHPを回復する。
 * 今ターンまだ一度も行動していない(移動力が最大値のまま)ユニットにしか使えない
 * (cmdCaptureCityの「占領には移動力が最大値である必要がある」制約と同じ考え方)。
 */
export function cmdHealCombatUnit(player, tx, tz) {
    if (!isPlayersTurn(player)) { reply(player, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return { ok: false }; }

    const tile = getTile(tx, tz);
    const unit = tile?.combatUnit;
    if (!unit || unit.ownerId !== player.id) { reply(player, tr("§cこのマスに回復可能なあなたの戦闘ユニットはいません。", "§cYou have no combat unit that can heal on this tile.")); return { ok: false }; }

    const maxMovement = unit.movement ?? 0;
    const remaining = unit.movementRemaining ?? maxMovement;
    if (remaining < maxMovement) { reply(player, tr("§c今ターン既に行動したユニットは回復できません。(移動力が最大値の時のみ回復できます)", "§cUnits that have already acted this turn cannot heal. (Healing is only possible with full movement)")); return { ok: false }; }

    const maxHp = unit.maxHp ?? 100;
    if ((unit.hp ?? maxHp) >= maxHp) { reply(player, tr("§cこのユニットのHPは既に満タンです。", "§cThis unit's HP is already full.")); return { ok: false }; }

    const healAmount = maxHp * HEAL_ACTION_HP_RATIO;
    unit.hp = Math.min(maxHp, (unit.hp ?? maxHp) + healAmount);
    unit.movementRemaining = 0;
    tile.combatUnit = unit;
    setTile(tx, tz, tile);

    broadcast(tr(`§a[Heal] ${player.name} の${unit.label ?? "戦闘ユニット"} (${tx}, ${tz}) が休息し、HPが${Math.round(healAmount)}回復しました。 (HP: ${Math.max(0, Math.round(unit.hp))}/${maxHp})`, `§a[Heal] ${player.name}'s ${unit.label ?? "combat unit"} (${tx}, ${tz}) rested and recovered ${Math.round(healAmount)} HP. (HP: ${Math.max(0, Math.round(unit.hp))}/${maxHp})`));
    return { ok: true };
}