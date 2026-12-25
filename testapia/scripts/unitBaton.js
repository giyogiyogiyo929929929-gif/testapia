// unitBaton.js
// 指揮棒(civ:baton)。自分の部隊を見て押したままにし、行き先か敵を見て放すと、移動か攻撃をする(§18)。
// 押している間は、動けるマスと攻撃できる敵を粒子(testapia_ui の civ:tile_glow)で光らせ、見ているマスの上に、
// 移動力や戦闘の予測を、本人だけに見える浮いた文字(TextPrimitive)で出す。
// 決まりは持たず、範囲と予測は getReachablePositions / getBattleTargets、実行は commands.js に任せる。

import { world, system, MolangVariableMap, TextPrimitive } from "@minecraft/server";
import { getMapConfig, getTiles, getTurnState } from "./state.js";
import { worldToTile } from "./mapGen.js";
import { getReachablePositions } from "./combat.js";
import { isPlayersTurn } from "./turns.js";
import { getActingPlayer } from "./civs.js";
import { getBattleTargets, shortForecastLines } from "./battleView.js";
import { getPlayerLang, localize, tr, sendLocalized, setActionBarLocalized } from "./i18n.js";

export const BATON_ITEM_ID = "civ:baton";

const VIEW_DISTANCE = 96; // 見ている先を調べる距離(ブロック)
const STEP_TICKS = 2; // 見ているマスを調べ直す間隔
const RANGE_STEPS = 5; // 動けるマス全体は、この回数に1回だけ描き直す
const TILE_CENTER = 2.5;
const TEXT_HEIGHT = 5.5; // 部隊の名札(unitLabels.js)より上
const GLOW = "civ:tile_glow";
const COLORS = {
    from: { red: 0.35, green: 0.65, blue: 1 },
    reachable: { red: 0.35, green: 1, blue: 0.7 },
    enemy: { red: 1, green: 0.2, blue: 0.15 },
    aimed: { red: 1, green: 0.8, blue: 0.15 },
    blocked: { red: 0.6, green: 0.6, blue: 0.6 },
};
// 💡 山は真ん中が盛り上がっていて、地面の高さに敷くと中に埋もれるので、少し持ち上げる。
const RAISE = { mountain: 1, mountainRange: 2 };

/** 押している最中のプレイヤー。id → { player, slot, key, tx, tz, unit, remaining, reachable, targets, steps, text, textKey } */
const sessions = new Map();
let intervalId = null;

export function isUsingBaton(realPlayer) {
    return sessions.has(realPlayer.id);
}

/** 見ているマス。地図の外や空を見ているときは null。 */
function getAimedTile(realPlayer, config) {
    let point = null;
    try {
        point = realPlayer.getBlockFromViewDirection({ maxDistance: VIEW_DISTANCE, includeLiquidBlocks: true, includePassableBlocks: false })?.block.location;
    } catch (e) {} // 読み込まれていない所を見ている
    if (!point) {
        // 💡 遠くてブロックを調べられないときは、地面の高さの平らな面と視線が交わる所を使う。
        const head = realPlayer.getHeadLocation();
        const dir = realPlayer.getViewDirection();
        const t = (config.ySurface + 1 - head.y) / dir.y;
        if (!(t > 0 && Number.isFinite(t))) return null;
        point = { x: head.x + dir.x * t, z: head.z + dir.z * t };
    }
    const { tx, tz } = worldToTile(config, point.x, point.z);
    return tx >= 0 && tz >= 0 && tx < config.width && tz < config.height ? { tx, tz, key: `${tx},${tz}` } : null;
}

/** 見ているマス。条件に合う部隊のモデルそのものを見ているときは、後ろの地面より優先する。 */
function getAimedUnitOrTile(realPlayer, config, matches) {
    try {
        for (const { entity } of realPlayer.getEntitiesFromViewDirection({ maxDistance: VIEW_DISTANCE })) {
            const { tx, tz } = worldToTile(config, entity.location.x, entity.location.z);
            const key = `${tx},${tz}`;
            if (matches(key)) return { tx, tz, key };
        }
    } catch (e) {}
    return getAimedTile(realPlayer, config);
}

