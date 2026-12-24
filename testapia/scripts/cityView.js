// cityView.js
// 都市の地図(§18)。都市のまわりのマスを地図で見せ、施設・区域を選ぶと、置けるマスだけを光らせて
// 「置いたらいくら増えるか」を数字で出す。光ったマスを選んで、歩いて行かずにそのまま置ける。隣の空いたマスの領有もできる。
//
// 💡 置けるかどうかの決まりと、置く処理は、足元のマスに置くときと同じ物(canInstallFacility / cmdInstallFacility など)を使う。
//    増える量は、本物の産出の計算を置く前後で比べた差(turns.js の previewYieldGains)。ここに数式を書かないこと。
// 💡 専用の画面(リソースパックの ui/city_server_form.json)を使う。マスの絵は textures/ui/city/。

import { getPlayerLang, localize, tr } from "./i18n.js";
import { GridFormData } from "./gridFormData.js";
import { getMatchSettings, getTiles } from "./state.js";
import { getAdjacencyBonusDetailed, getAdjacentTileEntries, resolveOwningCityKey } from "./adjacency.js";
import { canInstallFacility, getFacilityAdjacencyYields, getFacilityDef, getFacilityFlatYields, getFacilityIds, getFacilityResourceYields } from "./facilities.js";
import { canStartDistrict, getDistrictAdjacencyYields, getDistrictDef, getDistrictFlatYields, getDistrictIds, getDistrictPopulationYields, hasCityDistrict } from "./districts.js";
import { getCityCurrentYields, getDistrictGoldUpkeep, getWorkedTileKeys, isPlayersTurn, previewYieldGains } from "./turns.js";
import { getTotalWorkerActionsRemaining, hasAvailableWorkerAction } from "./production.js";
import { getDefinition, hasCompletedProgress } from "./progression.js";
import { AIRBASE_SLOTS_AIRSTRIP } from "./airbase.js";
import { RESOURCE_TYPES, TERRAIN_TYPES } from "./mapGen.js";
import { getRealPlayer } from "./civs.js";
import { fit, fitWords, LIST_ICONS, standInAt, textWidth } from "./homeMenu.js";

const MAP_SIZE = 7; // 縦横のマス数
const TOOL_COLS = 4;
const TOOL_MAX = 12;
// ボタンの番号。リソースパック側(testapia_ui/tools/gen_city_ui.mjs)と必ずそろえること。
const SLOTS = { base: 0, content: 49, frame: 98, tool: 147, toolFrame: 159, place: 171, next: 172, back: 173 };
const SLOT_COUNT = 174;
const INFO_LINES = 5;
const INFO_WIDTH = 153; // 折り返しのぶれを見込んで、実際の幅(160px)より少なく数える
const TITLE_WIDTH = 316;
const BLANK = "§r"; // 文字が空のボタンは描かれず、押せないので、文字を出さないマスにはこれを入れる
const ART = "textures/ui/city/";

const YIELDS = {
    food: ["§a", tr("食料", "Food")], production: ["§6", tr("生産力", "Prod")], science: ["§b", tr("科学", "Science")],
    faith: ["§d", tr("信仰", "Faith")], gold: ["§e", tr("金", "Gold")], iron: ["§f", tr("鉄", "Iron")], coal: ["§f", tr("石炭", "Coal")],
    oil: ["§f", tr("石油", "Oil")], horse: ["§f", tr("馬", "Horses")], uranium: ["§f", tr("ウラン", "Uranium")],
};
// 💡 ボタンに入る幅が狭いので、短い名前にする。正式な名前は、選んだときに説明に出す。
const TOOL_NAMES = {
    quarry: tr("採石場", "Quarry"), blacksmith: tr("鍛冶場", "Smithy"), meteorCraterMine: tr("隕石場", "Meteor"), harbor: tr("港", "Harbor"),
    pasture: tr("牧場", "Pasture"), camp: tr("キャンプ", "Camp"), plantation: tr("農園", "Plant."), airstrip: tr("滑走路", "Airstrip"),
    campus: tr("キャンパス", "Campus"), sacredSite: tr("聖地", "Holy"), industrialZone: tr("工業地帯", "Industry"),
};
const RESOURCE_ICONS = {
    iron: "textures/items/iron_ingot", coal: "textures/items/coal", diamonds: "textures/items/diamond", gold_ore: "textures/items/gold_ingot",
    wheat: "textures/items/wheat", fish: "textures/items/fish_raw", oil: "textures/items/dye_powder_black", meteor: "textures/items/magma_cream",
    magic_crystal: "textures/items/dye_powder_purple", moonstone: "textures/blocks/end_stone", uranium: "textures/items/slimeball", horse: "textures/items/saddle",
};

