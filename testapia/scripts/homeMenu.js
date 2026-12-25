// homeMenu.js
// スクロールしないメインメニューと、一覧から選ぶ画面、短い画面下の表示(§18「新しいメニュー」)。
//
// 💡 プレイヤーごとに、元のメニュー(普通のフォーム / チェストUI)と切り替えられる。何も選んでいなければ、こちらが出る。
//    ボタンの条件(いつ出るか)は ui.js の openMainMenu が決めたものをそのまま使い、ここでは並べ直すだけ。
// 💡 専用の画面(リソースパックの ui/home_server_form.json)を2つ使う。メインメニューが HomeFormData、
//    生産・部隊・設定・管理者のように一覧から選ぶ画面が PickFormData。
//    どちらも文字の入る幅が決まっているので、fit() で幅に収める。

import { ActionFormData, MessageFormData, getPlayerLang, localize, tr } from "./i18n.js";
import { GridFormData } from "./gridFormData.js";
import { getTile, getTiles } from "./state.js";
import { CITY_PROJECTS, canSeeCityDetails, canUseCityProject, getCityProject, getProjectAmount, getTurnState, getActiveTurnLimit, getCityCurrentYields, getGrowthForecast, getCivScores, isPlayersTurn, STRATEGIC_RESOURCES } from "./turns.js";
import { TERRAIN_TYPES, RESOURCE_TYPES } from "./mapGen.js";
import { PRODUCTION_DEFS, RUSH_BUY_GOLD_PER_PRODUCTION, canStartProduction } from "./production.js";
import { getDistrictConstructionDef } from "./districts.js";
import { getProgressState, getGreatPersonPoints, GREAT_PERSON_THRESHOLD, hasCompletedAll } from "./progression.js";
import { getRelation, getRelationTypeLabel, getRequestsFor } from "./diplomacy.js";
import { getEffectiveCombatStrength, getEffectiveRangedStrength, isRangedUnit, CITY_MAX_HP, WALL_MAX_HP } from "./combat.js";
import { getControllableCivs, getRealPlayer, resolveCivName } from "./civs.js";

// 💡 メニューの見た目は試合の設定ではなく、プレイヤー個人の表示上の好みなので、player自身の
//    Dynamic Propertyに保存する(試合をまたいでも保持される)。必ず実プレイヤー(getRealPlayer)に対して
//    読み書きすること。テスト国家/Botの擬似プレイヤーは実体が無い(Dynamic Propertyを持たない)ため。
const MENU_STYLE_KEY = "civ:menuStyle";
export const HOME_MENU_STYLE = "home";

/** メニューの見た目。"home"(新しいメニュー、既定) / "form"(普通のフォーム) / "chest"(チェストUI)。 */
export function getMenuStyle(realPlayer) {
    const style = realPlayer.getDynamicProperty(MENU_STYLE_KEY);
    return style === "form" || style === "chest" ? style : HOME_MENU_STYLE;
}

export function setMenuStyle(realPlayer, style) {
    realPlayer.setDynamicProperty(MENU_STYLE_KEY, style);
}

/** 離れた都市の生産メニューを開くactionの先頭。後ろに "x,z" が付く。 */
export const PRODUCE_AT_PREFIX = "produceat:";

/** 部隊一覧から、そのユニットの操作画面を開くactionの先頭。後ろに "x,z" が付く。 */
export const PICK_UNIT_PREFIX = "pickunit:";
/** 外交の画面で、国を選んだときと、届いた提案を選んだときのactionの先頭。後ろに国か提案のidが付く。 */
export const PICK_CIV_PREFIX = "pickciv:";
export const PICK_REQUEST_PREFIX = "pickrequest:";

const LABEL_WIDTH = 54; // ボタンの1行に入る幅(px)。日本語は9px、英数字は6pxとして数える
const PRIMARY_LABEL_WIDTH = 84; // 右下の大きいボタンの1行に入る幅

// 💡 ボタンの番号。リソースパックの ui/home_server_form.json にある番号と必ずそろえること。
const HOME_SLOTS = { primary: 0, secondary: 1, here: 2, nation: 14, sub: 21 };
const HOME_SLOT_COUNT = 25;
const HOME_HERE_MAX = 12;
const HOME_NATION_MAX = 7;
const HOME_INFO_LINES = 11;

// 一覧から選ぶ画面。ボタンの番号は、一覧(列の数×6行)が0から始まり、続く5個が下の列。これもリソースパック側とそろえること。
// WIDE は、国名のような長い名前のための、横幅の広い3列の画面。
const PICK_ROWS = 6;
const PICK_NORMAL = { marker: "§p§i§c§k§r", cols: 4, labelWidth: 63 };
const PICK_WIDE = { marker: "§w§i§d§e§r", cols: 3, labelWidth: 91 };
const PICK_BOTTOM = { extra: 0, prev: 2, next: 3, back: 4 }; // 下の列の中での順番
const PICK_BOTTOM_COUNT = 5;
// 説明の文章は一覧の下の空いた所に出す。入らない分は「説明を読む」で見せる。
const PICK_NOTE_LINES = 15; // 一覧が空のときに入る行数
const PICK_NOTE_LINES_PER_ROW = 2.5; // 一覧が1行増えるごとに減る行数
const PICK_TEXT_WIDTH = 300; // 折り返しのぶれを見込んで、実際の幅(334px)より少なく数える

/** メインメニュー専用の画面。タイトルの合言葉を server_form.json が見つけて差し替える。 */
class HomeFormData extends GridFormData {
    constructor() {
        super("§h§o§m§e§r", HOME_SLOT_COUNT);
    }
}

/** 一覧から選ぶ画面。 */
class PickFormData extends GridFormData {
    constructor(layout) {
        super(layout.marker, layout.cols * PICK_ROWS + PICK_BOTTOM_COUNT);
    }
}