/** 今放したら何をするか。move と target のどちらも無ければ、何もしない。 */
function getAimedAction(session, config) {
    const aimed = getAimedUnitOrTile(session.player, config, (key) => session.targets.has(key));
    return { aimed, cost: session.reachable.get(aimed?.key), target: session.targets.get(aimed?.key) };
}

/** 見ているマスの上に、本人だけに見える文字を出す。見ているマスが変わったときだけ書き直す。 */
function showText(session, config, key, lines) {
    if (session.textKey === key) return;
    session.textKey = key;
    // 💡 文字が出せなくても、移動と攻撃はできるようにする。
    try { session.text?.remove(); } catch (e) {}
    session.text = null;
    if (!lines) return;
    const [tx, tz] = key.split(",").map(Number);
    try {
        const dimension = world.getDimension("overworld");
        const text = new TextPrimitive({
            x: config.originX + tx * config.tileSize + TILE_CENTER,
            y: config.ySurface + TEXT_HEIGHT,
            z: config.originZ + tz * config.tileSize + TILE_CENTER,
            dimension,
        }, localize(lines.join("\n"), getPlayerLang(session.player)));
        text.defaultVisibleToAll = false;
        text.visibleTo = [session.player];
        world.primitiveShapesManager.addText(text, dimension);
        session.text = text;
    } catch (e) {}
}

function glow(realPlayer, config, tiles, key, color, seconds, lift = 0) {
    const [tx, tz] = key.split(",").map(Number);
    const vars = new MolangVariableMap();
    vars.setColorRGB("variable.tint", color);
    vars.setFloat("variable.life", seconds);
    try {
        realPlayer.spawnParticle(GLOW, {
            x: config.originX + tx * config.tileSize + TILE_CENTER,
            y: config.ySurface + 1.06 + (RAISE[tiles[key]?.type] ?? 0) + lift,
            z: config.originZ + tz * config.tileSize + TILE_CENTER,
        }, vars);
    } catch (e) {} // 読み込まれていないマスには描けない
}

function drawSession(session) {
    const { player, reachable, targets } = session;
    const config = getMapConfig();
    if (!config) return;
    const tiles = getTiles();
    if (session.steps++ % RANGE_STEPS === 0) {
        const seconds = (STEP_TICKS * RANGE_STEPS) / 20 + 0.05;
        glow(player, config, tiles, session.key, COLORS.from, seconds);
        for (const key of reachable.keys()) glow(player, config, tiles, key, COLORS.reachable, seconds);
        for (const key of targets.keys()) glow(player, config, tiles, key, COLORS.enemy, seconds);
    }
    const { aimed, cost, target } = getAimedAction(session, config);
    const usable = cost !== undefined || !!target;
    if (aimed && aimed.key !== session.key) glow(player, config, tiles, aimed.key, usable ? COLORS.aimed : COLORS.blocked, STEP_TICKS / 20 + 0.05, 0.04);
    if (target) {
        showText(session, config, aimed.key, [...shortForecastLines(session.unit, target), tr("§6放すと攻撃", "§6Release to attack")]);
        setActionBarLocalized(player, tr("§c放すと攻撃  §7ほかを見て放すとやめる", "§cRelease to attack  §7Release elsewhere to cancel"));
    } else if (usable) {
        showText(session, config, aimed.key, [tr("§6放すとここへ移動", "§6Release to move here"), tr(`§f移動力 ${session.remaining} → ${session.remaining - cost}`, `§fMovement ${session.remaining} -> ${session.remaining - cost}`)]);
        setActionBarLocalized(player, tr("§a放すと移動  §7ほかを見て放すとやめる", "§aRelease to move  §7Release elsewhere to cancel"));
    } else {
        showText(session, config, null, null);
        setActionBarLocalized(player, tr("§a緑§fを見て放すと移動  §c赤§fを見て放すと攻撃  §7ほかはやめる", "§aGreen§f: move  §cRed§f: attack  §7Elsewhere: cancel"));
    }
}

