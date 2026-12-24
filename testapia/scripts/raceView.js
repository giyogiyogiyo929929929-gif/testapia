// raceView.js
// 勝利レース(§18)。どの国が、どの勝ち方にどこまで近いかを、1国1行で並べて見せる。見るだけの画面。
//
// 💡 数字はすべて turns.js の getVictoryRace(勝敗の判定と同じ計算)から取る。ここに勝利条件の式を書かないこと。
// 💡 専用の画面(リソースパックの ui/race_server_form.json)を使う。

import { getPlayerLang, localize, tr } from "./i18n.js";
import { GridFormData } from "./gridFormData.js";
import { getPlayerColor, getVictoryRace } from "./turns.js";
import { getRelation } from "./diplomacy.js";
import { getRealPlayer } from "./civs.js";
import { fit } from "./homeMenu.js";
import { fitLines } from "./cityView.js";

const ROWS = 8;
// 1行の中での番号。リソースパック側(testapia_ui/tools/gen_race_ui.mjs)と必ずそろえること。
const PART = { strip: 0, color: 1, name: 2, barBack: 3, study: 4, people: 5, city: 6, score: 7, pips: 8, space: 9, faith: 10 };
const PARTS = 11;
const SLOTS = { headScore: 88, headSpace: 89, headFaith: 90, next: 91, back: 92 };
const SLOT_COUNT = 93;
const BAR_STEPS = 24;
const NAME_WIDTH = 63;
const NOTE_LINES = 4;
const NOTE_WIDTH = 280; // 折り返しのぶれを見込んで、実際の幅(292px)より少なく数える
const ART = "textures/ui/race/";

/** 勝利レースの画面。タイトルの合言葉を server_form.json が見つけて差し替える。 */
class RaceFormData extends GridFormData {
    constructor() {
        super("§r§a§c§e§r", SLOT_COUNT);
    }
}

function drawCiv(form, first, civ, race, me, topScore) {
    const put = (part, text) => form.setSlot(first + part, text);
    const art = (part, texture) => form.setSlot(first + part, "", null, texture);
    const mine = civ.id === me;
    if (mine) art(PART.strip, `${ART}strip`);
    art(PART.color, `textures/ui/monitor/owner_${getPlayerColor(civ.id)}`);
    put(PART.name, `${mine ? "§b" : civ.alive ? "§f" : "§8"}${fit(civ.name, NAME_WIDTH)}`);
    if (!civ.alive) {
        put(PART.score, "§8-");
        return;
    }
    // 💡 棒は、右端が「全部」、その上に「都市と人口」、いちばん上に「都市」を重ねて、3色に分かれて見せる。
    const steps = (points) => (points > 0 && topScore > 0 ? Math.max(1, Math.round((points / topScore) * BAR_STEPS)) : 0);
    const layers = [[PART.study, "study", civ.score], [PART.people, "people", civ.cityPoints + civ.populationPoints], [PART.city, "city", civ.cityPoints]];
    art(PART.barBack, `${ART}bar_back`);
    for (const [part, name, points] of layers) if (steps(points) > 0) art(part, `${ART}bar_${name}_${steps(points)}`);
    put(PART.score, `${civ.rank === 1 ? "§e" : "§f"}${civ.score}`);

    const alarm = mine ? "§a" : "§c";
    if (civ.space.turnsLeft !== null) put(PART.space, tr(`${alarm}あと${civ.space.turnsLeft}`, `${alarm}${civ.space.turnsLeft} left`));
    else art(PART.pips, `${ART}pips_${civ.space.stage}${civ.space.working ? "w" : ""}`);

    if (race.hold?.id === civ.id) put(PART.faith, tr(`${alarm}あと${race.hold.turnsLeft}`, `${alarm}${race.hold.turnsLeft} left`));
    else if (!civ.founded) put(PART.faith, "§8-");
    else put(PART.faith, tr(`${isFaithClose(civ, race) ? "§e" : "§f"}${civ.followers}/${race.aliveCount}国`, `${isFaithClose(civ, race) ? "§e" : "§f"}${civ.followers}/${race.aliveCount}`));
}

/** あと1国に広まれば宗教勝利の条件を満たすか。2国だけの試合では、自分の国に広めただけでそうなるので数えない。 */
const isFaithClose = (civ, race) => race.aliveCount >= 3 && civ.followers === race.aliveCount - 1;

/** 1行に収まるように切った国名。上の一覧に出る名前と同じ。 */
const short = (civ) => fit(civ?.name ?? "?", NAME_WIDTH);

