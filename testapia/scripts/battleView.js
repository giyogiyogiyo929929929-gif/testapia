// battleView.js
// 戦闘の予測(§18)。ユニットのまわりを地図で見せ、攻撃できる敵を選ぶと、攻撃したあとのHP・倒せる見込み・反撃を
// 先に見せる。見てから「攻撃する」を押せる。
//
// 💡 予測は combat.js の previewCombat / previewCityAttack(本物の処理を決まった出目で動かした結果)、攻撃は
//    commands.js の cmdAttackCombatUnit / cmdAttackCity。ここに戦闘の式を書かないこと。
// 💡 専用の画面(リソースパックの ui/battle_server_form.json)を使う。地図の絵は都市の地図(cityView.js)と同じ物。

import { getPlayerLang, localize, tr } from "./i18n.js";
import { GridFormData } from "./gridFormData.js";
import { getTiles } from "./state.js";
import { CITY_MAX_HP, WALL_MAX_HP, countFlankingAllies, getAttackableCityTargets, getAttackableTargets, getAttackRange, getCityCombatStrength, getFlankingBonus, getUnitClassLabel, getWallDamageMultiplier, previewCityAttack, previewCombat, tileDistance } from "./combat.js";
import { isAtWar } from "./diplomacy.js";
import { isPlayersTurn } from "./turns.js";
import { getRealPlayer } from "./civs.js";
import { UNIT_CLASS_ICONS } from "./homeMenu.js";
import { contentTexture, fitLines, terrainTexture } from "./cityView.js";

const MAP_SIZE = 7;
// ボタンの番号。リソースパック側(testapia_ui/tools/gen_battle_ui.mjs)と必ずそろえること。
const SLOTS = { base: 0, content: 49, frame: 98, label: 147, bar: 150, attack: 162, next: 163, back: 164 };
const SLOT_COUNT = 165;
const BAR_STEPS = 20;
const INFO_LINES = 8;
const BLANK = "§r"; // 文字が空のボタンは描かれず、押せないので、文字を出さないマスにはこれを入れる
const ART = "textures/ui/city/";
const BAR_ART = "textures/ui/battle/bar_";

/** 戦闘の予測の画面。タイトルの合言葉を server_form.json が見つけて差し替える。 */
class BattleFormData extends GridFormData {
    constructor() {
        super("§b§a§t§t§l§e§r", SLOT_COUNT);
    }
}

const parseKey = (key) => key.split(",").map(Number);
const shownHp = (hp) => Math.max(0, Math.round(hp ?? 0));
// 💡 半角の % は、Minecraftの画面に出すと消える(2026-12-24に実機で確認)。全角を使うこと。
const percent = (chance) => `${Math.round(chance * 100)}％`;
const rangeText = ([low, high]) => (low === high ? `${low}` : tr(`${low}〜${high}`, `${low}-${high}`));
const cityHp = (city) => city.hp ?? CITY_MAX_HP;
const wallHp = (city) => (city.wall ? city.wallHp ?? WALL_MAX_HP : 0);

/**
 * 今攻撃できる敵と、それぞれの予測。確実に倒せる相手、倒せる見込みの高い相手、大きく減らせる相手の順。
 * @returns {{key: string, kind: "unit"|"city", preview: any, unit?: any, city?: any, garrison?: any, tile: any}[]}
 */