// 💡 狭いので、元のメニューより短い名前を使う。並び順が、そのまま画面に出る順番になる。
const HERE_CELLS = {
    start: [tr("ゲーム開始", "Start"), "textures/items/villagebell"],
    join: [tr("参加する", "Join"), "textures/items/name_tag"],
    joinall: [tr("全員を参加", "Join all"), "textures/items/name_tag"],
    capturecity: [tr("占領", "Capture"), "textures/items/banner_pattern"],
    settle: [tr("都市建設", "Settle"), "textures/blocks/brick"],
    production: [tr("生産", "Produce"), "textures/blocks/furnace_front_off"],
    moveunit: [tr("移動", "Move"), "textures/items/iron_boots"],
    attackunit: [tr("攻撃", "Attack"), "textures/items/iron_sword"],
    healunit: [tr("休息", "Rest"), "textures/items/apple_golden"],
    upgradeunit: [tr("更新", "Upgrade"), "textures/items/iron_ingot"],
    purgeheretic: [tr("異教徒排除", "Purge"), "textures/blocks/barrier"],
    movereligious: [tr("宗教の移動", "Move Rel."), "textures/items/iron_boots"],
    proselytize: [tr("布教", "Preach"), "textures/items/nether_star"],
    attackreligious: [tr("宗教の攻撃", "Atk Rel."), "textures/items/iron_sword"],
    startinquisition: [tr("審問を開始", "Inquire"), "textures/items/book_enchanted"],
    inquisitorsuppress: [tr("弾圧", "Suppress"), "textures/items/book_enchanted"],
    installfacility: [tr("施設", "Facility"), "textures/blocks/crafting_table_front"],
    startdistrict: [tr("区域", "District"), "textures/blocks/stonebrick"],
    startdistrictbuilding: [tr("区域建造物", "Dist.Bldg"), "textures/blocks/stonebrick"],
    chop: [tr("伐採", "Chop"), "textures/items/iron_axe"],
    claim: [tr("領有", "Claim"), "textures/blocks/grass_side_carried"],
    citychargedattack: [tr("都市の攻撃", "City atk"), "textures/items/bow_standby"],
    launchmissile: [tr("ミサイル", "Missile"), "textures/blocks/tnt_side"],
    rushbuy: [tr("即時完成", "Buy now"), "textures/items/gold_ingot"],
    repairwall: [tr("防壁修理", "Repair"), "textures/blocks/stonebrick"],
    buyreligious: [tr("宗教の購入", "Buy Rel."), "textures/items/nether_star"],
    buyrights: [tr("開拓権", "Right"), "textures/items/emerald"],
    cityview: [tr("都市の地図", "City map"), "textures/items/map_filled"], // 場所に関係なく出るので、最後に置く
};
const NATION_CELLS = {
    technology: [tr("研究", "Tech"), "textures/blocks/enchanting_table_side"],
    civic: [tr("制度", "Civic"), "textures/items/book_writable"],
    diplomacy: [tr("外交", "Diplo"), "textures/ui/FriendsIcon"],
    myunits: [tr("部隊", "Units"), "textures/items/iron_sword"],
    airunits: [tr("航空", "Air"), "textures/items/feather"],
    religion: [tr("宗教", "Faith"), "textures/items/nether_star"],
    greatperson: [tr("偉人", "Great"), "textures/items/diamond"],
};
const SETTINGS_CELLS = {
    help: [tr("ルール", "Rules"), "textures/items/book_normal"],
    renamecity: [tr("都市名変更", "Rename"), "textures/items/name_tag"],
    styleform: [tr("元のメニュー", "Old menu"), "textures/items/compass_item", tr("§7に戻す", "§7Switch")],
    togglemenustyle: [tr("チェストUI", "Chest UI"), "textures/blocks/barrel_side", tr("§7に切り替える", "§7Switch")],
    toggleunitactionuistyle: [tr("ユニットの", "Unit"), "textures/items/arrow", tr("選び方切替", "picker")],
    togglelanguage: [tr("言語", "Language"), "textures/items/book_writable", "ja / en"],
};
const ADMIN_CELLS = {
    forceendturn: [tr("手番を飛ばす", "Skip turn"), "textures/items/clock_item"],
    matchsettings: [tr("試合の設定", "Match"), "textures/items/redstone_dust"],
    mapgensettings: [tr("マップ設定", "Map gen"), "textures/blocks/sapling_oak"],
    civmanage: [tr("国家管理", "Civs"), "textures/items/paper"],
    mapview: [tr("マップ", "Map"), "textures/items/map_filled"],
    mapmonitor: [tr("勢力図", "Monitor"), "textures/items/map_filled"],
    debugallcivs: [tr("全国の情報", "All civs"), "textures/items/spyglass"],
    debugtile: [tr("マス編集", "Edit tile"), "textures/blocks/command_block"],
    debugresources: [tr("資源編集", "Edit res."), "textures/items/gold_ingot"],
    debugvictory: [tr("即勝利", "Win now"), "textures/items/totem"],
    endgame: [tr("§cリセット", "§cReset"), "textures/blocks/barrier"],
};
// 施設・区域・建造物・宗教ユニットと、選んだ行動のアイコン。キーは、それぞれのidかactionの名前。
export const LIST_ICONS = {
    tradingPost: "textures/items/emerald", granary: "textures/items/wheat", aqueduct: "textures/items/bucket_water", sewer: "textures/items/cauldron",
    obelisk: "textures/blocks/quartz_block_side", antiAir: "textures/items/bow_standby", market: "textures/items/gold_ingot", pyramids: "textures/blocks/gold_block",
    greatLighthouse: "textures/blocks/redstone_lamp_on", trainingGround: "textures/items/iron_helmet", wall: "textures/blocks/stonebrick", capital: "textures/items/banner_pattern",
    reactorRestart: "textures/items/redstone_dust", satellite: "textures/items/ender_eye", moonLanding: "textures/items/snowball", marsShip: "textures/items/fireworks",
    worker: "textures/items/iron_pickaxe", missile: "textures/blocks/tnt_side",
    quarry: "textures/items/iron_pickaxe", blacksmith: "textures/blocks/smithing_table_front", meteorCraterMine: "textures/items/diamond_pickaxe", harbor: "textures/items/boat_oak",
    pasture: "textures/items/lead", camp: "textures/items/bow_standby", plantation: "textures/items/carrot", airstrip: "textures/items/feather",
    sacredSite: "textures/items/nether_star", industrialZone: "textures/blocks/blast_furnace_front_off", campus: "textures/items/book_normal",
    shrine: "textures/blocks/lectern_front", library: "textures/blocks/bookshelf", cathedral: "textures/items/book_enchanted", seminary: "textures/items/experience_bottle",
    pilgrimageRoad: "textures/items/leather", workshop: "textures/blocks/crafting_table_front", airport: "textures/items/feather", factory: "textures/blocks/piston_top_normal",
    coalPowerPlant: "textures/items/coal", oilPowerPlant: "textures/items/blaze_powder", nuclearPowerPlant: "textures/items/glowstone_dust",
    missionary: "textures/items/paper", apostle: "textures/items/book_enchanted", inquisitor: "textures/items/iron_sword",
    science: "textures/items/book_normal", civic: "textures/items/book_writable", faith: "textures/items/nether_star",
    move: "textures/items/iron_boots", attack: "textures/items/iron_sword", strike: "textures/items/iron_sword", pillage: "textures/items/blaze_powder",
    patrol: "textures/items/compass_item", rebase: "textures/items/feather", found: "textures/items/nether_star", rename: "textures/items/name_tag",
};
export const UNIT_CLASS_ICONS = {
    melee: "textures/items/iron_sword", ranged: "textures/items/bow_standby", cavalry: "textures/items/saddle", antiCavalry: "textures/items/trident",
    siege: "textures/blocks/tnt_side", naval: "textures/items/boat_oak", air: "textures/items/feather",
};