// 💡 名前の長いキャンパスは、左どなりの無い列の先頭に置く。
const DISTRICT_ORDER = getDistrictIds().sort((a, b) => (b === "campus") - (a === "campus"));

/** 都市の地図の画面。タイトルの合言葉を server_form.json が見つけて差し替える。 */
class CityFormData extends GridFormData {
    constructor() {
        super("§c§i§t§y§r", SLOT_COUNT);
    }
}

const parseKey = (key) => key.split(",").map(Number);
const formatNumber = (n) => `${Math.round(n * 10) / 10}`;
const signed = (n) => `${n >= 0 ? "+" : ""}${formatNumber(n)}`;
const sumYields = (yields) => Object.values(yields).reduce((sum, n) => sum + n, 0);
const getMultiplier = () => getMatchSettings().yieldMultiplier ?? 2;

/** 「食料+2 生産力+4」。無い種類は書かない。 */
function yieldsText(yields, format = signed) {
    const parts = Object.keys(YIELDS).filter((key) => yields[key]).map((key) => [key, format(yields[key])]);
    return tr(
        parts.map(([key, n]) => `${YIELDS[key][0]}${YIELDS[key][1]}${n}`).join(" "),
        parts.map(([key, n]) => `${YIELDS[key][0]}${YIELDS[key][1]} ${n}`).join(" "),
    );
}

/** いちばん多く増える種類の色。 */
function yieldColor(yields) {
    const [main] = Object.keys(yields).sort((a, b) => yields[b] - yields[a]);
    return YIELDS[main]?.[0] ?? "§f";
}

/** 1つの都市のマス(施設・区域を置くときに、その都市の労働者・生産力を使うマス)のキーを集める。 */
function getCityTileKeys(playerId, cityKey, tiles) {
    // 💡 帰属先を探すのに要るのは都市のマスだけなので、都市だけを渡して速くする。
    const cities = {};
    for (const key in tiles) if (tiles[key].city) cities[key] = tiles[key];
    const keys = new Set();
    for (const key in tiles) {
        if (tiles[key].ownerId !== playerId) continue;
        const [tx, tz] = parseKey(key);
        if (resolveOwningCityKey(tx, tz, tiles[key], playerId, cities) === cityKey) keys.add(key);
    }
    return keys;
}

/** 地図の左上のマス。都市の土地が収まるなら全体の真ん中に、収まらなければ都市を真ん中にする。世界の外はなるべく映さない。 */
function getMapOrigin(cityKey, cityTileKeys, config) {
    const start = (axis, worldSize) => {
        const all = [...cityTileKeys].map((key) => parseKey(key)[axis]);
        const min = Math.min(...all);
        const max = Math.max(...all);
        const center = max - min < MAP_SIZE ? Math.floor((min + max) / 2) : parseKey(cityKey)[axis];
        return Math.max(0, Math.min(center - Math.floor(MAP_SIZE / 2), worldSize - MAP_SIZE));
    };
    return [start(0, config.width), start(1, config.height)];
}