export function getBattleTargets(player, unit, fromTx, fromTz, tiles, config) {
    if ((unit.movementRemaining ?? unit.movement ?? 0) <= 0) return [];
    const notAtWar = (a, b) => !isAtWar(a, b);
    const targets = [];
    for (const t of getAttackableTargets(fromTx, fromTz, player.id, unit, tiles, config, notAtWar)) {
        const flanking = getFlankingBonus(countFlankingAllies(t.tx, t.tz, player.id, fromTx, fromTz, tiles));
        targets.push({ key: `${t.tx},${t.tz}`, kind: "unit", tile: t.tile, unit: t.unit, preview: previewCombat(unit, t.unit, tileDistance(fromTx, fromTz, t.tx, t.tz), flanking) });
    }
    for (const t of getAttackableCityTargets(fromTx, fromTz, player.id, unit, tiles, config, notAtWar)) {
        const garrison = t.tile.combatUnit?.ownerId === t.tile.ownerId ? t.tile.combatUnit : null;
        targets.push({ key: `${t.tx},${t.tz}`, kind: "city", tile: t.tile, city: t.city, garrison, preview: previewCityAttack(unit, t.city, getCityCombatStrength(t.tile.ownerId, tiles, garrison), garrison) });
    }
    return targets.sort((a, b) => b.preview.killChance - a.preview.killChance || expectedDamage(b) - expectedDamage(a));
}

const middle = ([low, high]) => (low + high) / 2;

/** 与えるダメージの目安。都市は、防壁に入る分も足す。 */
function expectedDamage(target) {
    const before = target.kind === "city" ? cityHp(target.city) + wallHp(target.city) : target.unit.hp ?? 0;
    return Math.max(0, Math.round(before - middle(target.preview.targetHp) - middle(target.preview.wallHp)));
}

/** 地図の左上のマス。ユニットを真ん中にし、選んだ敵がはみ出すときは敵のほうへずらす。 */
function getMapOrigin(from, target, config) {
    const half = Math.floor(MAP_SIZE / 2);
    return [config.width, config.height].map((worldSize, axis) => {
        let start = Math.max(0, Math.min(from[axis] - half, worldSize - MAP_SIZE));
        if (target) start = Math.max(target[axis] - MAP_SIZE + 1, Math.min(start, target[axis]));
        return start;
    });
}

function drawMap(form, actions, player, unit, from, tiles, targets, selected, origin) {
    const byKey = new Map(targets.map((t) => [t.key, t]));
    const range = getAttackRange(unit);
    const [selectedTx, selectedTz] = selected ? parseKey(selected.key) : [];
    for (let i = 0; i < MAP_SIZE * MAP_SIZE; i++) {
        const tx = origin[0] + (i % MAP_SIZE);
        const tz = origin[1] + Math.floor(i / MAP_SIZE);
        const key = `${tx},${tz}`;
        const tile = tiles[key];
        if (!tile) continue;
        const target = byKey.get(key);
        const here = tx === from[0] && tz === from[1];
        const mine = tile.combatUnit?.ownerId === player.id;
        // 💡 選んだ敵のとなりにいる味方は、包囲ボーナス(§13)のもとになる。
        const flanks = selected?.preview.flankingBonus > 0 && mine && !here && tileDistance(tx, tz, selectedTx, selectedTz) === 1;
        let frame;
        if (target) frame = target === selected ? "f_pick" : target.preview.killChance === 1 ? "f_best" : "f_enemy";
        else if (here) frame = "f_self";
        else if (flanks) frame = "f_source";
        else if (mine) frame = "f_ally";
        else if (tileDistance(tx, tz, ...from) > range) frame = "f_dim";
        const text = target ? `§c-${expectedDamage(target)}` : flanks ? tr("§e包囲", "§eFlank") : BLANK;
        form.setSlot(SLOTS.base + i, text, null, terrainTexture(tile, player.id, tx, tz));
        actions.set(SLOTS.base + i, `tile:${key}`);
        const icon = tile.combatUnit ? UNIT_CLASS_ICONS[tile.combatUnit.unitClass] ?? "textures/items/iron_sword" : contentTexture(tile);
        if (icon) form.setSlot(SLOTS.content + i, "", null, icon);
        if (frame) form.setSlot(SLOTS.frame + i, "", null, `${ART}${frame}`);
    }
}