/** 「ウラン(238)」のような括弧書きを外す。 */
function withoutNote(text) {
    return String(text).replace(/\s*\([^)\u0001\u0002\u0003]*\)/g, "");
}

/** 1つの言語に直した文字列の幅(px)。 */
export function textWidth(text) {
    return [...text.replace(/§./g, "")].reduce((sum, ch) => sum + (ch.charCodeAt(0) < 0x100 ? 6 : 9), 0);
}

/** 空白で区切った語を、幅に収まる所まで並べる。数字が途中で切れて別の値に見えるのを防ぐ。 */
export function fitWords(text, maxWidth) {
    let out = "";
    for (const word of text.split(/\s+/).filter(Boolean)) {
        const next = out ? `${out} ${word}` : word;
        if (textWidth(next) > maxWidth) break;
        out = next;
    }
    return out;
}

/** 説明の文章を maxLines 行に収まる所で切る。入らなかった分があれば cut が true。 */
function fitNote(text, maxLines) {
    const shown = [];
    let used = 0;
    for (const line of text.split("\n")) {
        used += Math.max(1, Math.ceil(textWidth(line) / PICK_TEXT_WIDTH));
        if (used > maxLines) return { shown: shown.join("\n"), cut: true };
        shown.push(line);
    }
    return { shown: shown.join("\n"), cut: false };
}

/** 文字列を1行の幅に収まる所で切る。日本語と英語は別々に切る。色コードは幅に数えない。 */
export function fit(text, maxWidth = LABEL_WIDTH) {
    return String(text).replace(/[^\u0001\u0002\u0003]+/g, (part) => {
        let width = 0;
        let out = "";
        for (let i = 0; i < part.length; i++) {
            if (part[i] === "§") { out += part.slice(i, i + 2); i++; continue; }
            width += part.charCodeAt(i) < 0x100 ? 6 : 9;
            if (width > maxWidth) break;
            out += part[i];
        }
        return out;
    });
}

const cell = (name, sub, icon, action) => ({ name, sub, icon, action });

/** 元のメニューにあるボタンだけを、短い名前のマスにする。subs で補足の行を足せる。 */
function pickCells(table, available, subs = {}) {
    return Object.keys(table).filter((a) => available.has(a)).map((a) => cell(table[a][0], subs[a] ?? table[a][2] ?? "", table[a][1], a));
}

/**
 * 一覧から選ぶ画面を出し、選ばれたボタンのactionを返す。閉じたときは undefined。
 * sections はそれぞれ新しい行から始まる。1画面に入らない分は「次へ」で送る。
 * extra は、下の列の左に出す補助のボタン(2個まで)。右下はいつも「戻る」("homeback")。
 * note は、一覧の下に文字だけで出す説明。入りきらなければ「説明を読む」のボタンが付く(extra が2個のときは付かない)。
 */
async function showPicker(realPlayer, title, sections, { extra = [], note = "", layout = PICK_NORMAL } = {}) {
    const { cols, labelWidth } = layout;
    const bottom = cols * PICK_ROWS;
    const rows = [];
    for (const cells of sections) {
        for (let i = 0; i < cells.length; i += cols) rows.push(cells.slice(i, i + cols));
    }
    const pageCount = Math.max(1, Math.ceil(rows.length / PICK_ROWS));
    const fullNote = localize(note, getPlayerLang(realPlayer));
    let page = 0;
    while (true) {
        const pageRows = rows.slice(page * PICK_ROWS, (page + 1) * PICK_ROWS);
        const { shown, cut } = fitNote(fullNote, Math.floor(PICK_NOTE_LINES - pageRows.length * PICK_NOTE_LINES_PER_ROW));
        const form = new PickFormData(layout).title(title).body(shown);
        const actions = new Map();
        const put = (slot, c) => {
            form.setSlot(slot, fit(c.name, labelWidth), c.sub ? [fit(c.sub, labelWidth)] : null, c.icon);
            actions.set(slot, c.action);
        };
        pageRows.forEach((cells, r) => cells.forEach((c, i) => put(r * cols + i, c)));
        extra.slice(0, 2).forEach((c, i) => put(bottom + PICK_BOTTOM.extra + i, c));
        if (cut && extra.length < 2) put(bottom + PICK_BOTTOM.extra + extra.length, cell(tr("説明を読む", "Read more"), "", undefined, "note"));
        if (page > 0) put(bottom + PICK_BOTTOM.prev, cell(tr("前へ", "Prev"), "", undefined, "prev"));
        if (page < pageCount - 1) put(bottom + PICK_BOTTOM.next, cell(tr(`次へ ${page + 1}/${pageCount}`, `Next ${page + 1}/${pageCount}`), "", undefined, "next"));
        put(bottom + PICK_BOTTOM.back, cell(tr("戻る", "Back"), "", undefined, "homeback"));
        const res = await form.show(realPlayer);
        if (res.canceled || res.selection === undefined) return undefined;
        const action = actions.get(res.selection);
        if (action === "prev") page--;
        else if (action === "next") page++;
        else if (action === "note") {
            const read = await new ActionFormData().title(tr("説明", "Details")).body(fullNote).button(tr("戻る", "Back")).show(realPlayer);
            if (read.canceled) return undefined;
        }
        else return action ?? "homeback";
    }
}

/** やり残しを、先に片付けてほしい順に並べる。先頭が右下の大きいボタンになる。使い道(§8)を選んである都市は、空いていても促さない。 */
function collectTodos(player, hereKey) {
    const tiles = getTiles();
    const idle = [];
    let ready = 0;
    for (const key in tiles) {
        const tile = tiles[key];
        const unit = tile.combatUnit;
        if (unit?.ownerId === player.id && isUnmoved(unit)) ready++;
        if (tile.city && tile.ownerId === player.id && !tile.city.production && !tile.city.districtConstruction && getCityProject(key, tiles) === "gold") idle.push({ key, name: tile.city.name });
    }
    const todos = [];
    for (const [kind, name] of [["technology", tr("研究を選ぶ", "Choose tech")], ["civic", tr("制度を選ぶ", "Choose civic")]]) {
        if (!getProgressState(player, kind).activeId && !hasCompletedAll(player, kind)) todos.push(cell(name, "", NATION_CELLS[kind][1], kind));
    }
    // 💡 今いる都市を先に出す。
    idle.sort((a, b) => (b.key === hereKey) - (a.key === hereKey));
    for (const city of idle) todos.push(cell(city.name, tr("生産を選ぶ", "Production"), "textures/blocks/furnace_front_off", `${PRODUCE_AT_PREFIX}${city.key}`));
    if (Object.values(getGreatPersonPoints(player)).some((v) => v >= GREAT_PERSON_THRESHOLD)) todos.push(cell(tr("偉人を招く", "Great person"), "", NATION_CELLS.greatperson[1], "greatperson"));
    if (getRequestsFor(player).length > 0) todos.push(cell(tr("外交の提案", "Proposals"), "", NATION_CELLS.diplomacy[1], "diplomacy"));
    if (ready > 0) todos.push(cell(tr(`未行動の部隊${ready}`, `${ready} units ready`), "", NATION_CELLS.myunits[1], "myunits"));
    return todos;
}