/** 施設・区域の一覧。この都市にもうある区域は出さない。missing は、まだ取っていない研究(技術・社会制度)の名前。取っていれば null。 */
export function getPlacementTools(player, cityKey, tiles) {
    const toTool = (kind, id, def) => {
        const [progressKind, progressId] = [["technology", def.requiresTechnology], ["civic", def.requiresCivic]]
            .find(([k, needed]) => needed && !hasCompletedProgress(player, k, needed)) ?? [];
        return { kind, id, def, missing: progressId ? getDefinition(progressKind, progressId)?.label ?? progressId : null };
    };
    return {
        facilities: getFacilityIds().map((id) => toTool("facility", id, getFacilityDef(id))),
        districts: DISTRICT_ORDER.filter((id) => !hasCityDistrict(cityKey, id, tiles)).map((id) => toTool("district", id, getDistrictDef(id))),
    };
}

/** そのマスに置けるか。研究がまだでも、別の区域を建設中でも、場所は選べるようにする(cityに null を渡す)。置けない理由は blockReason が出す。 */
function checkPlacement(player, cityKey, tiles, tool, key) {
    const options = { ignoreProgress: true };
    return tool.kind === "facility" ? canInstallFacility(tiles[key], tool.id, player.id, player, options) : canStartDistrict(tiles[key], tool.id, player.id, null, player, tiles, cityKey, options);
}

/**
 * この都市のマスそれぞれに、選んだ物を置けるか、置いたら毎ターンいくら増えるか。
 * @returns {Map<string, {ok: boolean, message?: string, gain?: any, total?: number}>}
 */
export function getPlacementOptions(player, cityKey, tiles, tool, cityTileKeys = getCityTileKeys(player.id, cityKey, tiles)) {
    const options = new Map();
    const changes = [];
    for (const key of cityTileKeys) {
        const tile = tiles[key];
        const check = checkPlacement(player, cityKey, tiles, tool, key);
        options.set(key, check);
        if (check.ok) changes.push({ key, tile: { ...tile, [tool.kind]: { id: tool.id, label: tool.def.label, ownerId: player.id } } });
    }
    const gains = previewYieldGains(player.id, tiles, changes);
    changes.forEach(({ key }, i) => options.set(key, { ok: true, gain: gains[i], total: sumYields(gains[i]) }));
    return options;
}

/** 選んだ物を今は置けない理由。置けるなら null。 */
function blockReason(player, city, tool) {
    if (tool.missing) return tr(`研究「${tool.missing}」が必要です`, `Needs ${tool.missing}`);
    if (!isPlayersTurn(player)) return tr("自分の手番になると置けます", "Wait for your turn");
    if (tool.kind === "facility" && !hasAvailableWorkerAction(city)) return tr("労働者がいません(生産で作る)", "No workers (produce one)");
    if (tool.kind === "district" && city.districtConstruction) return tr("この都市は区域を建設中です", "Already building a district");
    return null;
}

/** 隣のマスから受け取る分。どのマスからいくら入るかと、種類ごとの合計。 */
function getAdjacencySources(key, tiles, def) {
    const multiplier = getMultiplier();
    const [tx, tz] = parseKey(key);
    const sources = new Map();
    for (const { tx: nx, tz: nz, tile } of getAdjacentTileEntries(tx, tz, tiles)) {
        let amount = 0;
        for (const rule of def.adjacencyBonuses ?? []) amount += Number(rule.match(tile) || 0) * sumYields(rule.yieldPerMatch);
        if (amount > 0) sources.set(`${nx},${nz}`, amount * multiplier);
    }
    const lines = getAdjacencyBonusDetailed(tx, tz, tiles, def.adjacencyBonuses).breakdown
        .map((b) => tr(`§7${b.label} ${signed(sumYields(b.yields) * multiplier)}`, `§7${b.label} ${signed(sumYields(b.yields) * multiplier)}`));
    return { sources, lines };
}