/** 下の文章。負けにつながる物を先に出し、入らない分は出さない。 */
function raceNotes(player, race) {
    const lines = [];
    const me = race.civs.find((c) => c.id === player.id && c.alive);
    for (const c of race.civs.filter((x) => x.space.turnsLeft !== null).sort((x, y) => x.space.turnsLeft - y.space.turnsLeft)) {
        const { turnsLeft, cityName, cityKey } = c.space;
        const place = `(${cityKey.replace(",", ", ")})`;
        lines.push(c === me
            ? tr(`§aあなたの宇宙船は、あと${turnsLeft}ターンで到着。${cityName}を守れば勝ち`, `§aYour ship arrives in ${turnsLeft}. Hold ${cityName} to win`)
            : tr(`§c${short(c)}の宇宙船があと${turnsLeft}ターンで到着。${place}の占領で止まる`, `§c${short(c)}'s ship lands in ${turnsLeft}. Capture ${place}`));
    }
    if (race.hold) {
        const holder = race.civs.find((c) => c.id === race.hold.id);
        const n = race.hold.turnsLeft;
        lines.push(holder === me
            ? tr(`§aあなたの宗教が全ての国に広まった。あと${n}ターン保てば勝ち`, `§aYour religion is everywhere. Hold for ${n} turns`)
            : tr(`§c${short(holder)}の宗教が全ての国に広まった。あと${n}ターンで勝つ`, `§c${short(holder)}'s religion is everywhere: ${n} left`));
    }
    for (const c of race.civs) {
        if (c.alive && race.hold?.id !== c.id && isFaithClose(c, race)) lines.push(tr(`§e${short(c)}の宗教は、あと1国で全ての国に広まる`, `§e${short(c)}'s religion needs one more civ`));
    }
    const line = me && scoreNote(me, race);
    if (line) lines.push(line);
    if (race.allianceAllowed && me) {
        const others = race.civs.filter((c) => c.alive && c !== me);
        const allies = others.filter((c) => getRelation(player, c.id) === "alliance").length;
        lines.push(tr(`§7残った国が全て互いに同盟しても勝ち(同盟中 ${allies}/${others.length})`, `§7All remaining civs allied also wins (${allies}/${others.length})`));
    }
    lines.push(tr(`§7残っている国 ${race.aliveCount}/${race.civs.length}(最後の1国になれば勝ち)`, `§7Civs left: ${race.aliveCount}/${race.civs.length} (last one wins)`));
    return lines;
}

/** 得点の差。時間切れの無い試合では、得点で勝敗が決まらないことを伝える。 */
function scoreNote(me, race) {
    if (!race.turnLimit) return tr("§7ターン数の上限がないので、得点では勝敗が決まらない", "§7No turn limit: score does not decide the win");
    const alive = race.civs.filter((c) => c.alive);
    const top = alive.filter((c) => c.rank === 1);
    if (me.rank > 1) {
        const gap = top[0].score - me.score;
        return tr(`§e1位の${short(top[0])}まであと${gap}点(都市5点 人口2点 研究3点)`, `§e${gap} behind ${short(top[0])} (city 5, pop 2, tech 3)`);
    }
    if (top.length > 1) return tr(`§e得点は${top.length}国が同点で1位`, `§e${top.length} civs are tied for first`);
    const next = alive.find((c) => c !== me);
    return next ? tr(`§a得点は1位。2位の${short(next)}とは${me.score - next.score}点差`, `§aYou lead ${short(next)} by ${me.score - next.score} points`) : null;
}

/**
 * 勝利レースの画面を開く。
 * @returns {Promise<"homeback"|undefined>} homeback=メインメニューに戻る、undefined=閉じた
 */
export async function openRaceView(player) {
    const realPlayer = getRealPlayer(player);
    const lang = getPlayerLang(realPlayer);
    let page = 0;
    while (true) {
        const race = getVictoryRace();
        if (!race) return "homeback";
        const pages = Math.ceil(race.civs.length / ROWS);
        page %= pages;
        const count = race.turnLimit ? `${race.turnNumber}/${race.turnLimit}` : `${race.turnNumber}`;
        const left = Math.max(0, race.turnLimit - race.turnNumber + 1);
        const heading = tr(`§f勝利レース  ターン ${count}${race.turnLimit ? ` §7(残り${left})` : ""}`, `§fVictory race  Turn ${count}${race.turnLimit ? ` §7(${left} left)` : ""}`);
        const legend = tr("§7得点の色: §6都市 §a人口 §d研究と制度", "§7Score colors: §6cities §apopulation §dtech & civics");
        const form = new RaceFormData().title(`${localize(heading, lang)}\n${localize(legend, lang)}`).body(fitLines(raceNotes(player, race), lang, NOTE_LINES, NOTE_WIDTH));
        form.setSlot(SLOTS.headScore, race.turnLimit ? tr("§7得点(時間切れのときの勝ち)", "§7Score (time victory)") : tr("§7得点(参考)", "§7Score (for reference)"));
        form.setSlot(SLOTS.headSpace, tr("§7宇宙", "§7Space"));
        form.setSlot(SLOTS.headFaith, tr("§7宗教", "§7Religion"));
        const topScore = Math.max(0, ...race.civs.map((c) => c.score));
        race.civs.slice(page * ROWS, (page + 1) * ROWS).forEach((civ, i) => drawCiv(form, i * PARTS, civ, race, player.id, topScore));
        if (pages > 1) form.setSlot(SLOTS.next, tr("次へ", "Next"));
        form.setSlot(SLOTS.back, tr("戻る", "Back"));

        const res = await form.show(realPlayer);
        if (res.canceled || res.selection === undefined) return undefined;
        if (res.selection === SLOTS.back) return "homeback";
        if (res.selection === SLOTS.next) page++;
    }
}