function isUnmoved(unit) {
    return (unit.movement ?? 0) > 0 && (unit.movementRemaining ?? unit.movement) === unit.movement;
}

function strengthText(unit) {
    return isRangedUnit(unit) ? `${getEffectiveRangedStrength(unit)}/${getEffectiveCombatStrength(unit)}` : `${getEffectiveCombatStrength(unit)}`;
}

function cityHpText(city) {
    const hp = `HP ${Math.max(0, Math.round(city.hp ?? CITY_MAX_HP))}/${CITY_MAX_HP}`;
    if (!city.wall) return hp;
    const wall = `${Math.max(0, Math.round(city.wallHp ?? WALL_MAX_HP))}/${WALL_MAX_HP}`;
    return tr(`${hp}  防壁 ${wall}`, `${hp}  Wall ${wall}`);
}

/** 作っている物の短い説明。何も作っていなければ、そう書く。 */
function workText(city, project) {
    const parts = [];
    const def = city.production ? PRODUCTION_DEFS[city.production.id] : null;
    if (def) parts.push(`${def.label} ${Math.floor(city.production.progress)}/${city.production.cost}`);
    const construction = city.districtConstruction;
    if (construction) parts.push(`${getDistrictConstructionDef(construction)?.label ?? construction.id} ${Math.floor(construction.progress)}/${construction.cost}`);
    return parts.length > 0 ? tr(`生産中: ${parts.join("、")}`, `Producing: ${parts.join(", ")}`) : project !== "gold" ? tr(`空いているので「${CITY_PROJECTS[project].label}」中`, `Idle: ${CITY_PROJECTS[project].label}`) : tr("§e何も作っていない", "§eNothing in production");
}

function tileText(tile, tx, tz) {
    const terrain = TERRAIN_TYPES[tile.type]?.label ?? tile.type;
    const resource = tile.resource ? ` (${RESOURCE_TYPES[tile.resource]?.label ?? tile.resource})` : "";
    const owner = tile.ownerName ? tile.ownerName : tr("持ち主なし", "Unowned");
    return tr(
        `§b[${tx}, ${tz}] ${terrain}${resource} §7食料${tile.foodYield ?? 0} 生産力${tile.productionYield ?? 0} §f${owner}`,
        `§b[${tx}, ${tz}] ${terrain}${resource} §7Food ${tile.foodYield ?? 0}, Prod ${tile.productionYield ?? 0} §f${owner}`,
    );
}

function unitLine(unit, viewerId) {
    const owner = unit.ownerId === viewerId ? "§a" : "§c";
    const name = unit.ownerId === viewerId ? unit.label : `${unit.label} (${unit.ownerName ?? "?"})`;
    const move = `${unit.movementRemaining ?? unit.movement ?? 0}/${unit.movement ?? 0}`;
    const hp = `HP ${Math.max(0, Math.round(unit.hp ?? 0))}/${unit.maxHp ?? 100}`;
    // 💡 宗教ユニットは戦闘力を持たないので、代わりに布教力を出す。
    if (unit.evangelismPower !== undefined) return tr(`${owner}${name} §f${hp} 布教力${unit.evangelismPower} 移動${move}`, `${owner}${name} §f${hp} Spread ${unit.evangelismPower} Move ${move}`);
    return tr(`${owner}${name} §f${hp} 戦闘力${strengthText(unit)} 移動${move}`, `${owner}${name} §f${hp} Strength ${strengthText(unit)} Move ${move}`);
}

/** 産出の種類ごとの、色と短い名前。 */
export const YIELDS = {
    food: ["§a", tr("食料", "Food")], production: ["§6", tr("生産力", "Prod")], science: ["§b", tr("科学", "Science")],
    faith: ["§d", tr("信仰", "Faith")], gold: ["§e", tr("金", "Gold")], iron: ["§f", tr("鉄", "Iron")], coal: ["§f", tr("石炭", "Coal")],
    oil: ["§f", tr("石油", "Oil")], horse: ["§f", tr("馬", "Horses")], uranium: ["§f", tr("ウラン", "Uranium")],
};

export const formatNumber = (n) => `${Math.round(n * 10) / 10}`;
export const signed = (n) => `${n >= 0 ? "+" : ""}${formatNumber(n)}`;

/** 「食料+2 生産力+4」。無い種類は書かない。 */
export function yieldsText(yields, format = signed) {
    const parts = Object.keys(YIELDS).filter((key) => yields[key]).map((key) => [key, format(yields[key])]);
    return tr(
        parts.map(([key, n]) => `${YIELDS[key][0]}${YIELDS[key][1]}${n}`).join(" "),
        parts.map(([key, n]) => `${YIELDS[key][0]}${YIELDS[key][1]} ${n}`).join(" "),
    );
}

/** 人口の横に出す、成長の見込み(§18)。 */
function growthText(cityKey, tiles) {
    const { kind, turns } = getGrowthForecast(cityKey, tiles);
    if (kind === "shortage") return tr("§c食料不足", "§cFood shortage");
    if (kind === "housing") return tr("§e住宅が上限", "§eHousing full");
    if (kind === "stalled") return tr("§7成長なし", "§7No growth");
    return tr(`§7あと${turns}ターンで成長`, `§7Grows in ${turns}`);
}

function cityLines(cityKey, tiles, viewerId) {
    const { city, ownerId } = tiles[cityKey];
    if (!canSeeCityDetails(viewerId, ownerId)) return [`§6${city.name} §f${cityHpText(city)}`];
    const people = tr(`人口 ${city.population}/${city.housing}`, `Pop ${city.population}/${city.housing}`);
    return [
        `§6${city.name} §f${people} ${growthText(cityKey, tiles)}  §f${cityHpText(city)}`,
        yieldsText(getCityCurrentYields(cityKey, tiles)),
        `§f${workText(city, getCityProject(cityKey, tiles))}`,
    ];
}