const hpText = (name, hp, range) => tr(`${name} §f${shownHp(hp)} → ${rangeText(range)}`, `${name} §f${shownHp(hp)} -> ${rangeText(range)}`);

/** HPの1行と棒。range は攻撃したあとの [最低, 最高]。 */
function drawHp(form, line, name, hp, max, range) {
    form.setSlot(SLOTS.label + line, hpText(name, hp, range));
    // 💡 少しでも残るなら、棒も1目盛りは残す。
    const steps = (value) => (value <= 0 ? 0 : Math.max(1, Math.min(BAR_STEPS, Math.round((value / max) * BAR_STEPS))));
    const layers = ["back", `lose_${steps(hp)}`, `maybe_${steps(range[1])}`, `keep_${steps(range[0])}`];
    layers.forEach((layer, k) => {
        if (!layer.endsWith("_0")) form.setSlot(SLOTS.bar + line * layers.length + k, "", null, `${BAR_ART}${layer}`);
    });
}

function drawForecast(form, unit, target) {
    const { preview } = target;
    const maxHp = (u) => u.maxHp ?? 100;
    if (target.kind === "city") drawHp(form, 0, `§c${target.city.name}`, cityHp(target.city), CITY_MAX_HP, preview.targetHp);
    else drawHp(form, 0, `§c${target.unit.label ?? target.unit.id}`, target.unit.hp, maxHp(target.unit), preview.targetHp);
    drawHp(form, 1, `§b${unit.label ?? unit.id}`, unit.hp, maxHp(unit), preview.attackerHp);
    if (target.city?.wall) drawHp(form, 2, tr("§7防壁", "§7Wall"), wallHp(target.city), WALL_MAX_HP, preview.wallHp);
}

/** 倒せる見込みと、反撃の2行。 */
function outcomeLines(unit, target) {
    const { preview, kind } = target;
    const lines = [];
    if (kind === "city") {
        if (preview.killChance === 1) lines.push(tr("§a都市を陥落させられる", "§aThe city will fall"));
        else if (preview.killChance > 0) lines.push(tr(`§e陥落の見込み 約${percent(preview.killChance)}`, `§eChance to fall: ~${percent(preview.killChance)}`));
        else lines.push(tr("§7この攻撃では陥落しない", "§7The city will not fall yet"));
    } else if (preview.killChance === 1) lines.push(tr("§a確実に倒せる", "§aSure kill"));
    else if (preview.killChance > 0) lines.push(tr(`§e倒せる見込み 約${percent(preview.killChance)}`, `§eKill chance: ~${percent(preview.killChance)}`));
    else lines.push(tr("§7この攻撃では倒せない", "§7Will not kill it yet"));

    if (preview.deathChance === 1) lines.push(tr("§c反撃で必ず倒される", "§cThe counter will kill you"));
    else if (preview.deathChance > 0) lines.push(tr(`§c反撃で倒される恐れ 約${percent(preview.deathChance)}`, `§cRisk of dying: ~${percent(preview.deathChance)}`));
    else if (preview.attackerHp[0] < shownHp(unit.hp)) lines.push(tr("§f反撃を受ける", "§fIt will strike back"));
    else if (preview.counterSkippedReason === "outOfDefenderRange") lines.push(tr("§a反撃なし(相手の射程の外)", "§aNo counter (out of its range)"));
    else lines.push(tr("§a反撃なし", "§aNo counterattack"));
    return lines;
}

/** 画面を開かずに見せる、短い予測(指揮棒の浮いた文字。unitBaton.js)。 */
export function shortForecastLines(unit, target) {
    const { preview, city } = target;
    const lines = [
        city ? hpText(`§c${city.name}`, cityHp(city), preview.targetHp) : hpText(`§c${target.unit.label ?? target.unit.id}`, target.unit.hp, preview.targetHp),
        hpText(`§b${unit.label ?? unit.id}`, unit.hp, preview.attackerHp),
    ];
    if (city?.wall) lines.splice(1, 0, hpText(tr("§7防壁", "§7Wall"), wallHp(city), preview.wallHp));
    return [...lines, ...outcomeLines(unit, target)];
}

