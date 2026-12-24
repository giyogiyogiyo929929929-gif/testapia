// Bot同士の試合をたくさん動かして、ゲームバランスのまとめを出す。
// 使い方: node tools/sim_bots.mjs [--civs 4] [--matches 20] [--seed 1] [--width 16] [--max-turn 130]
//                                 [--parallel 数] [--dir スクリプトの場所] [--out 結果を置く場所]
// 前の版と比べるときは、前の版のスクリプトを別の場所に取り出し、同じ --seed で --dir だけ変えて2回動かす。
// 1試合ごとの細かい記録は、--out(省略すると一時フォルダ)にJSONで残る。
// Bot同士の結果なので、人間同士の試合でも同じになるとは限らない。
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { DEFAULT_SCRIPTS } from "./mock_minecraft.mjs";

const run = promisify(execFile);
const MATCH = fileURLToPath(new URL("./sim_match.mjs", import.meta.url));
const text = (value) => ({ type: "string", default: value });
const { values: opt } = parseArgs({
    options: {
        civs: text("4"), matches: text("20"), seed: text("1"), width: text("16"), "max-turn": text("130"),
        parallel: text(String(Math.max(1, Math.floor(os.availableParallelism() / 2)))),
        dir: text(DEFAULT_SCRIPTS), out: { type: "string" },
    },
});
const outDir = opt.out ?? fs.mkdtempSync(path.join(os.tmpdir(), "civ-tactics-sim-"));
fs.mkdirSync(outDir, { recursive: true });

const queue = Array.from({ length: Number(opt.matches) }, (_, i) => Number(opt.seed) + i);
const games = [];
let crashed = 0;
async function worker() {
    while (queue.length) {
        const seed = queue.shift();
        const file = path.join(outDir, `civs${opt.civs}_seed${seed}.json`);
        try {
            await run(process.execPath, [MATCH, opt.dir, seed, opt.civs, opt.width, opt["max-turn"], file].map(String), { timeout: 240000 });
            games.push(JSON.parse(fs.readFileSync(file, "utf8")));
        } catch (e) {
            crashed++;
            console.log(`シード${seed}: 途中で止まった: ${String(e.stderr || e.message).split("\n").slice(0, 5).join(" | ")}`);
        }
    }
}
await Promise.all(Array.from({ length: Number(opt.parallel) }, worker));

// ---- まとめ

const sum = (list) => list.reduce((a, b) => a + b, 0);
const average = (list) => (list.length ? sum(list) / list.length : NaN);
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const percent = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-");

/** 試合の終わり方と、勝った国の番号。 */
function getResult(game) {
    const message = game.events.filter(([, m]) => m.startsWith("***") && /勝利|終了！|時間切れ/.test(m)).at(-1)?.[1] ?? "";
    const kind = !game.finished ? "終わらず"
        : /ソロ勝利/.test(message) ? "征服"
        : /科学勝利、/.test(message) ? "科学"
        : /宗教勝利/.test(message) ? "宗教"
        : /同盟勝利/.test(message) ? "同盟"
        : "時間切れ";
    let winners = game.ids.filter((_, i) => new RegExp(`Bot${i + 1}(?!\\d)`).test(message));
    if (!winners.length) {
        const last = game.turns.at(-1).civs;
        const best = Math.max(...game.ids.map((id) => last[id].score));
        winners = game.ids.filter((id) => last[id].score === best);
    }
    return { kind, winners };
}

const results = games.map(getResult);
const kinds = {};
for (const { kind } of results) kinds[kind] = (kinds[kind] ?? 0) + 1;
/** 指定したターンに生き残っている国の記録。 */
const civsAt = (test) => games.flatMap((g) => g.turns.filter((t) => test(t.turn)).flatMap((t) => Object.values(t.civs))).filter((c) => c.cities);

console.log(`${opt.civs}国、${games.length}試合(シード${opt.seed}から)、マップ${opt.width}×${opt.width}`);
console.log(`終わり方: ${Object.entries(kinds).map(([k, n]) => `${k}${n}`).join("、")}。終わったターンの中央値: ${median(games.map((g) => g.lastTurn))}`);
for (const turn of [30, 50, 70]) {
    const alive = games.map((g, i) => ({ row: g.turns.find((t) => t.turn === turn), g, i })).filter((x) => x.row);
    const kept = alive.filter(({ row, g, i }) => {
        const best = Math.max(...g.ids.map((id) => row.civs[id].score));
        return results[i].winners.includes(g.ids.find((id) => row.civs[id].score === best));
    });
    const civs = civsAt((t) => t === turn);
    console.log(`${turn}ターン目: 首位の国が最後に勝った ${percent(kept.length, alive.length)}、1国の都市 ${average(civs.map((c) => c.cities)).toFixed(1)}、1都市の人口 ${(sum(civs.map((c) => c.population)) / sum(civs.map((c) => c.cities))).toFixed(1)}`);
}
const late = civsAt((t) => t >= 50);
const gaps = games.map((g) => Object.values(g.turns.at(-1).civs).map((c) => c.score).sort((a, b) => b - a)).map((s) => s[0] - (s[1] ?? 0));
const captures = (from) => average(games.map((g) => g.events.filter(([t, m]) => t >= from && /^\[Capture\].*占領し/.test(m)).length)).toFixed(1);
console.log(`50ターン目以降に何も作っていない都市: ${percent(sum(late.map((c) => c.idleCities)), sum(late.map((c) => c.cities)))}`);
console.log(`最後の1位と2位の得点差(中央値): ${median(gaps)}。占領: 1試合${captures(0)}回、うち70ターン目以降${captures(70)}回`);
console.log(`Botの1手番の計算: 平均${(sum(games.map((g) => g.steps.totalMs)) / sum(games.map((g) => g.steps.count))).toFixed(1)}ミリ秒、最大${Math.max(...games.map((g) => g.steps.maxMs)).toFixed(0)}ミリ秒`);
const errorCount = sum(games.map((g) => g.errorCount));
console.log(`エラー: ${errorCount}件、途中で止まった試合: ${crashed}件`);
for (const m of new Set(games.flatMap((g) => g.errors))) console.log(`  ${m}`);
console.log(`細かい記録: ${outDir}`);
process.exit(errorCount || crashed ? 1 : 0);