/** 隣のマスに関係なく入る量の合計。 */
function getBaseAmount(def, tile, population) {
    const own = def.resourceYields && tile.resource === def.resourceYields.resource ? sumYields(def.resourceYields.yields) : 0;
    return (sumYields(def.flatYields ?? {}) + sumYields(def.perPopulationYields ?? {}) * population + own) * getMultiplier();
}

/** そのマスから毎ターン入る量(人口が働いている場合)。マス自身と、そこにある施設・区域の分。 */
function getTileYields(key, tiles, population) {
    const [tx, tz] = parseKey(key);
    const tile = tiles[key];
    const entry = [{ key, tile, tx, tz }];
    const totals = { food: tile.foodYield ?? 0, production: tile.productionYield ?? 0 };
    const parts = [
        getFacilityFlatYields(entry), getFacilityResourceYields(entry), getFacilityAdjacencyYields(entry, tiles),
        getDistrictFlatYields(entry), getDistrictAdjacencyYields(entry, tiles), getDistrictPopulationYields(entry, population),
    ];
    for (const part of parts) for (const y in part) totals[y] = (totals[y] ?? 0) + part[y];
    const multiplier = getMultiplier();
    for (const y in totals) totals[y] *= multiplier;
    return totals;
}

export function terrainTexture(tile, playerId, tx, tz) {
    if (tile.city) return `${ART}${tile.ownerId === playerId ? "city" : "city_other"}`;
    return `${ART}${TERRAIN_TYPES[tile.type] ? tile.type : "grassland"}_${(tx + tz) % 2}`;
}

export function contentTexture(tile) {
    if (tile.city) return undefined;
    const built = tile.facility ?? tile.district;
    if (built) return LIST_ICONS[built.id];
    if (tile.underDistrictConstruction) return "textures/items/iron_shovel";
    return RESOURCE_ICONS[tile.resource];
}

/** 行の数が収まる所までつなげる。1行でも、幅を超えれば折り返した行数で数える。 */
export function fitLines(lines, lang, maxLines = INFO_LINES, width = INFO_WIDTH) {
    const shown = [];
    let used = 0;
    for (const line of lines.map((l) => localize(l, lang)).filter(Boolean)) {
        used += Math.max(1, Math.ceil(textWidth(line) / width));
        if (used > maxLines) break;
        shown.push(line);
    }
    return shown.join("\n");
}

/** 押したマスの説明。claim は、持ち主のいないマスを領有できるか(commands.js の checkClaim)。 */
function describeTile(key, tiles, view, claim) {
    const tile = tiles[key];
    const terrain = TERRAIN_TYPES[tile.type]?.label ?? tile.type;
    const resource = tile.resource ? RESOURCE_TYPES[tile.resource]?.label ?? tile.resource : null;
    const lines = [resource ? tr(`§b${terrain} §e${resource}`, `§b${terrain} §e${resource}`) : `§b${terrain}`];
    const built = tile.city ? tile.city.name : (tile.facility ?? tile.district)?.label;
    if (built) lines.push(`§f${built}`);
    else if (tile.underDistrictConstruction) lines.push(tr("§f区域を建設中", "§fDistrict under construction"));
    if (!view.cityTileKeys.has(key)) {
        if (tile.ownerId) {
            lines.push(tr(`§7${tile.ownerName}の土地(この都市の外)`, `§7${tile.ownerName}'s land (not this city)`));
            return lines;
        }
        lines.push(yieldsText(getTileYields(key, tiles, 0), formatNumber)); // 領有するマスを選ぶ手がかり
        if (!claim.ok) lines.push(claim.message.replace(/§c/g, "§7"));
        else if (claim.cityKey === view.cityKey) lines.push(tr("§7持ち主なし。領有できます", "§7Unowned. You can claim it"));
        else lines.push(tr(`§e領有すると、人口は【${tiles[claim.cityKey].city.name}】が払い、その都市の土地になります`, `§eClaiming costs [${tiles[claim.cityKey].city.name}] 1 pop and joins that city`));
        return lines;
    }
    lines.push(yieldsText(getTileYields(key, tiles, view.city.population), formatNumber));
    lines.push(view.worked.has(key) ? tr("§f人が働いている", "§fWorked by population") : tr("§7人が働いていない(区域の分だけ入る)", "§7Not worked (only districts count)"));
    return lines;
}