/** 上の帯の2行目。持っていない資源は出さない。ゴールドは、0や赤字でも大事なので必ず先頭に出す。 */
function resourceText(player) {
    const parts = [];
    for (const r of STRATEGIC_RESOURCES) {
        const amount = player.getDynamicProperty(r.prop) ?? 0;
        if (r.key === "gold") parts.unshift(`${amount < 0 ? "§c" : "§e"}${r.label} ${amount}`);
        else if (amount !== 0) parts.push(`§7${r.label} §f${amount}`);
    }
    return parts.join("  ");
}

/** 左の説明欄。今いるマスと、そこにある都市・ユニットを短く書く。 */
function placeText(tile, tx, tz, player, showHint) {
    if (!tile) return tr("§7マップの外です", "§7Outside the map");
    const lines = [`§b${TERRAIN_TYPES[tile.type]?.label ?? tile.type}`];
    if (tile.resource) lines.push(`§e${withoutNote(RESOURCE_TYPES[tile.resource]?.label ?? tile.resource)}`);
    lines.push(`§7${tile.ownerName ?? tr("持ち主なし", "Unowned")}`);
    const city = tile.city;
    if (city) {
        const visible = canSeeCityDetails(player.id, tile.ownerId);
        const hp = Math.max(0, Math.round(city.hp ?? CITY_MAX_HP));
        const wall = Math.max(0, Math.round(city.wallHp ?? WALL_MAX_HP));
        lines.push(`§6${city.name}`);
        if (visible) lines.push(tr(`§f人口 ${city.population}/${city.housing}`, `§fPop ${city.population}/${city.housing}`));
        lines.push(city.wall ? tr(`§fHP${hp} 防壁${wall}`, `§fHP${hp} Wall${wall}`) : `§fHP ${hp}`);
        const work = visible ? currentWork(city) : null;
        if (work) lines.push(`§a${work.label}`, `§a ${work.progress}/${work.cost}`);
        else if (visible) {
            const project = getCityProject(`${tx},${tz}`, getTiles());
            lines.push(project === "gold" ? tr("§e生産していない", "§eIdle") : tr(`§a${CITY_PROJECTS[project].label}(空き)`, `§a${CITY_PROJECTS[project].label} (idle)`));
        }
    } else {
        lines.push(tr(`§f食料${tile.foodYield ?? 0} 生産力${tile.productionYield ?? 0}`, `§fFood ${tile.foodYield ?? 0} Prod ${tile.productionYield ?? 0}`));
    }
    const built = tile.facility ?? tile.district;
    if (built) lines.push(`§f${built.label ?? built.id}`);
    for (const unit of [tile.combatUnit, tile.religiousUnit]) {
        if (!unit) continue;
        const move = `${unit.movementRemaining ?? unit.movement ?? 0}/${unit.movement ?? 0}`;
        const hp = Math.max(0, Math.round(unit.hp ?? 0));
        lines.push(`${unit.ownerId === player.id ? "§a" : "§c"}${unit.label ?? unit.id}`, tr(`§fHP${hp} 移動${move}`, `§fHP${hp} Move${move}`));
    }
    if (showHint && lines.length <= HOME_INFO_LINES - 4) lines.push("", tr("§7歩いて別のマスへ行くと、できることが変わります", "§7Walk to another tile for other actions"));
    return lines.slice(0, HOME_INFO_LINES).join("\n");
}

/** 都市が作っている物(ユニット・建造物・区域のうち1つ)。無ければ null。 */
function currentWork(city) {
    const work = city.production ?? city.districtConstruction;
    if (!work) return null;
    const def = city.production ? PRODUCTION_DEFS[work.id] : getDistrictConstructionDef(work);
    return { label: def?.label ?? work.id, progress: Math.floor(work.progress), cost: work.cost };
}

/** 上の帯の1行目。 */
function turnText(player) {
    const turn = getTurnState();
    if (!turn.started) return tr("§fゲーム開始前", "§fBefore the game starts");
    const limit = getActiveTurnLimit();
    const count = limit ? `${turn.turnNumber}/${limit}` : `${turn.turnNumber}`;
    const parts = [tr(`§fターン ${count}`, `§fTurn ${count}`), currentTurnName(player)];
    const scores = limit > 0 ? getCivScores() : [];
    const mine = scores.find((s) => s.id === player.id);
    if (mine) parts.push(tr(`§6得点${mine.score} (${mine.rank}位/${scores.length}国)`, `§6Score ${mine.score} (#${mine.rank}/${scores.length})`));
    // 💡 テスト国家を操作できる人は、今どの国を動かしているかも出す。
    if (getControllableCivs(getRealPlayer(player)).length > 1) parts.push(tr(`§d操作中 ${player.name}`, `§dAs ${player.name}`));
    return parts.join("  ");
}

function currentTurnName(player) {
    const turn = getTurnState();
    const current = turn.playerOrder[turn.currentIndex];
    if (current === player.id) return tr("§aあなたの手番", "§aYour turn");
    const name = resolveCivName(current) ?? "?";
    return tr(`§f${name}の手番`, `§f${name}'s turn`);
}

/**
 * メインメニューを出し、選ばれたactionを返す(実行は ui.js の openMainMenu が行う)。
 * @param {any} player 操作中の国家
 * @param {{body: string[], buttons: {text: string, action: string, group?: string}[], tile: any, tx: number, tz: number}} context 元のメニューが組み立てた本文とボタン
 * submenu を渡すと、最初の画面の代わりに「設定」(homesettings)か「管理者」(homeadmin)の一覧を開く。
 * @returns {Promise<string|undefined>}
 */