/** 相手を選んだときの説明。大事な順に並べ、入らない分は出さない。 */
function forecastLines(unit, target) {
    const { preview } = target;
    const lines = outcomeLines(unit, target);
    lines.push(tr(`§7戦闘力 自分${preview.attackerStrength} 対 相手${preview.targetStrength}`, `§7Strength ${preview.attackerStrength} vs ${preview.targetStrength}`));
    const bonuses = [];
    if (preview.flankingBonus) bonuses.push(tr(`包囲+${preview.flankingBonus}`, `flank +${preview.flankingBonus}`));
    if (preview.classBonus) bonuses.push(tr(`兵種+${preview.classBonus}`, `class +${preview.classBonus}`));
    if (preview.targetClassBonus) bonuses.push(tr(`相手の兵種+${preview.targetClassBonus}`, `enemy class +${preview.targetClassBonus}`));
    if (bonuses.length > 0) lines.push(tr(`§7(${bonuses.join(" ")})`, `§7(${bonuses.join(" ")})`));
    if (target.city?.wall) {
        const multiplier = getWallDamageMultiplier(unit.unitClass);
        const share = percent(multiplier);
        lines.push(multiplier >= 1 ? tr("§7防壁で減らされない兵種", "§7Ignores wall reduction") : tr(`§7防壁でダメージが${share}になる`, `§7Wall cuts damage to ${share}`));
    }
    if (target.garrison) lines.push(tr(`§7中の${target.garrison.label}も、都市と同じだけ減る`, `§7${target.garrison.label} inside takes the same damage`));
    lines.push(tr("§a緑§7=残る §e黄§7=残るかも §c赤§7=減る", "§aLeft §eMaybe §cLost"));
    return lines;
}

/** 攻撃できない理由。攻撃できる敵がいるなら呼ばない。 */
function noTargetReason(player, unit) {
    if (!isPlayersTurn(player)) return tr("§7自分の手番になると攻撃できます", "§7Wait for your turn");
    if ((unit.movementRemaining ?? unit.movement ?? 0) <= 0) return tr("§7このターンはもう動けません", "§7No movement left this turn");
    return tr(`§7射程${getAttackRange(unit)}マスの中に、戦争中の敵がいません`, `§7No enemy at war within ${getAttackRange(unit)} tile(s)`);
}

/** 光っていないマスを押したときの説明。 */
function describeOther(player, tiles, key) {
    const { combatUnit: unit, city, ownerId } = tiles[key];
    const owner = unit?.ownerId ?? (city ? ownerId : null);
    if (!owner || owner === player.id) return null;
    if (!isAtWar(player.id, owner)) return tr("§7戦争中の相手ではありません(外交で宣戦布告)", "§7Not at war (declare it in Diplomacy)");
    return tr("§7攻撃の射程の外です", "§7Out of attack range");
}

/** 実際に攻撃した結果。 */
function resultLines(target, result) {
    const lines = [tr("§f攻撃しました", "§fAttacked")];
    const dealt = target.kind === "city" ? result.damage : result.firstDamage;
    lines.push(tr(`§f与えたダメージ ${dealt}`, `§fDamage dealt: ${dealt}`));
    if (result.defenderDestroyed) lines.push(tr("§a敵を倒しました", "§aEnemy destroyed"));
    if (result.cityDestroyed) lines.push(tr("§a都市が陥落しました。中に入ると占領できます", "§aThe city fell. Move in to capture it"));
    if (result.garrisonDestroyed) lines.push(tr("§a中のユニットも倒しました", "§aThe unit inside was destroyed"));
    lines.push(result.counterDamage > 0 ? tr(`§f受けたダメージ ${result.counterDamage}`, `§fDamage taken: ${result.counterDamage}`) : tr("§a反撃はありませんでした", "§aNo counterattack"));
    if (result.attackerDestroyed) lines.push(tr("§c反撃で倒されました", "§cYour unit was destroyed"));
    return lines;
}