/** 右の説明欄。 */
function infoLines(player, tiles, view, state) {
    const { tool, picked, options, claim } = state;
    if (state.note) return [state.note];
    if (claim) return describeTile(picked, tiles, view, claim);
    if (!tool) {
        if (picked) return describeTile(picked, tiles, view);
        return [
            tr("§f上から選ぶと、置けるマスが光ります", "§fPick one above to light up tiles"),
            tr("§a緑§7=食料 §6橙§7=生産力", "§aGreen§7=food §6Orange§7=prod"),
            tr("§7人の印=人が働いているマス", "§7Person mark = worked tile"),
            tr("§7暗い物=研究がまだ(先に見られる)", "§7Dark = not researched yet"),
        ];
    }
    const cost = tool.kind === "facility"
        ? tr("§7労働者の行動1回ですぐ完成", "§71 worker action, instant")
        : tr(`§7生産力${tool.def.cost} 維持費${getDistrictGoldUpkeep("district", tool.id)}金`, `§7Cost ${tool.def.cost}, upkeep ${getDistrictGoldUpkeep("district", tool.id)} gold`);
    const name = tr(`§e${tool.def.label}`, `§e${tool.def.label}`);
    const reason = blockReason(player, view.city, tool);
    const reasonLine = reason ? tr(`§c${reason}`, `§c${reason}`) : null;
    if (!picked) {
        const canPlace = [...options.values()].some((o) => o.ok);
        if (view.cityTileKeys.size <= 1) return [name, cost, reasonLine, tr("§e都心には置けません。先に隣のマスを押して領有してください", "§eNot on the city itself. Tap a tile next to it to claim it")];
        return [name, cost, reasonLine, canPlace ? tr("§7数字は、置くと毎ターン増える量の合計。光るマスを押すと内訳", "§7Numbers = total gain per turn. Tap a lit tile for details") : tr("§cこの都市に置けるマスがありません", "§cNo tile in this city fits")];
    }
    const option = options.get(picked);
    if (!option?.ok) return [name, option?.message ?? tr("§cこの都市の土地ではありません", "§cNot this city's land")];
    const lines = [name, reasonLine];
    if (tool.id === "airstrip") lines.push(tr(`§f航空部隊の枠+${AIRBASE_SLOTS_AIRSTRIP}`, `§fAir unit slots +${AIRBASE_SLOTS_AIRSTRIP}`));
    else if (Object.keys(option.gain).length > 0) lines.push(yieldsText(option.gain));
    else lines.push(tr("§e今は増えません。人口が増えて、ここで働くと入ります", "§eNo gain yet. Counts once people work here"));
    const adjacent = getAdjacencySources(picked, tiles, tool.def).lines;
    if (adjacent.length > 0) {
        const base = getBaseAmount(tool.def, tiles[picked], view.city.population);
        if (base > 0) lines.push(tr(`§7基本 ${signed(base)}`, `§7Base ${signed(base)}`));
        lines.push(...adjacent);
    }
    if (!reason) lines.push(cost);
    return lines;
}