export async function showHomeMenu(player, { body, buttons, tile, tx, tz, submenu }) {
    const realPlayer = getRealPlayer(player);
    const turn = getTurnState();
    const available = new Set(buttons.map((b) => b.action));
    const playing = turn.started && (turn.playerOrder ?? []).includes(player.id);
    const myTurn = isPlayersTurn(player);
    const todos = playing && myTurn ? collectTodos(player, `${tx},${tz}`) : [];

    const unit = tile?.combatUnit;
    const production = tile?.city?.production;
    const subs = {
        moveunit: unit ? tr(`§7残り${unit.movementRemaining ?? unit.movement ?? 0}/${unit.movement ?? 0}`, `§7${unit.movementRemaining ?? unit.movement ?? 0}/${unit.movement ?? 0} left`) : "",
        rushbuy: production ? tr(`§7金 ${rushBuyCost(production)}`, `§7${rushBuyCost(production)} gold`) : "",
        claim: tr("§7人口-1", "§7Pop -1"),
        buyrights: tr("§7首都人口-2", "§7Pop -2"),
        settle: tr("§7開拓権-1", "§7Right -1"),
        chop: tr("§7住宅+1", "§7Housing+1"),
        launchmissile: tile?.city?.missiles ? tr(`§7在庫${tile.city.missiles}`, `§7x${tile.city.missiles}`) : "",
    };
    // 💡 最初の都市は開拓権なしで建てられる。何より先にやることなので、大きいボタンにも出す。
    const hasCity = Object.values(getTiles()).some((t) => t.city && t.ownerId === player.id);
    if (!hasCity) subs.settle = tr("§7最初の都市", "§7First city");
    if (playing && myTurn && !hasCity && available.has("settle")) todos.unshift(cell(tr("首都を建てる", "Found capital"), "", HERE_CELLS.settle[1], "settle"));
    let here = pickCells(HERE_CELLS, available, subs);
    if (here.length > HOME_HERE_MAX) here = here.filter((c) => c.action !== "cityview"); // ほかのボタンを押し出さない

    // 右下の大きいボタン: やり残しがあればそれ、無ければターン終了。
    let primary;
    let secondary = null;
    if (todos.length > 0) {
        const [next] = todos;
        const left = tr(`残り${todos.length}`, `${todos.length} left`);
        primary = { ...next, sub: next.sub ? `${next.sub} ${left}` : left };
        secondary = cell(tr("§7このままターン終了", "§7End turn anyway"), "", undefined, "endturn");
    } else if (myTurn) {
        primary = cell(tr("ターン終了", "End turn"), "", "textures/items/clock_item", "endturn");
    } else if (turn.started) {
        primary = cell(currentTurnName(player), tr("押すと更新", "Tap to refresh"), "textures/items/clock_item", "homeback");
    } else {
        // 開始前は、開始か参加の、今できるほうを出す。
        primary = here.find((c) => c.action === (turn.playerOrder?.length > 0 && available.has("start") ? "start" : "join"));
    }

    const form = new HomeFormData().title(`${turnText(player)}${playing ? `\n${resourceText(player)}` : ""}`).body(placeText(tile, tx, tz, player, turn.started && here.every((c) => c.action === "cityview")));
    const actions = new Map();
    const put = (slot, c, width) => {
        form.setSlot(slot, fit(c.name, width), c.sub ? [fit(c.sub, width)] : null, c.icon);
        actions.set(slot, c.action);
    };
    if (primary) put(HOME_SLOTS.primary, primary, PRIMARY_LABEL_WIDTH);
    if (secondary) put(HOME_SLOTS.secondary, secondary, 2 * LABEL_WIDTH);
    here.slice(0, HOME_HERE_MAX).forEach((c, i) => put(HOME_SLOTS.here + i, c));
    pickCells(NATION_CELLS, available).slice(0, HOME_NATION_MAX).forEach((c, i) => put(HOME_SLOTS.nation + i, c));
    const sub = [cell(tr("詳しい情報", "Details"), "", undefined, "homedetail")];
    if (available.has("victoryrace")) sub.push(cell(tr("勝利レース", "Race"), "", undefined, "victoryrace"));
    sub.push(cell(tr("設定", "Settings"), "", undefined, "homesettings"));
    if (buttons.some((b) => b.group === "op")) sub.push(cell(tr("管理者", "Admin"), "", undefined, "homeadmin"));
    sub.forEach((c, i) => put(HOME_SLOTS.sub + i, c));

    // 💡 「設定」「管理者」から開いた画面の戻り先のときは、最初の画面を出さずにその一覧を開く。
    let action = submenu;
    if (!action) {
        const res = await form.show(realPlayer);
        if (res.canceled || res.selection === undefined) return undefined;
        action = actions.get(res.selection) ?? null;
    }
    if (action === null) return "homeback";
    if (action === "homedetail") {
        // 💡 文字を読むだけの画面なので、ここは普通のフォームのまま。
        const res = await new ActionFormData().title(tr("詳しい情報", "Details")).body(body.join("\n")).button(tr("戻る", "Back")).show(realPlayer);
        return res.canceled ? undefined : "homeback";
    }
    if (action === "homesettings") {
        return showPicker(realPlayer, tr("§f設定", "§fSettings"), [pickCells(SETTINGS_CELLS, available)]);
    }
    if (action === "homeadmin") {
        const picked = await showPicker(realPlayer, tr("§f管理者 (OPだけに出る)", "§fAdmin (OP only)"), [pickCells(ADMIN_CELLS, available)]);
        if (picked !== "endgame") return picked;
        // 💡 取り消せないので、押し間違えても消えないように一度確かめる。
        const res = await new MessageFormData()
            .title(tr("ゲームをリセット", "Reset the game"))
            .body(tr("マップと試合の状態がすべて消えます。リセットしますか?", "The map and the whole match will be erased. Reset?"))
            .button1(tr("やめる", "Cancel"))
            .button2(tr("§cリセットする", "§cReset"))
            .show(realPlayer);
        return !res.canceled && res.selection === 1 ? "endgame" : "homeback";
    }
    return action;
}

const PROJECT_ICONS = { gold: "textures/items/gold_ingot", research: NATION_CELLS.technology[1], prayer: NATION_CELLS.religion[1] };

function rushBuyCost(production) {
    return Math.ceil(Math.max(0, production.cost - production.progress) * RUSH_BUY_GOLD_PER_PRODUCTION);
}

/**
 * 生産メニュー。今作れる物だけを、ユニットと建造物をまとめて1画面に並べる。
 * @returns {Promise<"done"|"back"|"list"|undefined>} done=選んだ、back=戻る、list=作れない物も出る元の画面を開く
 */