/**
 * (fromTx, fromTz) の自分のユニットで攻撃する画面を開く。
 * @returns {Promise<"homeback"|undefined>} homeback=メインメニューに戻る、undefined=閉じた
 */
export async function openBattleView(player, config, fromTx, fromTz) {
    const commands = await import("./commands.js");
    const realPlayer = getRealPlayer(player);
    const lang = getPlayerLang(realPlayer);
    const from = [fromTx, fromTz];
    let selectedKey = null;
    let note = null;
    let done = null; // 攻撃したあとの結果。攻撃したユニットは、このターンはもう動けない
    let lastUnit = null;
    while (true) {
        const tiles = getTiles();
        const current = tiles[`${fromTx},${fromTz}`]?.combatUnit;
        const unit = current?.ownerId === player.id ? current : null;
        if (!unit && !done) return "homeback";
        const shown = unit ?? lastUnit;
        const targets = unit && isPlayersTurn(player) ? getBattleTargets(player, unit, fromTx, fromTz, tiles, config) : [];
        const selected = targets.find((t) => t.key === selectedKey) ?? targets[0] ?? null;
        const origin = getMapOrigin(from, selected ? parseKey(selected.key) : null, config);

        const heading = tr(`§f攻撃: §b${shown.label ?? shown.id} §7(${getUnitClassLabel(shown.unitClass)})`, `§fAttack: §b${shown.label ?? shown.id} §7(${getUnitClassLabel(shown.unitClass)})`);
        const status = targets.length > 0
            ? tr(`§f射程${getAttackRange(shown)}  攻撃できる敵 ${targets.length}  §e金色=確実に倒せる`, `§fRange ${getAttackRange(shown)}  Targets ${targets.length}  §eGold = sure kill`)
            : tr(`§f射程${getAttackRange(shown)}`, `§fRange ${getAttackRange(shown)}`);
        const lines = done ?? (note ? [note] : selected ? forecastLines(unit, selected) : [noTargetReason(player, unit)]);
        const form = new BattleFormData().title(`${localize(heading, lang)}\n${localize(status, lang)}`).body(fitLines(lines, lang, INFO_LINES));
        note = null;
        const actions = new Map();
        const put = (slot, name, action) => {
            form.setSlot(slot, name);
            actions.set(slot, action);
        };
        drawMap(form, actions, player, shown, unit ? from : [-1, -1], tiles, targets, selected, origin);
        if (selected) {
            drawForecast(form, unit, selected);
            put(SLOTS.attack, tr("攻撃する", "Attack"), "attack");
        }
        if (targets.length > 1) put(SLOTS.next, tr("次の相手", "Next"), "next");
        put(SLOTS.back, tr("戻る", "Back"), "back");

        const res = await form.show(realPlayer);
        if (res.canceled || res.selection === undefined) return undefined;
        const action = actions.get(res.selection) ?? "";
        if (action === "back") return "homeback";
        if (action === "next") selectedKey = targets[(targets.indexOf(selected) + 1) % targets.length].key;
        else if (action === "attack") {
            const [tx, tz] = parseKey(selected.key);
            lastUnit = { ...unit };
            const outcome = selected.kind === "city" ? commands.cmdAttackCity(player, fromTx, fromTz, tx, tz) : commands.cmdAttackCombatUnit(player, fromTx, fromTz, tx, tz);
            if (outcome?.ok) done = resultLines(selected, outcome.result);
        } else if (action.startsWith("tile:")) {
            const key = action.slice("tile:".length);
            if (targets.some((t) => t.key === key)) selectedKey = key;
            else note = describeOther(player, tiles, key);
        }
    }
}
