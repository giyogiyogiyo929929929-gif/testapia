// Bot同士の試合を1つ、模擬環境で最後まで動かして、結果をJSONで書き出す。sim_bots.mjs から使う。
// 引数: スクリプトの場所 シード 国の数 マップの幅 最大ターン 出力ファイル
import fs from "node:fs";
import { E, load, flush } from "./mock_minecraft.mjs";

const [dir, seedArg, civsArg, widthArg, maxTurnArg, out] = process.argv.slice(2);
const seed = Number(seedArg);
const width = Number(widthArg);
const maxTurn = Number(maxTurnArg);

// 同じシードなら同じ試合になるように、乱数を置き換える。
let r = seed * 7919 + 17;
Math.random = () => {
    r = (r + 0x6d2b79f5) | 0;
    let t = Math.imul(r ^ (r >>> 15), 1 | r);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ゲームは、処理の失敗を警告として出して続ける。それを数えて、結果に残す。
const errors = [];
console.warn = console.error = (...x) => errors.push(x.join(" ").slice(0, 300));
console.log = () => {};

const { mc, state, turns, civs, bots, prod, L } = await load(dir);
const mapGen = await L("mapGen.js");
const progression = await L("progression.js");
await L("main.js");

// 全体へのお知らせを、ターン数といっしょに残す。
const events = [];
const observer = new mc.Player("observer", "Observer");
observer.sendMessage = (m) => {
    const text = (typeof m === "string" ? m : JSON.stringify(m)).replace(/§./g, "");
    if (/勝利|時間切れ|宣戦布告し|講和|占領し|崩壊しました|強制解散|命中しました|\[Space\]/.test(text)) events.push([state.getTurnState().turnNumber, text.slice(0, 160)]);
};
mc.world.sendMessage = observer.sendMessage;
E.players = [observer];

const config = { originX: 0, originZ: 0, ySurface: 0, width, height: width };
state.setMapConfig({ ...config, tileSize: 5 });
const tiles = {};
await mapGen.generateMap(
    mc.world.getDimension("overworld"),
    { ...config, seed: seed * 1234567, useTickingArea: false, genSettings: state.getMapGenSettings() },
    (x, z, type, resource, foodYield, productionYield) => {
        tiles[`${x},${z}`] = { type, ownerId: null, ownerName: null, resource: resource ?? null, foodYield, productionYield, city: null, isChopped: false };
    },
);
state.setTiles(tiles);

const ids = Array.from({ length: Number(civsArg) }, (_, i) => civs.addVirtualCiv(observer, `Bot${i + 1}`, { isBot: true }).id);
state.setTurnState({ ...state.getTurnState(), playerOrder: ids.slice(), started: false, currentIndex: 0, turnNumber: 1 });

// ターンが変わるたびに、国ごとの様子を残す。
const turnsLog = [];
let lastTurn = 0;
function record() {
    const turn = state.getTurnState();
    if (!turn.started || turn.turnNumber === lastTurn) return;
    lastTurn = turn.turnNumber;
    const all = state.getTiles();
    const byCiv = {};
    for (const id of ids) {
        const handle = civs.getCivStorageHandle(id);
        byCiv[id] = {
            cities: 0, population: 0, housing: 0, idleCities: 0, tiles: 0, units: {}, buildings: {}, score: 0,
            gold: handle.getDynamicProperty("strategic_gold") ?? 0,
            technologies: progression.getProgressState(handle, "technology").completed.length,
            civics: progression.getProgressState(handle, "civic").completed.length,
        };
    }
    for (const key in all) {
        const { ownerId, city, combatUnit } = all[key];
        const unitOwner = byCiv[combatUnit?.ownerId];
        if (unitOwner) unitOwner.units[combatUnit.id] = (unitOwner.units[combatUnit.id] ?? 0) + 1;
        const c = byCiv[ownerId];
        if (!c) continue;
        c.tiles++;
        if (!city) continue;
        c.cities++;
        if (city.isCapital && !c.capital) c.capital = key; // 場所による有利・不利を調べるため
        c.population += city.population;
        c.housing += city.housing;
        if (!city.production && !city.districtConstruction) c.idleCities++;
        for (const id in prod.PRODUCTION_DEFS) if (prod.PRODUCTION_DEFS[id].category === "building" && city[id]) c.buildings[id] = (c.buildings[id] ?? 0) + 1;
    }
    for (const s of turns.getCivScores(all)) byCiv[s.id].score = s.score;
    turnsLog.push({ turn: lastTurn, civs: byCiv });
}

bots.startGameAuto();
record();
const steps = { count: 0, totalMs: 0, maxMs: 0 };
while (E.timeouts.length && state.getTurnState().started && lastTurn < maxTurn) {
    const t = performance.now();
    E.timeouts.shift()();
    const ms = performance.now() - t;
    steps.count++;
    steps.totalMs += ms;
    steps.maxMs = Math.max(steps.maxMs, ms);
    flush();
    mc.system.currentTick += 30;
    record();
}
fs.writeFileSync(out, JSON.stringify({ seed, ids, finished: !state.getTurnState().started, lastTurn, events, errorCount: errors.length, errors: errors.slice(0, 5), steps, turns: turnsLog }));
process.exit(0);