/** 地図のマスを並べる。 */
function drawMap(form, actions, player, tiles, view, state) {
    const { tool, picked, options } = state;
    const lit = options ? [...options.values()].filter((o) => o.ok).map((o) => o.total) : [];
    const best = Math.max(...lit);
    const hasBest = lit.length > 0 && best > Math.min(...lit); // どこに置いても同じなら、1番は付けない
    const sources = tool && options.get(picked)?.ok ? getAdjacencySources(picked, tiles, tool.def).sources : new Map();
    for (let i = 0; i < MAP_SIZE * MAP_SIZE; i++) {
        const tx = view.origin[0] + (i % MAP_SIZE);
        const tz = view.origin[1] + Math.floor(i / MAP_SIZE);
        const key = `${tx},${tz}`;
        const tile = tiles[key];
        if (!tile) continue;
        const mine = view.cityTileKeys.has(key);
        const option = options?.get(key);
        let text = BLANK;
        let frame;
        if (!tool) {
            if (mine) {
                const y = getTileYields(key, tiles, view.city.population);
                // 2桁が並ぶとマスからはみ出すので、そのときは間を空けず、色だけで分ける。
                const [food, production] = [formatNumber(y.food), formatNumber(y.production)];
                text = `§a${food}${food.length + production.length < 4 ? " " : ""}§6${production}`;
            }
            frame = mine ? (view.worked.has(key) ? "f_work" : undefined) : "f_dim";
        } else if (option?.ok) {
            text = tool.id === "airstrip" ? BLANK : option.total === 0 ? "§70" : `${yieldColor(option.gain)}${signed(option.total)}`;
            frame = hasBest && option.total === best ? "f_best" : "f_lit";
        } else {
            frame = "f_dark";
        }
        if (sources.has(key)) {
            text = `§e${signed(sources.get(key))}`;
            frame = "f_source";
        }
        if (key === picked) frame = "f_pick";
        form.setSlot(SLOTS.base + i, text, null, terrainTexture(tile, player.id, tx, tz));
        actions.set(SLOTS.base + i, `tile:${key}`);
        const content = contentTexture(tile);
        if (content) form.setSlot(SLOTS.content + i, "", null, content);
        if (frame) form.setSlot(SLOTS.frame + i, "", null, `${ART}${frame}`);
    }
}

/** 施設は1〜2段目、区域はその次の段に並べる。区域の列は、建て終わって減っても動かさない。 */
function layoutTools({ facilities, districts }) {
    const placed = facilities.map((tool, i) => ({ tool, slot: i }));
    const start = Math.ceil(facilities.length / TOOL_COLS) * TOOL_COLS;
    for (const tool of districts) placed.push({ tool, slot: start + DISTRICT_ORDER.indexOf(tool.id) });
    return placed.filter((p) => p.slot < TOOL_MAX);
}

function titleText(city, cityKey, tiles, lang) {
    const yields = getCityCurrentYields(cityKey, tiles);
    const actions = getTotalWorkerActionsRemaining(city);
    const first = tr(`§6${city.name}  §f人口 ${city.population}/${city.housing}  §7労働者の行動 ${actions}`, `§6${city.name}  §fPop ${city.population}/${city.housing}  §7Worker actions ${actions}`);
    return `${localize(first, lang)}\n${fitWords(localize(yieldsText(yields, formatNumber), lang), TITLE_WIDTH)}`;
}

/**
 * 都市の地図を開く。(tx, tz)のマスを持つ都市を最初に出す。
 * @returns {Promise<"homeback"|undefined>} homeback=メインメニューに戻る、undefined=閉じた
 */