export async function showProductionPicker(player, tx, tz) {
    const tile = getTile(tx, tz);
    const city = tile?.city;
    if (!city) return undefined;
    const tiles = getTiles();
    const key = `${tx},${tz}`;
    const { production } = getCityCurrentYields(key, tiles);
    const units = [];
    const buildings = [];
    const projects = [];
    const current = [];
    const def = city.production ? PRODUCTION_DEFS[city.production.id] : null;
    if (def) {
        current.push(
            cell(tr("即時完成", "Buy now"), tr(`§7${rushBuyCost(city.production)}ゴールド`, `§7${rushBuyCost(city.production)} gold`), "textures/items/gold_ingot", "rushbuy"),
            cell(tr("§c中止", "§cCancel"), "", "textures/blocks/barrier", "cancel"),
        );
    } else {
        for (const [id, d] of Object.entries(PRODUCTION_DEFS)) {
            if (!canStartProduction(city, id, tile, player, key, tiles).ok) continue;
            const turns = production > 0 ? Math.max(1, Math.ceil((d.cost - (city.productionCarry ?? 0)) / production)) : "--";
            const isUnit = d.category === "unit";
            const icon = LIST_ICONS[id] ?? (isUnit ? UNIT_CLASS_ICONS[d.unitClass] ?? "textures/items/iron_sword" : "textures/blocks/brick");
            (isUnit ? units : buildings).push(cell(d.label, tr(`§7約${turns}ターン`, `§7${turns} turns`), icon, `start:${id}`));
        }
    }
    // 💡 空いたときの使い道(§8)。ゴールドしか選べない都市では出さない。
    const projectIds = Object.keys(CITY_PROJECTS).filter((id) => canUseCityProject(id, key, tiles));
    if (projectIds.length > 1) {
        const active = getCityProject(key, tiles);
        for (const id of projectIds) {
            const { label, output } = CITY_PROJECTS[id];
            projects.push(cell(`${id === active ? "§a" : ""}${label}`, tr(`§7+${getProjectAmount(id, production)} ${output}`, `§7+${getProjectAmount(id, production)} ${output}`), PROJECT_ICONS[id], `project:${id}`));
        }
    }
    const note = projects.length > 0 ? tr("§7最後の行は、何も作っていない間の生産力の使い道です。§a緑§7が今の設定で、変えるまで続きます。", "§7The last row is what production turns into while idle. §aGreen§7 is the current choice; it stays until you change it.") : "";
    // 💡 押せない物を箱の形で出さないため、作っている途中の物は上の帯に文字で書く。
    const status = def
        ? tr(`§a${def.label} を生産中  ${Math.floor(city.production.progress)}/${city.production.cost}`, `§aProducing ${def.label}  ${Math.floor(city.production.progress)}/${city.production.cost}`)
        : tr("§e何を作るか選んでください", "§eChoose what to produce");
    const title = tr(`§f生産: §6${city.name}  §f生産力 ${production}`, `§fProduce: §6${city.name}  §fProduction ${production}`);
    const action = await showPicker(getRealPlayer(player), `${title}\n${status}`, [current, units, buildings, projects], { extra: [cell(tr("作れない物", "Locked"), "", undefined, "list")], note });
    if (action === undefined || action === "list") return action;
    if (action === "homeback") return "back";
    const commands = await import("./commands.js");
    if (action === "cancel") commands.cmdCancelProduction(player);
    else if (action === "rushbuy") commands.cmdRushBuyProduction(player);
    else if (action.startsWith("project:")) commands.cmdSetCityProject(player, action.slice("project:".length));
    else commands.cmdStartProduction(player, action.slice("start:".length));
    return "done";
}

/** 部隊一覧。まだ動いていないユニットを先に、黄色で出す。選ばれたユニットのactionか "homeback" を返す。 */
export async function showUnitsPicker(player) {
    const tiles = getTiles();
    const units = [];
    for (const key in tiles) {
        const unit = tiles[key].combatUnit;
        if (unit?.ownerId === player.id) units.push({ key, unit, ready: isUnmoved(unit) });
    }
    units.sort((a, b) => b.ready - a.ready);
    const toCell = ({ key, unit, ready }) => cell(`${ready ? "§e" : "§7"}${unit.label ?? unit.id}`, `§7${key} ${Math.max(0, Math.round(unit.hp ?? 0))}`, UNIT_CLASS_ICONS[unit.unitClass] ?? "textures/items/iron_sword", `${PICK_UNIT_PREFIX}${key}`);
    const title = tr(`§f部隊 ${units.length}\n§e黄色§7 = まだ動いていない  下の数字 = 位置とHP`, `§fUnits ${units.length}\n§eYellow§7 = not moved  Below = tile and HP`);
    return showPicker(getRealPlayer(player), title, [units.filter((u) => u.ready).map(toCell), units.filter((u) => !u.ready).map(toCell)]);
}

const RELATION_CELLS = {
    none: [tr("§7関係なし", "§7No relations"), "textures/items/paper"],
    pact: [tr("§b不可侵条約", "§bNon-aggr. pact"), "textures/items/book_writable"],
    alliance: [tr("§a同盟", "§aAlliance"), "textures/ui/FriendsIcon"],
    war: [tr("§c戦争中", "§cAt war"), "textures/items/iron_sword"],
};
const CIV_ACTION_CELLS = {
    proposePact: [tr("不可侵条約を提案", "Propose pact"), "textures/items/book_writable", tr("§7相手の承認が必要", "§7Needs consent")],
    proposeAlliance: [tr("同盟を提案", "Offer alliance"), "textures/ui/FriendsIcon", tr("§7相手の承認が必要", "§7Needs consent")],
    proposePeace: [tr("講和を提案", "Propose peace"), "textures/items/banner_pattern", tr("§7相手の承認が必要", "§7Needs consent")],
    break: [tr("条約をやめる", "End agreement"), "textures/blocks/barrier", tr("§7承認はいらない", "§7No consent")],
    giftgold: [tr("ゴールドを贈る", "Send gold"), "textures/items/gold_ingot"],
    declareWar: [tr("§c宣戦布告", "§cDeclare war"), "textures/items/iron_sword", tr("§7承認はいらない", "§7No consent")],
};

/** 外交。届いた提案を先に、続けて他の国を並べる。選ばれた物のactionを返す。 */
export async function showDiplomacyPicker(player, civs, note) {
    const requests = getRequestsFor(player).map((r) => cell(`§e${r.fromName}`, tr(`§e${getRelationTypeLabel(r.type)}の提案`, `§e${getRelationTypeLabel(r.type)}`), "textures/items/name_tag", `${PICK_REQUEST_PREFIX}${r.id}`));
    const others = civs.map((civ) => {
        const [label, icon] = RELATION_CELLS[getRelation(player, civ.id)] ?? RELATION_CELLS.none;
        return cell(civ.name, label, icon, `${PICK_CIV_PREFIX}${civ.id}`);
    });
    const status = requests.length > 0
        ? tr(`§e届いた提案が${requests.length}件あります(黄色)`, `§e${requests.length} incoming proposal(s), in yellow`)
        : tr("§7相手の国を選んでください", "§7Choose a civ");
    return showPicker(getRealPlayer(player), `${tr("§f外交", "§fDiplomacy")}\n${status}`, [requests, others], { note, layout: PICK_WIDE });
}