function stopSession(id) {
    try { sessions.get(id)?.text?.remove(); } catch (e) {}
    sessions.delete(id);
    if (sessions.size > 0 || intervalId === null) return;
    system.clearRun(intervalId);
    intervalId = null;
}

function updateSessions() {
    for (const [id, session] of [...sessions]) {
        // 💡 抜けた人や、別のアイテムに持ち替えた人は、放した通知が来なくてもやめる。
        try {
            if (!session.player.isValid || session.player.selectedSlotIndex !== session.slot) stopSession(id);
            else drawSession(session);
        } catch (e) {
            stopSession(id);
        }
    }
}

/** 押し始め。自分の部隊を見ていれば、動けるマスと攻撃できる敵を光らせ始める。 */
export function startBaton(realPlayer) {
    const config = getMapConfig();
    if (!config || !getTurnState().started) { sendLocalized(realPlayer, tr("§7試合が始まってから使えます。", "§7Usable once the game has started.")); return; }
    const player = getActingPlayer(realPlayer);
    if (!isPlayersTurn(player)) { sendLocalized(realPlayer, tr("§cあなたのターンではありません。", "§cIt's not your turn.")); return; }
    const tiles = getTiles();
    const isOwnUnit = (key) => tiles[key]?.combatUnit?.ownerId === player.id;
    const from = getAimedUnitOrTile(realPlayer, config, isOwnUnit);
    if (!from || !isOwnUnit(from.key)) { sendLocalized(realPlayer, tr("§7自分の部隊か、そのマスを見て押したままにしてください。", "§7Look at your unit or its tile, then press and hold.")); return; }
    const unit = tiles[from.key].combatUnit;
    const remaining = unit.movementRemaining ?? unit.movement ?? 0;
    const reachable = getReachablePositions(unit, from.tx, from.tz, tiles, config, remaining);
    // 💡 陥落した都市は、攻撃より中へ入る(占領できる)ほうを優先する。
    const targets = new Map(getBattleTargets(player, unit, from.tx, from.tz, tiles, config).filter((t) => !reachable.has(t.key)).map((t) => [t.key, t]));
    if (reachable.size === 0 && targets.size === 0) {
        sendLocalized(realPlayer, remaining > 0 ? tr("§7動けるマスも、攻撃できる敵もありません。", "§7No tiles to move to and no enemies in range.") : tr("§7移動力が残っていません。次の自分のターン開始時に回復します。", "§7No movement left. It recovers at the start of your next turn."));
        return;
    }
    stopSession(realPlayer.id); // 前の分が残っていたら片付ける
    sessions.set(realPlayer.id, { player: realPlayer, slot: realPlayer.selectedSlotIndex, ...from, unit: { ...unit }, remaining, reachable, targets, steps: 0, text: null, textKey: null });
    intervalId ??= system.runInterval(updateSessions, STEP_TICKS);
}

/** 放した。動けるマスを見ていれば動かし、攻撃できる敵を見ていれば攻撃する。ほかを見ていれば何もしない。 */
export async function finishBaton(realPlayer) {
    const session = sessions.get(realPlayer.id);
    if (!session) return;
    stopSession(realPlayer.id);
    const config = getMapConfig();
    if (!config || realPlayer.selectedSlotIndex !== session.slot) return;
    const { aimed, cost, target } = getAimedAction(session, config);
    if (cost === undefined && !target) return;
    const commands = await import("./commands.js");
    const act = !target ? commands.cmdMoveCombatUnit : target.kind === "city" ? commands.cmdAttackCity : commands.cmdAttackCombatUnit;
    await act(getActingPlayer(realPlayer), session.tx, session.tz, aimed.tx, aimed.tz);
}