export async function openCityView(player, config, tx, tz) {
    const realPlayer = getRealPlayer(player);
    const lang = getPlayerLang(realPlayer);
    const commands = await import("./commands.js");
    let tiles = getTiles();
    let cityKey = resolveOwningCityKey(tx, tz, tiles[`${tx},${tz}`], player.id, tiles);
    let tool = null;
    let picked = null;
    let note = null;
    while (true) {
        // 💡 開いている間に他の国が動くことがあるので、描くたびに読み直す。
        tiles = getTiles();
        const city = tiles[cityKey]?.city;
        if (!city || tiles[cityKey].ownerId !== player.id) return "homeback";
        const cityTileKeys = getCityTileKeys(player.id, cityKey, tiles);
        const placedTools = layoutTools(getPlacementTools(player, cityKey, tiles));
        if (tool) tool = placedTools.find((p) => p.tool.id === tool.id)?.tool ?? null;
        const view = { city, cityKey, cityTileKeys, origin: getMapOrigin(cityKey, cityTileKeys, config), worked: getWorkedTileKeys(cityKey, tiles) };
        const options = tool ? getPlacementOptions(player, cityKey, tiles, tool, cityTileKeys) : null;
        const claim = picked && !tiles[picked].ownerId ? commands.checkClaim(player, ...parseKey(picked)) : null;
        const state = { tool, picked, options, claim, note };
        note = null;

        const form = new CityFormData().title(titleText(city, cityKey, tiles, lang)).body(fitLines(infoLines(player, tiles, view, state), lang));
        const actions = new Map();
        const put = (slot, name, icon, action) => {
            form.setSlot(slot, name, null, icon);
            actions.set(slot, action);
        };
        drawMap(form, actions, player, tiles, view, state);
        for (const { tool: t, slot } of placedTools) {
            // 置けるマスが1つも無い物は、名前を灰色にする。研究がまだの物は幕で暗くなるので、読めるように白のままにする。
            const usable = t.missing || [...cityTileKeys].some((key) => checkPlacement(player, cityKey, tiles, t, key).ok);
            put(SLOTS.tool + slot, `${usable ? "§f" : "§7"}${TOOL_NAMES[t.id] ?? fit(t.def.label, 36)}`, LIST_ICONS[t.id], `tool:${t.id}`);
            if (t === tool || t.missing) form.setSlot(SLOTS.toolFrame + slot, "", null, `${ART}${t === tool ? "f_tool" : "f_dim"}`);
        }
        if (tool && options.get(picked)?.ok && !blockReason(player, city, tool)) put(SLOTS.place, tr("ここに置く", "Build here"), undefined, "place");
        if (claim?.ok) put(SLOTS.place, tr("領有(人口-1)", "Claim -1 pop"), undefined, "claim");
        const cityKeys = Object.keys(tiles).filter((key) => tiles[key].city && tiles[key].ownerId === player.id);
        if (cityKeys.length > 1) put(SLOTS.next, tr("次の都市", "Next"), undefined, "next");
        put(SLOTS.back, tr("戻る", "Back"), undefined, "back");

        const res = await form.show(realPlayer);
        if (res.canceled || res.selection === undefined) return undefined;
        const action = actions.get(res.selection) ?? "";
        if (action === "back") return "homeback";
        if (action === "next") {
            cityKey = cityKeys[(cityKeys.indexOf(cityKey) + 1) % cityKeys.length];
            picked = null;
        } else if (action.startsWith("tool:")) {
            const id = action.slice("tool:".length);
            tool = tool?.id === id ? null : placedTools.find((p) => p.tool.id === id).tool; // もう一度押すと、選ぶのをやめる
            picked = null;
        } else if (action.startsWith("tile:")) {
            const key = action.slice("tile:".length);
            picked = key === picked ? null : key;
        } else if (action === "claim") {
            // 💡 選んでいる施設・区域はそのままにする。領有したマスがすぐ光るので、続けて置ける。
            if (commands.cmdClaim(standInAt(player, config, ...parseKey(picked))).ok) note = tr("§a領有しました", "§aClaimed");
            picked = null;
        } else if (action === "place") {
            const [px, pz] = parseKey(picked);
            const at = standInAt(player, config, px, pz);
            const result = tool.kind === "facility" ? commands.cmdInstallFacility(at, tool.id) : commands.cmdStartDistrict(at, tool.id);
            if (result?.ok) {
                const name = tool.def.label;
                note = tool.kind === "facility"
                    ? tr(`§a${name}を置きました`, `§aBuilt: ${name}`)
                    : tr(`§a${name}の建設を始めました。完成すると産出が増えます`, `§aStarted: ${name}. Yields rise when it is done`);
                tool = null;
            }
            picked = null;
        }
    }
}