/** 相手国の画面。できることと説明は、元の画面と同じ物(ui.js の describeCivDiplomacy)を受け取る。 */
export async function showCivPicker(player, civ, { notes, buttons }) {
    const [relation] = RELATION_CELLS[getRelation(player, civ.id)] ?? RELATION_CELLS.none;
    const gold = player.getDynamicProperty("strategic_gold") ?? 0;
    const cells = pickCells(CIV_ACTION_CELLS, new Set(buttons.map((b) => b.action)), { giftgold: tr(`§7所持 ${gold}`, `§7You have ${gold}`) });
    const title = tr(`§f外交: §6${civ.name}\n§f今の関係: ${relation}`, `§fDiplomacy: §6${civ.name}\n§fRelationship: ${relation}`);
    return showPicker(getRealPlayer(player), title, [cells], { note: notes.join("\n"), layout: PICK_WIDE });
}

/** 先頭の [Facility] のような印を外す。色コードは残す。 */
function withoutTag(text) {
    return text.replace(/^((?:§.)*)\s*(?:\[[A-Za-z. ]+\]\s*)?/, "$1");
}

/** 元の一覧の1行(「[印] (x, z) | 名前 HP:65/100」など)を、名前と補足の2行に分ける。textは1つの言語に直した文字列。 */
function splitListText(text) {
    let name = withoutTag(text);
    let sub = "";
    const place = name.match(/^\((\d+), (\d+)\)\s*(?:\|\s*)?(.+)$/);
    if (place) {
        // 💡 座標より、そこに何があるかのほうが選ぶ手がかりになるので、名前を上にする。
        name = place[3];
        sub = `${place[1]},${place[2]} `;
    }
    const cut = name.slice(1).search(/ \(| HP:|(?<=[】\]]) /);
    if (cut >= 0) {
        sub += name.slice(cut + 1).replace(/[()]/g, " ").replace(/: /g, ":").replace(/HP:(\d+)\/\d+/, "HP$1")
            .replace(/\[Wall\](\d+)\/\d+/, "W$1").replace("戦闘力:", "力").replace("Strength:", "Str");
        name = name.slice(0, cut + 1);
    }
    return { name: name.replace(/^((?:§.)*)[【\[]([^【】\[\]]+)[】\]]$/, "$1$2"), sub };
}

function toListCell(item, lang, action) {
    const { name, sub } = item.cell ?? splitListText(localize(item.text, lang));
    const target = item.action;
    const icon = item.icon ?? LIST_ICONS[target] ?? (target?.tx === undefined ? "textures/items/paper" : /HP/.test(sub ?? "") ? "textures/items/iron_sword" : "textures/items/map_filled");
    return cell(name, sub ? `§7${fitWords(localize(sub, lang), PICK_WIDE.labelWidth)}` : "", icon, action);
}

/** 本文の1行目が短ければ上の帯に、残りは一覧の下に出す。 */
function splitBody(title, body, lang) {
    const heading = withoutTag(localize(title, lang));
    // 💡 「[Locked] [Harbor] 港: …」の印を外す。灰色の補足の中の赤字は、選べる物より目立つので灰色にそろえる。
    const lines = localize(body, lang).replace(/\[Faith\] /g, "").split("\n").map((line) => {
        const plain = withoutTag(withoutTag(line));
        return plain.startsWith("§7") ? plain.replace(/§c/g, "§7") : plain;
    });
    if (lines[0].startsWith(`${heading} `)) lines[0] = lines[0].slice(heading.length).trim(); // 見出しと同じ名前を繰り返さない
    const first = textWidth(lines[0]) <= PICK_TEXT_WIDTH ? `§f${lines.shift()}` : "";
    return { title: `§f${heading}\n${first}`, note: lines.join("\n").trim() };
}

/**
 * 一覧。ui.js の showPaginatedMenu(施設・区域・航空・宗教ユニットなど)と同じ物を受け取って、専用の画面で出す。
 * @returns {Promise<{item: any}|"homeback"|undefined>}
 */
export async function showListPicker(realPlayer, title, body, items) {
    const lang = getPlayerLang(realPlayer);
    const { title: heading, note } = splitBody(title, body, lang);
    const picked = await showPicker(realPlayer, heading, [items.map((item, i) => toListCell(item, lang, `item:${i}`))], { note, layout: PICK_WIDE });
    return picked?.startsWith("item:") ? { item: items[Number(picked.slice("item:".length))] } : picked;
}

/** 位置だけを別のマスに差し替えたプレイヤー。離れた都市の生産を、その都市に立っているのと同じ処理で選ぶために使う。 */
export function standInAt(player, config, tx, tz) {
    const location = {
        x: config.originX + tx * config.tileSize + Math.floor(config.tileSize / 2),
        y: player.location.y,
        z: config.originZ + tz * config.tileSize + Math.floor(config.tileSize / 2),
    };
    const realPlayer = getRealPlayer(player);
    return new Proxy(player, {
        get(target, prop) {
            if (prop === "location") return location;
            if (prop === "__realPlayer") return realPlayer;
            const value = target[prop];
            return typeof value === "function" ? value.bind(target) : value;
        },
    });
}

/** 新しいメニューを使っている人の、画面下の表示(2〜5行)。細かい数字は、メニューの「くわしい情報」で見る。 */
export function buildShortHud({ viewerId, handle, tile, tx, tz, tiles, turn }) {
    const lines = [tileText(tile, tx, tz)];
    const cityTile = tile.city ? tile : tiles[tile.belongsToCityKey];
    if (cityTile?.city) {
        // 💡 都市の外のマスでは、どの都市の土地かが分かれば足りるので1行にする。
        if (tile.city) lines.push(...cityLines(`${tx},${tz}`, tiles, viewerId));
        else {
            const visible = canSeeCityDetails(viewerId, cityTile.ownerId, turn);
            lines.push(`§6${cityTile.city.name}${visible ? ` ${yieldsText(getCityCurrentYields(tile.belongsToCityKey, tiles))}` : ""}`);
        }
    }
    if (tile.combatUnit) lines.push(unitLine(tile.combatUnit, viewerId));
    if (tile.religiousUnit) lines.push(unitLine(tile.religiousUnit, viewerId));
    const built = tile.facility ?? tile.district;
    if (built) lines[0] += ` §7${built.label ?? built.id}`;
    const limit = getActiveTurnLimit();
    const count = limit ? `${turn.turnNumber}/${limit}` : `${turn.turnNumber}`;
    const current = turn.playerOrder[turn.currentIndex];
    const whose = current === viewerId ? tr("§aあなたの手番", "§aYour turn") : tr(`§7${resolveCivName(current) ?? "?"}の手番`, `§7${resolveCivName(current) ?? "?"}'s turn`);
    const gold = handle?.getDynamicProperty("strategic_gold") ?? 0;
    lines.push(tr(`§eターン ${count} ${whose} ${gold < 0 ? "§c" : "§6"}ゴールド ${gold}`, `§eTurn ${count} ${whose} ${gold < 0 ? "§c" : "§6"}Gold ${gold}`));
    return lines.join("\n");
}
