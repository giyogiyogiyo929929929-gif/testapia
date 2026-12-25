// ゲームのルールのテスト。直接は動かさず、node tools/run_tests.mjs から使う。
// テストを足すときは、下の tests に「名前と関数」を1つ足す。1件ずつ別のプロセスで動くので、ほかのテストの影響は受けない。
import { E, load, flush } from "./mock_minecraft.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";

const [dir, name] = process.argv.slice(2);
const g = await load(dir);
const { mc, state, commands: C, turns: T, dip: D, civs, bots: B, prod: P, fac: F } = g;

// ---- 準備のための関数

const W = 12;
const H = 12;
const mk = (id) => new mc.Player(id, id.toUpperCase());

/** 指定したプレイヤーだけがオンラインの状態にする。 */
const online = (...ps) => {
    E.players = ps;
    mc.system.currentTick += 100;
};

/** プレイヤーをマス(x, z)の上に立たせる。 */
const at = (p, x, z) => {
    p.location = { x: x * 5 + 2, y: 1, z: z * 5 + 2 };
};

/** 全部のマスが草原(食料3、生産力3)のマップを作る。 */
function map() {
    state.setMapConfig({ originX: 0, originZ: 0, ySurface: 0, width: W, height: H, tileSize: 5 });
    const t = {};
    for (let x = 0; x < W; x++)
        for (let z = 0; z < H; z++)
            t[`${x},${z}`] = {
                type: "grassland",
                ownerId: null,
                ownerName: null,
                resource: null,
                foodYield: 3,
                productionYield: 3,
                city: null,
                isChopped: false,
            };
    state.setTiles(t);
}

/** マップを作り、指定したプレイヤーで試合を始める。 */
function start(ps) {
    map();
    online(...ps);
    state.setTurnState({ turnNumber: 1, playerOrder: ps.map((p) => p.id), currentIndex: 0, started: false });
    assert.ok(T.startGame().ok);
}

const tl = (x, z) => state.getTile(x, z);
const save = () => state.setTiles(state.getTiles());

/** 手番や開拓権に関係なく、マス(x, z)に都市を建てる。近すぎて断られたときは、近くの都市を一時的に隠して建てる。 */
const settle = (p, x, z) => {
    const before = state.getTurnState();
    const index = before.currentIndex;
    before.currentIndex = before.playerOrder.indexOf(p.id);
    before.playerRights ??= {};
    if ((before.playerRights[p.id] ?? 0) < 1) before.playerRights[p.id] = 1;
    state.setTurnState(before);
    at(p, x, z);
    C.cmdSettle(p);
    if (!tl(x, z).city) {
        const all = state.getTiles();
        const hidden = [];
        for (const k in all) {
            const [cx, cz] = k.split(",").map(Number);
            if (!all[k].city || all[k].ownerId == null || Math.max(Math.abs(cx - x), Math.abs(cz - z)) >= 4) continue;
            hidden.push([k, all[k].city]);
            all[k].city = null;
        }
        C.cmdSettle(p);
        for (const [k, city] of hidden) state.getTiles()[k].city = city;
        save();
    }
    const after = state.getTurnState();
    after.currentIndex = index;
    state.setTurnState(after);
    assert.ok(tl(x, z).city, "city founded");
};

/** 戦闘ユニットのデータを作る。oで一部の値を変えられる。 */
const unit = (p, o = {}) => ({
    id: "warrior",
    label: "W",
    hp: 100,
    maxHp: 100,
    combatStrength: 20,
    movement: 2,
    movementRemaining: 2,
    attackRange: 1,
    domain: "land",
    unitClass: "melee",
    ownerId: p.id,
    ownerName: p.name,
    ...o,
});
const pg = await g.L("progression.js");
const tech = (p, ...ids) => {
    pg.getProgressState(p, "technology").completed.push(...ids);
};
const a = mk("aa"),
    b = mk("bb"),
    c = mk("cc");
// ---- テスト

const tests = {
    "01 turn start with a city finishes"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        T.endTurn(a);
        T.endTurn(b);
        assert.ok((a.getDynamicProperty("strategic_gold") ?? 0) > 0);
        assert.ok(
            a.sent.some((s) => s.includes("Turn Report") || s.includes("ターン報告")),
            "report sent",
        );
    },
    "02 city starving to death does not break the turn"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(a, 6, 2);
        settle(b, 9, 9);
        const t = tl(6, 2);
        Object.assign(t.city, { population: 1, starvationTurns: 2, foodStorage: -500 });
        save();
        T.endTurn(a);
        T.endTurn(b);
        assert.equal(tl(6, 2).city, null);
        assert.ok(
            a.sent.some((s) => s.includes("ターン報告")),
            "report sent",
        );
    },
    "03 slash command runs world changes outside the restricted callback"() {
        const reg = {};
        for (const f of E.subs["sysbefore.startup"] ?? [])
            f({
                customCommandRegistry: {
                    registerEnum() {},
                    registerCommand: (d, cb) => {
                        reg[d.name] = cb;
                    },
                },
            });
        if (!Object.keys(reg).length) {
            C.registerCustomCommands();
            for (const f of E.subs["sysbefore.startup"] ?? [])
                f({
                    customCommandRegistry: {
                        registerEnum() {},
                        registerCommand: (d, cb) => {
                            reg[d.name] = cb;
                        },
                    },
                });
        }
        start([a, b]);
        at(a, 2, 2);
        E.queue.length = 0;
        E.restricted = true;
        let r;
        try {
            r = reg["civ:settle"]({ sourceEntity: a });
        } finally {
            E.restricted = false;
        }
        assert.equal(r.status, 0);
        flush();
        assert.ok(tl(2, 2).city);
        assert.ok(
            [...E.chat, ...a.sent].some((s) => s.includes("創設")),
            "announcement reached",
        );
    },
    "04 claiming keeps units on the tile"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        tl(2, 2).city.population = 5;
        tl(3, 2).combatUnit = unit(a);
        tl(3, 2).religiousUnit = { id: "missionary", ownerId: a.id };
        save();
        at(a, 3, 2);
        C.cmdClaim(a);
        assert.equal(tl(3, 2).ownerId, a.id);
        assert.equal(tl(3, 2).combatUnit?.ownerId, a.id);
        assert.equal(tl(3, 2).religiousUnit?.id, "missionary");
        assert.equal(tl(3, 2).belongsToCityKey, "2,2");
    },
    "05 capturing a city does not take a neighbouring city"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        tl(2, 2).city.population = 9;
        at(a, 3, 2);
        C.cmdClaim(a);
        at(a, 2, 3);
        C.cmdClaim(a);
        settle(a, 3, 2);
        D.declareWar(b, a);
        tl(2, 2).city.hp = 0;
        tl(2, 2).combatUnit = unit(b);
        save();
        T.endTurn(a);
        tl(2, 2).city.hp = 0;
        const r = C.cmdCaptureCity(b, 2, 2);
        assert.ok(r.ok);
        assert.equal(tl(2, 2).ownerId, b.id);
        assert.equal(tl(3, 2).ownerId, a.id);
        assert.equal(tl(2, 3).ownerId, b.id, "plain territory still moves");
    },
    "05b old saves: capture skips cities that still carry a parent key"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        settle(a, 3, 2);
        tl(3, 2).belongsToCityKey = "2,2";
        D.declareWar(b, a);
        tl(2, 2).combatUnit = unit(b);
        save();
        T.endTurn(a);
        assert.ok(C.cmdCaptureCity(b, 2, 2).ok);
        assert.equal(tl(3, 2).ownerId, a.id);
    },
    "06 victory while an eliminated player is offline"() {
        start([a, b, c]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        settle(c, 9, 2);
        g.turns.destroyCity(state.getTiles(), "9,2", state.getMapConfig(), null);
        g.turns.destroyCity(state.getTiles(), "9,9", state.getMapConfig(), null);
        save();
        online(a, b);
        for (const f of E.subs["after.playerLeave"] ?? []) f({ playerId: "cc", playerName: "CC" });
        assert.equal(T.checkAndAnnounceVictory(), true);
        assert.equal(a.getDynamicProperty("civ:victoryPoints"), 1);
    },
    "06b still waits for someone who never founded a capital"() {
        start([a, b, c]);
        settle(a, 2, 2);
        assert.equal(T.checkAndAnnounceVictory(), false);
        online(a, b);
        for (const f of E.subs["after.playerLeave"] ?? []) f({ playerId: "cc", playerName: "CC" });
        assert.equal(T.checkAndAnnounceVictory(), false);
    },
    "07 failed rush-buy gives no free production"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        for (let x = 1; x <= 3; x++) for (let z = 1; z <= 3; z++) tl(x, z).combatUnit = unit(a);
        const city = tl(2, 2).city;
        city.production = { id: "warrior", progress: 3, cost: P.PRODUCTION_DEFS.warrior.cost };
        city.productionCarry = 2;
        a.setDynamicProperty("strategic_gold", 9999);
        save();
        at(a, 2, 2);
        const r = C.cmdRushBuyProduction(a);
        assert.equal(r.ok, false);
        const n = tl(2, 2).city;
        assert.equal((n.production?.progress ?? 0) + (n.productionCarry ?? 0), 5);
        assert.equal(a.getDynamicProperty("strategic_gold"), 9999);
    },
    "07b successful rush-buy still works"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const city = tl(2, 2).city;
        city.production = { id: "warrior", progress: 3, cost: P.PRODUCTION_DEFS.warrior.cost };
        a.setDynamicProperty("strategic_gold", 9999);
        save();
        at(a, 2, 2);
        assert.ok(C.cmdRushBuyProduction(a).ok);
        assert.equal(tl(2, 2).combatUnit?.ownerId, a.id);
        assert.ok(a.getDynamicProperty("strategic_gold") < 9999);
    },
    "09 new land unit is not placed on water, mountains or closed territory"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const t = state.getTiles();
        for (const k of ["1,1", "2,1", "3,1"]) t[k].type = "sea";
        t["1,2"].type = "mountainRange";
        t["3,2"].ownerId = b.id;
        tl(2, 2).combatUnit = unit(a);
        const city = tl(2, 2).city;
        city.production = { id: "warrior", progress: 0, cost: 1 };
        const r = P.tickProduction(city, 5, { cityKey: "2,2", tiles: t, isAllied: () => false, player: a });
        assert.ok(r.done && !r.cancelled);
        for (const k of ["1,1", "2,1", "3,1", "1,2", "3,2"]) assert.ok(!t[k].combatUnit, k);
        assert.ok(["1,3", "2,3", "3,3"].some((k) => t[k].combatUnit));
    },
    "10 old pact proposal cannot be accepted after war starts"() {
        start([a, b]);
        assert.ok(D.sendRequest(a, b, "pact").ok);
        const q = D.getRequestsFor(b)[0];
        D.declareWar(a, b);
        D.acceptRequest(b, a, q.id);
        assert.equal(D.isAtWar("aa", "bb"), true);
        assert.equal(D.hasDiplomaticAgreement("aa", "bb"), false);
        assert.equal(D.hasDiplomaticAgreement("bb", "aa"), false);
    },
    "10b leftover peace proposal cannot end a later war"() {
        start([a, b]);
        D.declareWar(a, b);
        D.sendRequest(a, b, "peace");
        D.sendRequest(b, a, "peace");
        D.acceptRequest(b, a, D.getRequestsFor(b)[0].id);
        assert.equal(D.isAtWar("aa", "bb"), false);
        assert.equal(D.declareWar(a, b).ok, false, "truce");
        state.getTurnState().turnNumber += 10;
        assert.ok(D.declareWar(a, b).ok);
        for (const r of D.getRequestsFor(a)) D.acceptRequest(a, b, r.id);
        assert.equal(D.isAtWar("aa", "bb"), true);
    },
    "10c normal pact, alliance and peace still work"() {
        start([a, b]);
        D.sendRequest(a, b, "pact");
        assert.ok(D.acceptRequest(b, a, D.getRequestsFor(b)[0].id).ok);
        assert.equal(D.getRelation(a, "bb"), "pact");
        D.sendRequest(b, a, "alliance");
        assert.ok(D.acceptRequest(a, b, D.getRequestsFor(a)[0].id).ok);
        assert.equal(D.getRelation(b, "aa"), "alliance");
        D.declareWar(a, b);
        D.sendRequest(b, a, "peace");
        assert.ok(D.acceptRequest(a, b, D.getRequestsFor(a)[0].id).ok);
        assert.equal(D.getRelation(a, "bb"), "none");
    },
    "11 accepting while the proposer is offline changes nothing"() {
        start([a, b]);
        D.declareWar(a, b);
        D.sendRequest(a, b, "peace");
        const q = D.getRequestsFor(b)[0];
        D.acceptRequest(b, { id: "aa", name: "AA" }, q.id);
        assert.equal(D.getRelation(b, "aa"), D.getRelation(a, "bb"));
        assert.equal(D.getRequestsFor(b).length, 1, "proposal kept");
        assert.ok(D.acceptRequest(b, a, q.id).ok);
        assert.equal(D.getRelation(a, "bb"), "none");
    },
    "12 land of a destroyed city can be used by the next city"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(a, 5, 2);
        settle(b, 9, 9);
        const t = state.getTiles();
        Object.assign(t["4,2"], { ownerId: a.id, ownerName: "AA", belongsToCityKey: "2,2", underDistrictConstruction: true });
        t["2,2"].city.districtConstruction = { id: "campus", progress: 0, cost: 10, tileKey: "4,2" };
        T.destroyCity(t, "2,2", state.getMapConfig(), null);
        state.setTiles(t);
        assert.equal(tl(4, 2).ownerId, a.id);
        assert.equal(g.adj.resolveOwningCityKey(4, 2, tl(4, 2), a.id, state.getTiles()), "5,2");
        tech(a, "mining");
        tl(5, 2).city.workers = 1;
        tl(5, 2).city.workerUnits = [{ actionsRemaining: 3 }, 3];
        at(a, 4, 2);
        assert.equal(F.canInstallFacility(tl(4, 2), "quarry", a.id, a).ok, true);
    },
    "12b old saves: stale city key is ignored"() {
        start([a, b]);
        settle(a, 5, 2);
        const t = state.getTiles();
        Object.assign(t["4,2"], { ownerId: a.id, belongsToCityKey: "2,2" });
        assert.equal(g.adj.resolveOwningCityKey(4, 2, t["4,2"], a.id, t), "5,2");
    },
    async "13 leaving during a test civ turn skips it"() {
        await g.L("main.js");
        map();
        online(a, b);
        const v = civs.addVirtualCiv(a, "T");
        state.setTurnState({ turnNumber: 1, playerOrder: [v.id, b.id], currentIndex: 0, started: false });
        T.startGame();
        assert.equal(state.getTurnState().currentIndex, 0);
        online(b);
        for (const f of E.subs["after.playerLeave"] ?? []) f({ playerId: "aa", playerName: "AA" });
        flush();
        assert.equal(state.getTurnState().playerOrder[state.getTurnState().currentIndex], b.id);
    },
    "14 wall cannot be repaired right after an attack, but can later"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const city = tl(2, 2).city;
        city.wall = true;
        city.wallHp = 100;
        T.endTurn(a);
        g.combat.resolveCityAttack(unit(b, { combatStrength: 40 }), city, 20);
        assert.ok(city.wallHp < 100);
        save();
        T.endTurn(b);
        tl(2, 2).city.wallHp = 5;
        P.addWorkers?.(tl(2, 2).city, 2);
        save();
        assert.equal(C.cmdRepairWall(a, 2, 2).ok, false, "blocked on the next turn");
        T.endTurn(a);
        T.endTurn(b);
        assert.equal(C.cmdRepairWall(a, 2, 2).ok, true, "allowed one quiet round later");
    },
    "15 bot declaring war is announced"() {
        map();
        online(a);
        const v = civs.addVirtualCiv(a, "Botto", { isBot: true });
        state.setTurnState({ turnNumber: 1, playerOrder: [a.id, v.id], currentIndex: 0, started: false });
        T.startGame();
        settle(a, 2, 2);
        const t = state.getTiles();
        Object.assign(t["6,6"], { ownerId: v.id, ownerName: "Botto", city: { ...structuredClone(t["2,2"].city), name: "X" } });
        for (const k of ["6,5", "6,7", "5,6", "7,6"])
            (Object.assign(t[k], { ownerId: v.id, ownerName: "Botto", belongsToCityKey: "6,6" }),
                (t[k].combatUnit = unit({ id: v.id, name: "Botto" }, { combatStrength: 90 })));
        state.setTiles(t);
        const s = state.getTurnState();
        s.turnNumber = 50;
        s.currentIndex = 1;
        state.setTurnState(s);
        E.chat.length = 0;
        if (process.env.DBG) {
            const tt = state.getTiles();
            console.log(
                "own",
                Object.entries(tt)
                    .filter(([k, x]) => x.ownerId)
                    .map(([k, x]) => k + ":" + x.ownerId)
                    .join(" "),
                "units",
                Object.entries(tt)
                    .filter(([k, x]) => x.combatUnit)
                    .map(([k, x]) => k + ":" + x.combatUnit.combatStrength)
                    .join(" "),
                "rel",
                D.getRelation(civs.getCivStorageHandle(v.id), "aa"),
                "turn",
                state.getTurnState().turnNumber,
            );
        }
        B.runBotTurn(v.id);
        assert.equal(D.isAtWar(v.id, "aa"), true, "war declared");
        assert.ok(
            [...E.chat, ...a.sent].some((m) => m.includes("宣戦布告しました")),
            "announced",
        );
    },
    "20 bot power counts own units anywhere and never enemy units"() {
        map();
        online(a);
        const v = civs.addVirtualCiv(a, "Botto", { isBot: true });
        state.setTurnState({ turnNumber: 1, playerOrder: [a.id, v.id], currentIndex: 0, started: false });
        T.startGame();
        settle(a, 2, 2);
        const t = state.getTiles();
        Object.assign(t["6,6"], { ownerId: v.id, ownerName: "Botto", city: { ...structuredClone(t["2,2"].city), name: "X" } });
        for (const k of ["8,8", "8,9", "9,8"]) t[k].combatUnit = unit({ id: v.id, name: "Botto" }, { combatStrength: 90 });
        state.setTiles(t);
        const s = state.getTurnState();
        s.turnNumber = 50;
        s.currentIndex = 1;
        state.setTurnState(s);
        B.runBotTurn(v.id);
        assert.equal(D.isAtWar(v.id, "aa"), true);
    },
    "16 trading post connects once another city appears"() {
        start([a, b]);
        settle(a, 2, 2);
        tl(2, 2).city.tradingPost = { status: "active", routes: [] };
        save();
        settle(b, 9, 9);
        T.endTurn(a);
        T.endTurn(b);
        assert.equal(tl(2, 2).city.tradingPost.routes[0]?.targetKey, "9,9");
    },
    "17 harbor only on water"() {
        start([a, b]);
        settle(a, 2, 2);
        tech(a, "sailing");
        const t = (type) => ({ type, ownerId: a.id });
        assert.equal(F.canInstallFacility(t("grassland"), "harbor", a.id, a).ok, false);
        for (const w of ["sea", "river", "pond", "lake"]) assert.equal(F.canInstallFacility(t(w), "harbor", a.id, a).ok, true, w);
    },
    "18 bomber is not risked on an empty district"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 4, 4);
        D.declareWar(a, b);
        const t = state.getTiles();
        t["4,4"].city.antiAir = true;
        Object.assign(t["4,3"], {
            ownerId: b.id,
            ownerName: "BB",
            belongsToCityKey: "4,4",
            district: { id: "campus", label: "C" },
        });
        t["2,2"].city.airbase = {
            units: [
                {
                    id: "bomber",
                    label: "B",
                    airRole: "bomber",
                    domain: "air",
                    hp: 100,
                    maxHp: 100,
                    attackRange: 3,
                    ownerId: a.id,
                    ownerName: "AA",
                },
            ],
        };
        state.setTiles(t);
        const r = C.cmdAirPillage(a, 2, 2, 0, 4, 3);
        assert.equal(r.ok, false);
        assert.equal(tl(2, 2).city.airbase.units.length, 1);
        assert.ok(!tl(4, 4).city.antiAirUsedThisTurn);
    },
    "18b pillage of a real target works, and interception still applies"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 4, 4);
        D.declareWar(a, b);
        const t = state.getTiles();
        const bm = () => ({
            id: "bomber",
            label: "B",
            airRole: "bomber",
            domain: "air",
            hp: 100,
            maxHp: 100,
            attackRange: 3,
            ownerId: a.id,
            ownerName: "AA",
        });
        Object.assign(t["4,3"], {
            ownerId: b.id,
            ownerName: "BB",
            belongsToCityKey: "4,4",
            district: { id: "campus", label: "C" },
        });
        t["4,4"].city.library = true;
        t["2,2"].city.airbase = { units: [bm(), bm()] };
        state.setTiles(t);
        assert.ok(C.cmdAirPillage(a, 2, 2, 0, 4, 3).ok);
        assert.equal(tl(4, 4).city.library, false);
        tl(4, 3).facility = { id: "quarry", label: "Q" };
        tl(4, 4).city.antiAir = true;
        save();
        const r = C.cmdAirPillage(a, 2, 2, 1, 4, 3);
        assert.ok(r.intercepted);
        assert.ok(tl(4, 3).facility);
    },
    async "19 a full bot match runs without errors"() {
        await g.L("main.js");
        map();
        const t = state.getTiles();
        let i = 0;
        const ty = ["grassland", "forest", "river", "grassland", "mountain", "desert", "grassland", "sea", "grassland", "cold"];
        for (const k in t) {
            t[k].type = ty[(i * 7 + Math.floor(i / 5)) % ty.length];
            if (i % 17 === 0) t[k].resource = "iron";
            if (i % 23 === 0) t[k].resource = "horse";
            i++;
        }
        state.setTiles(t);
        online(a);
        const ids = [1, 2, 3].map((n) => civs.addVirtualCiv(a, "Bot" + n, { isBot: true }).id);
        state.setTurnState({ turnNumber: 1, playerOrder: ids, currentIndex: 0, started: false });
        const w = [];
        const cw = console.warn;
        console.warn = (...x) => w.push(x.join(" "));
        B.startGameAuto();
        let n = 0;
        const t0 = Date.now();
        while (E.timeouts.length && n < 450 && Date.now() - t0 < 20000) {
            n++;
            const f = E.timeouts.shift();
            f();
            flush();
        }
        console.warn = cw;
        const s = state.getTurnState();
        console.log(
            "    bot steps",
            n,
            "turn",
            s.turnNumber,
            "cities",
            Object.values(state.getTiles()).filter((x) => x.city).length,
            "warnings",
            w.length,
            w[0] ?? "",
        );
        assert.ok(n >= 100 || !s.started, "bots kept playing");
    },
    "N20 alliance limit in a 4-civ game, freed when an ally is eliminated"() {
        const d = mk("dd");
        start([a, b, c, d]);
        settle(a, 1, 1);
        settle(b, 9, 1);
        settle(c, 1, 9);
        settle(d, 9, 9);
        const al = (x, y) => {
            const r = D.sendRequest(x, y, "alliance");
            if (!r.ok) return r;
            const q = D.getRequestsFor(y).find((q) => q.fromId === x.id && q.type === "alliance");
            return D.acceptRequest(y, x, q.id);
        };
        assert.equal(D.getAllianceLimit(), 1);
        assert.ok(al(a, b).ok);
        assert.equal(al(a, c).ok, false);
        assert.equal(al(c, b).ok, false);
        assert.match(D.sendRequest(c, a, "alliance").message, /上限|これ以上/);
        T.checkAndAnnounceVictory();
        assert.ok(state.getTurnState().started, "no all-ally win");
        tl(9, 1).city = null;
        tl(9, 1).ownerId = null;
        save();
        assert.equal(D.getActiveAllianceCount(a), 0);
        assert.ok(al(a, c).ok, "slot freed");
        assert.equal(D.getRelation(a, "cc"), "alliance");
    },
    "N21 proposal stays when the limit blocks acceptance"() {
        const d = mk("dd");
        start([a, b, c, d]);
        settle(a, 1, 1);
        settle(b, 9, 1);
        settle(c, 1, 9);
        settle(d, 9, 9);
        assert.ok(D.sendRequest(a, b, "alliance").ok);
        assert.ok(D.sendRequest(c, b, "alliance").ok);
        const q = D.getRequestsFor(b);
        assert.ok(D.acceptRequest(b, a, q[0].id).ok);
        assert.equal(D.acceptRequest(b, c, q[1].id).ok, false);
        assert.equal(D.getRequestsFor(b).length, 1);
        assert.equal(D.getRelation(b, "cc"), "none");
    },
    "N22 an unsettled ally still uses a slot; limits by player count"() {
        const d = mk("dd");
        start([a, b, c, d]);
        settle(a, 1, 1);
        assert.ok(D.sendRequest(a, b, "alliance").ok);
        assert.ok(D.acceptRequest(b, a, D.getRequestsFor(b)[0].id).ok);
        assert.equal(D.getActiveAllianceCount(a), 1);
        const t = state.getTurnState();
        const got = [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => {
            t.playerOrder = Array.from({ length: n }, (_, i) => "p" + i);
            return D.getAllianceLimit();
        });
        assert.deepEqual(got, [1, 1, 1, 1, 2, 2, 3, 3, 4]);
    },
    "N23 truce lasts ten turns for both sides and survives a broken pact"() {
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        const t = state.getTurnState();
        t.turnNumber = 15;
        assert.ok(D.declareWar(a, b).ok);
        assert.equal(D.getTurnsSinceWarStart(b, "aa"), 0);
        t.turnNumber = 20;
        assert.ok(D.sendRequest(b, a, "peace").ok);
        assert.ok(D.acceptRequest(a, b, D.getRequestsFor(a)[0].id).ok);
        assert.equal(D.declareWar(a, b).ok, false);
        D.sendRequest(a, b, "pact");
        assert.ok(D.acceptRequest(b, a, D.getRequestsFor(b)[0].id).ok);
        assert.equal(D.declareWar(b, a).ok, false);
        assert.equal(D.getRelation(a, "bb"), "pact", "refused war keeps the pact");
        assert.ok(D.breakRelation(a, b).ok);
        t.turnNumber = 29;
        assert.equal(D.declareWar(b, a).ok, false);
        assert.equal(D.getTruceRemaining(a, "bb"), 1);
        t.turnNumber = 30;
        assert.ok(D.declareWar(b, a).ok);
        assert.equal(D.getTruceRemaining(a, "bb"), 0);
    },
    "N24 diplomacy data without the new fields still loads"() {
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        for (const [x, y] of [
            [a, "bb"],
            [b, "aa"],
        ])
            x.setDynamicProperty("civ:diplomacy", JSON.stringify({ nonAggression: [], alliances: [], wars: [y], requests: [] }));
        assert.equal(D.getTurnsSinceWarStart(a, "bb"), Infinity);
        assert.equal(D.getTruceRemaining(a, "bb"), 0);
        assert.ok(D.sendRequest(a, b, "peace").ok);
        assert.ok(D.acceptRequest(b, a, D.getRequestsFor(b)[0].id).ok);
        assert.equal(D.getTruceRemaining(b, "aa"), 10);
    },
    async "N25 religious victory only from turn 50"() {
        const R = await g.L("religion.js");
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        a.setDynamicProperty("civ:religion", undefined);
        const src = Object.keys(R);
        const f = R.foundReligion ?? R.cmdFoundReligion;
        assert.ok(f, src.join());
        f(a);
        assert.ok(R.hasFoundedReligion(a), "founded");
        for (const [x, z] of [
            [1, 1],
            [9, 9],
        ])
            R.applySacredSitePressure(tl(x, z).city, "aa");
        save();
        const t = state.getTurnState();
        t.turnNumber = 39;
        assert.equal(T.checkAndAnnounceVictory(), false);
        t.turnNumber = 49;
        assert.equal(T.checkAndAnnounceVictory(), false);
        t.turnNumber = 50;
        assert.equal(T.checkAndAnnounceVictory(), true);
        assert.equal(a.getDynamicProperty("civ:victoryPoints"), 1);
    },
    "N26 game ends after the last turn of the limit, by score"() {
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        tl(9, 9).city.population = 5;
        tl(9, 9).city.housing = 5;
        tl(1, 1).city.population = 2;
        save();
        const t = state.getTurnState();
        t.turnNumber = 100;
        T.endTurn(a);
        assert.ok(state.getTurnState().started, "last player still plays");
        a.sent.length = 0;
        E.chat.length = 0;
        T.endTurn(b);
        assert.equal(state.getTurnState().started, false);
        assert.equal(b.getDynamicProperty("civ:victoryPoints"), 1);
        assert.equal(a.getDynamicProperty("civ:victoryPoints") ?? 0, 0);
        const m = [...a.sent, ...E.chat];
        assert.ok(
            m.some((s) => s.includes("時間切れ")),
            "announced",
        );
        assert.ok(
            m.some((s) => s.includes("2位")),
            "ranking",
        );
        assert.ok(!m.some((s) => /のターン <<</.test(s)), "no turn message after the end");
    },
    "N27 ties share the win; logs off still shows the result"() {
        state.setMatchSettings({ logsEnabled: false });
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        for (const [x, z] of [
            [1, 1],
            [9, 9],
        ])
            tl(x, z).city.population = 2;
        for (const x of [1, 9]) {
            tl(x, x).foodYield = 0;
        }
        save();
        state.getTurnState().turnNumber = 100;
        T.endTurn(a);
        tl(1, 1).city.population = 2;
        tl(9, 9).city.population = 2;
        save();
        a.sent.length = 0;
        T.endTurn(b);
        assert.equal(a.getDynamicProperty("civ:victoryPoints"), 1);
        assert.equal(b.getDynamicProperty("civ:victoryPoints"), 1);
        assert.ok(a.sent.some((s) => s.includes("時間切れ")));
    },
    "N28 no limit, one player, and unsettled players"() {
        state.setMatchSettings({ turnLimit: 0 });
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        state.getTurnState().turnNumber = 500;
        T.endTurn(a);
        T.endTurn(b);
        assert.ok(state.getTurnState().started);
        assert.ok(!T.turnInfoText().includes("/"));
        state.setMatchSettings({ turnLimit: 100 });
        T.endGame("x");
        start([a]);
        settle(a, 1, 1);
        state.getTurnState().turnNumber = 100;
        T.endTurn(a);
        assert.ok(state.getTurnState().started, "solo goes on");
        assert.ok(!T.turnInfoText().includes("/"), "solo shows no limit");
        state.getTurnState().turnNumber = 99;
        E.chat.length = 0;
        a.sent.length = 0;
        T.endTurn(a);
        assert.ok(![...E.chat, ...a.sent].some((s) => s.includes("[Score]") || s.includes("/100")), "solo gets no notice");
        T.endGame("x");
        start([a, b]);
        settle(a, 1, 1);
        state.getTurnState().turnNumber = 100;
        T.endTurn(a);
        T.endTurn(b);
        assert.equal(state.getTurnState().started, false, "unsettled civ does not block");
    },
    "N29 solo victory still wins before the time limit; offline civ keeps its score"() {
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        tech(b, "mining", "pottery", "astrology", "archery");
        T.endTurn(a);
        T.endTurn(b);
        T.endTurn(a);
        assert.equal(state.getTurnState().progressCounts.bb, 4);
        E.players = [a];
        mc.system.currentTick += 100;
        const s = T.getCivScores();
        assert.equal(s[0].id, "bb");
        assert.ok(s[0].score >= 21);
    },
    "N30 turn limit notices and display"() {
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        assert.ok(T.turnInfoText().includes("1/100"));
        const run = (n) => {
            state.getTurnState().turnNumber = n;
            state.getTurnState().currentIndex = 1;
            E.chat.length = 0;
            a.sent.length = 0;
            T.endTurn(b);
            return [...E.chat, ...a.sent].filter((s) => s.includes("[Score]")).length
                ? [...E.chat, ...a.sent].find((s) => s.includes("[Score]"))
                : "";
        };
        assert.equal(run(89), "");
        assert.match(run(90), /残り10ターン/);
        assert.equal(run(91), "");
        assert.match(run(99), /最後のターン/);
    },
    "N31 a leading bot refuses peace early, accepts later"() {
        map();
        online(a);
        const [x, y] = [1, 2].map((n) => civs.addVirtualCiv(a, "B" + n, { isBot: true }).id);
        state.setTurnState({
            turnNumber: 20,
            playerOrder: [x, y],
            currentIndex: 0,
            started: true,
            foundedCapitals: { [x]: true, [y]: true },
            playerRights: {},
            playerColors: {},
        });
        const hx = civs.getCivStorageHandle(x),
            hy = civs.getCivStorageHandle(y);
        const city = (o) => ({
            name: "c",
            population: 2,
            housing: 2,
            workerUnits: [],
            foodStorage: 0,
            isCapital: true,
            hp: 200,
            production: null,
        });
        Object.assign(tl(1, 1), { ownerId: x, ownerName: "B1", city: city(), combatUnit: { ...unit(a), ownerId: x } });
        Object.assign(tl(10, 10), { ownerId: y, ownerName: "B2", city: city() });
        for (const h of [hx, hy]) h.setDynamicProperty("civ:hasFoundedCapital", true);
        save();
        assert.ok(D.declareWar(hx, hy).ok);
        assert.ok(D.sendRequest(hy, hx, "peace").ok);
        state.getTurnState().turnNumber = 25;
        B.forceEndTurnAuto;
        E.timeouts.length = 0;
        const go = () => {
            const t = state.getTurnState();
            t.currentIndex = 1;
            B.forceEndTurnAuto();
        };
        go();
        assert.equal(D.getRelation(hx, y), "war", "refused");
        assert.ok(
            D.getRequestsFor(hx).some((r) => r.type === "peace"),
            "kept",
        );
        state.getTurnState().turnNumber = 40;
        go();
        assert.notEqual(D.getRelation(hx, y), "war", "accepted later");
        assert.ok(D.getTruceRemaining(hx, y) > 0);
    },
    "N32 cannot start without a map; the reason is shown"() {
        online(a);
        const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
        state.setMatchSettings({ turnLimit: 10 });
        state.setTurnState({ turnNumber: 1, playerOrder: [a.id, y], currentIndex: 0, started: false });
        const r = B.startGameAuto();
        assert.equal(r.ok, false);
        assert.match(r.message, /マップ/);
        assert.equal(state.getTurnState().started, false);
    },
    "N33 human+bot match with a map ends after turn 10 with a ranking"() {
        map();
        online(a);
        const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
        state.setMatchSettings({ turnLimit: 10 });
        state.setTurnState({ turnNumber: 1, playerOrder: [a.id, y], currentIndex: 0, started: false });
        assert.ok(B.startGameAuto().ok);
        settle(a, 1, 1);
        const play = () => {
            for (let i = 0; i < 14 && state.getTurnState().started; i++) {
                B.endTurnAuto(a);
                flush();
                while (E.timeouts.length) {
                    for (const f of E.timeouts.splice(0)) f();
                }
            }
        };
        play();
        const m = [...E.chat, ...a.sent];
        assert.equal(state.getTurnState().started, false);
        assert.ok(m.some((s) => s.includes("時間切れ勝利")));
        assert.ok(m.some((s) => s.includes("2位")));
        assert.ok(!m.some((s) => s.includes("11/10")));
    },
    "N34 nobody has a city: ends without a winner"() {
        start([a, b]);
        state.getTurnState().turnNumber = 100;
        T.endTurn(a);
        assert.ok(state.getTurnState().started);
        T.endTurn(b);
        assert.equal(state.getTurnState().started, false);
        assert.ok([...E.chat, ...a.sent].some((s) => s.includes("勝者なし")));
        assert.equal(a.getDynamicProperty("civ:victoryPoints") ?? 0, 0);
    },
    "P1 facilities only produce on worked tiles"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        for (const [x, z] of [
            [1, 1],
            [2, 1],
            [3, 1],
        ]) {
            Object.assign(tl(x, z), {
                ownerId: a.id,
                ownerName: "AA",
                belongsToCityKey: "2,2",
                facility: { id: "camp", ownerId: a.id },
            });
        }
        const g = (p) => {
            tl(2, 2).city.population = p;
            save();
            return T.getCityCurrentYields("2,2", state.getTiles()).gold;
        };
        const g1 = g(1),
            g2 = g(2),
            g3 = g(3),
            g9 = g(9);
        assert.equal(g2 - g1, 6);
        assert.equal(g3 - g2, 6);
        assert.equal(g9 - g3, 0);
    },
    "P2 cities need 4 tiles of spacing"() {
        start([a, b]);
        settle(a, 2, 2);
        const t = state.getTurnState();
        t.currentIndex = 1;
        state.setTurnState(t);
        at(b, 5, 2);
        C.cmdSettle(b);
        assert.equal(tl(5, 2).city, null);
        assert.ok(b.sent.some((s) => s.includes("近すぎます")));
        at(b, 6, 2);
        C.cmdSettle(b);
        assert.ok(tl(6, 2).city);
    },
    "P3 a garrison does not block unit production"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        tl(2, 2).combatUnit = unit(a);
        save();
        at(a, 2, 2);
        C.cmdStartProduction(a, "warrior");
        assert.equal(tl(2, 2).city.production?.id, "warrior");
        tl(2, 2).city.production.progress = 29;
        save();
        T.endTurn(a);
        T.endTurn(b);
        let n = 0;
        const all = state.getTiles();
        for (const k in all) if (all[k].combatUnit?.ownerId === a.id) n++;
        assert.equal(n, 2);
        tl(2, 2).city.production = null;
        tl(2, 2).combatUnit = unit(b);
        save();
        C.cmdStartProduction(a, "warrior");
        assert.ok(!tl(2, 2).city.production);
    },
    async "P4 religious victory must hold 10 turns; breaking it resets"() {
        const R = await g.L("religion.js");
        state.setMatchSettings({ logsEnabled: false });
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        R.foundReligion(a);
        const press = () => {
            for (const [x, z] of [
                [1, 1],
                [9, 9],
            ])
                R.applySacredSitePressure(tl(x, z).city, "aa");
            save();
        };
        press();
        const t = () => state.getTurnState();
        const chk = (n) => {
            t().turnNumber = n;
            return T.checkAndAnnounceVictory();
        };
        a.sent.length = 0;
        assert.equal(chk(60), false);
        assert.ok(a.sent.some((s) => s.includes("70ターン目まで保つ")));
        assert.equal(chk(65), false);
        const c = tl(9, 9).city,
            keep = JSON.stringify(c);
        for (const k of Object.keys(c)) if (/ressure/.test(k)) delete c[k];
        save();
        assert.equal(chk(66), false);
        assert.ok(a.sent.some((s) => s.includes("条件が崩れました")));
        Object.assign(tl(9, 9).city, JSON.parse(keep));
        save();
        assert.equal(chk(67), false);
        assert.equal(chk(76), false);
        assert.equal(chk(77), true);
        assert.equal(a.getDynamicProperty("civ:victoryPoints"), 1);
    },
    "P5 bot turns are not labelled as skipped"() {
        map();
        online(a);
        const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
        state.setTurnState({ turnNumber: 1, playerOrder: [a.id, y], currentIndex: 0, started: false });
        B.startGameAuto();
        E.chat.length = 0;
        a.sent.length = 0;
        B.endTurnAuto(a);
        while (E.timeouts.length) for (const f of E.timeouts.splice(0)) f();
        const m = [...E.chat, ...a.sent];
        assert.ok(m.some((s) => /ターン 2\/100: .*AA.* のターン/.test(s)));
        assert.ok(!m.some((s) => s.includes("スキップ")));
        T.forceEndTurn();
        assert.ok([...E.chat, ...a.sent].some((s) => s.includes("スキップ")));
    },
    "P6 score weights"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        tl(2, 2).city.population = 4;
        save();
        assert.equal(T.getCivScores().find((s) => s.id === "aa").score, 13);
    },
    "Q1 missile weakens a city, second one drops it to 0 HP, land unit can then take it"() {
        start([a, b, c]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        settle(c, 9, 2);
        D.declareWar(a, b);
        Object.assign(tl(9, 9).city, { population: 9, wall: true, wallHp: 100, hp: 200 });
        tl(9, 9).combatUnit = unit(b);
        save();
        const cfg = state.getMapConfig();
        T.resolveMissileImpact(cfg, 9, 9, "aa");
        let k = tl(9, 9).city;
        assert.deepEqual([k.hp, k.wallHp, k.population], [50, 0, 4]);
        assert.equal(tl(9, 9).combatUnit.hp, 100);
        T.resolveMissileImpact(cfg, 9, 9, "aa");
        k = tl(9, 9).city;
        assert.deepEqual([k.hp, k.population], [0, 2]);
        assert.ok(state.getTurnState().started);
        tl(9, 9).combatUnit = unit(a);
        tl(9, 9).combatUnit.ownerId = "aa";
        save();
        T.endTurn(a);
        T.endTurn(b);
        T.endTurn(c);
        tl(9, 9).city.hp = 0;
        save();
        assert.ok(C.cmdCaptureCity(a, 9, 9).ok);
        assert.equal(tl(9, 9).ownerId, "aa");
    },
    "Q2 missile on a size 1 city leaves the city; walls cannot be repaired next turn"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        D.declareWar(a, b);
        Object.assign(tl(9, 9).city, { population: 1, wall: true, wallHp: 100 });
        save();
        T.resolveMissileImpact(state.getMapConfig(), 9, 9, "aa");
        assert.equal(tl(9, 9).city.population, 1);
        T.endTurn(a);
        assert.equal(tl(9, 9).city.attackedRecently, true);
        assert.equal(tl(9, 9).city.hp, 80);
        T.endTurn(b);
        T.endTurn(a);
        assert.equal(tl(9, 9).city.attackedRecently, false);
    },
    "Q3 .nuke style launch still removes the city, normal launch does not"() {
        start([a, b, c]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        settle(c, 9, 2);
        D.declareWar(a, b);
        const go = (o) => {
            tl(2, 2).city.missiles = 5;
            tl(2, 2).city.missileLaunchedThisTurn = false;
            save();
            at(a, 2, 2);
            const r = C.cmdLaunchMissile(a, 9, 9, o);
            assert.ok(r.ok);
            for (const f of E.timeouts.splice(0)) f();
        };
        go();
        assert.ok(tl(9, 9).city);
        go({ destroysCity: true });
        assert.equal(tl(9, 9).city, null);
    },
    "Q4 reactor risk"() {
        assert.deepEqual(
            [0, 1, 10, 11, 15, 60, 200].map((x) => T.getMeltdownRisk(x)),
            [0, 0, 0, 2, 10, 100, 100],
        );
        assert.equal(T.getMeltdownRisk(undefined), 0);
        assert.equal(P.PRODUCTION_DEFS.reactorRestart.cost, 100);
    },
    "Q5 factory gives 8 without power"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const run = (f) => {
            const t = state.getTiles();
            Object.assign(t["3,2"], {
                ownerId: "aa",
                ownerName: "AA",
                belongsToCityKey: "2,2",
                district: { id: "industrialZone", label: "I" },
            });
            const k = tl(2, 2).city;
            k.factory = f;
            k.population = 1;
            k.production = { id: "tradingPost", progress: 0, cost: 99999 };
            k.productionCarry = 0;
            save();
            const n = state.getTurnState();
            n.currentIndex = 0;
            T.endTurn(a);
            T.endTurn(b);
            return tl(2, 2).city.production.progress;
        };
        const p0 = run(false),
            p1 = run(true);
        assert.equal(p1 - p0, 8);
    },
    "Q6 culture turns into science only after every civic"() {
        start([a, b]);
        const cv = pg.getProgressState(a, "civic"),
            te = pg.getProgressState(a, "technology");
        const all = Object.keys(pg.getDefinitions("civic"));
        cv.completed.push(...all.slice(1));
        pg.grantProgressPoints(a, "civic", 9);
        assert.deepEqual([cv.carry, te.carry], [9, 0]);
        cv.completed.push(all[0]);
        pg.grantProgressPoints(a, "civic", 9);
        assert.deepEqual([cv.carry, te.carry], [9, 4]);
        assert.ok(pg.startProgress(a, "technology", "smelting").ok === false);
        te.completed.push("mining");
        pg.startProgress(a, "technology", "smelting");
        const m = pg.grantProgressPoints(a, "civic", 250);
        assert.ok(String(m).includes("125") && String(m).includes("製錬"));
        assert.ok(pg.hasCompletedProgress(a, "technology", "smelting"));
        te.completed = Object.keys(pg.getDefinitions("technology"));
        assert.equal(pg.grantProgressPoints(a, "civic", 9), null);
    },
    "Q7 numbers"() {
        const d = pg.getDefinitions("technology");
        assert.deepEqual(
            [
                "engineering",
                "machinery",
                "gunpowder",
                "metallurgy",
                "industrialization",
                "electricity",
                "rocketry",
                "aviation",
                "apprenticeship",
                "ironWorking",
            ].map((k) => d[k].cost),
            [260, 390, 350, 460, 700, 610, 530, 670, 300, 120],
        );
        assert.equal(P.PRODUCTION_DEFS.crossbowman.cost, 110);
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const k = tl(2, 2).city;
        k.production = { id: "crossbowman", progress: 0, cost: 1 };
        P.tickProduction(k, 5, {
            cityKey: "2,2",
            tiles: state.getTiles(),
            connectTradeRoutes() {},
            isAllied: (x, y) => x === y,
            player: a,
        });
        assert.equal(
            tl(2, 2).combatUnit?.rangedCombatStrength ??
                Object.values(state.getTiles()).find((x) => x.combatUnit)?.combatUnit.rangedCombatStrength,
            50,
        );
    },
    "Q8 bot fires only with land units near, never at interceptable or fallen cities"() {
        map();
        online(a);
        const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
        state.setTurnState({ turnNumber: 20, playerOrder: [a.id, y], currentIndex: 0, started: false });
        T.startGame();
        settle(a, 2, 2);
        const by = { id: y, name: "B1" };
        const h = civs.getCivStorageHandle(y);
        const src = state.getTiles();
        const cty = JSON.parse(JSON.stringify(tl(2, 2).city));
        Object.assign(src["9,9"], { ownerId: y, ownerName: "B1", city: { ...cty, name: "BC", missiles: 1, population: 3 } });
        D.declareWar(h, a);
        const shot = (prep) => {
            E.timeouts.length = 0;
            const t = state.getTiles();
            for (const k in t) t[k].combatUnit = null;
            Object.assign(t["2,2"].city, { hp: 200, antiAir: false, antiAirUsedThisTurn: false });
            Object.assign(t["9,9"].city, { missiles: 1, missileLaunchedThisTurn: false });
            prep(t);
            state.setTiles(t);
            const n = state.getTurnState();
            n.currentIndex = 1;
            state.setTurnState(n);
            B.runBotTurn(y);
            return tl(9, 9).city.missiles === 0;
        };
        const near = (t) => {
            t["4,4"].combatUnit = unit({ id: y, name: "B1" }, { movement: 0, movementRemaining: 0 });
        };
        assert.equal(
            shot(() => {}),
            false,
            "no army",
        );
        assert.equal(shot(near), true, "army near");
        assert.equal(
            shot((t) => {
                near(t);
                t["2,2"].city.antiAir = true;
            }),
            false,
            "antiair",
        );
        assert.equal(
            shot((t) => {
                near(t);
                t["2,2"].city.hp = 0;
            }),
            false,
            "fallen",
        );
    },
    "R1 idle city turns 25% of production into gold, busy city does not"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const run = (prep) => {
            const k = tl(2, 2).city;
            k.production = null;
            k.districtConstruction = null;
            k.population = 1;
            k.foodStorage = 0;
            prep(k);
            save();
            a.sent.length = 0;
            const g0 = a.getDynamicProperty("strategic_gold") ?? 0;
            T.endTurn(a);
            T.endTurn(b);
            return [
                (a.getDynamicProperty("strategic_gold") ?? 0) - g0,
                tl(2, 2).city.currentTurnProduction,
                a.sent.some((s) => s.includes("何も作っていない都市")),
            ];
        };
        const [busy, , m0] = run((k) => {
            k.production = { id: "tradingPost", progress: 0, cost: 99999 };
        });
        const [idle, prod, m1] = run(() => {});
        assert.ok(prod >= 4, "prod " + prod);
        assert.equal(idle - busy, Math.floor(prod * 0.25));
        assert.deepEqual([m0, m1], [false, true]);
        const [dist] = run((k) => {
            k.districtConstruction = { kind: "district", id: "campus", tileKey: "3,2", progress: 0, cost: 99999 };
        });
        assert.ok(dist <= busy);
    },
    "R2 gold breakdown shows idle production and adds up"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        let x = T.getCityGoldBreakdown("2,2", state.getTiles());
        const y = T.getCityCurrentYields("2,2", state.getTiles());
        assert.equal(x.idle, Math.floor(y.production * 0.25));
        assert.equal(x.total, y.gold + x.idle);
        assert.ok(String(T.formatGoldBreakdownText(x)).includes("余った生産力"));
        tl(2, 2).city.production = { id: "warrior", progress: 0, cost: 30 };
        save();
        x = T.getCityGoldBreakdown("2,2", state.getTiles());
        assert.equal(x.idle, 0);
    },
    "R3 upgrade archer to crossbowman"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        tech(a, "machinery");
        tl(2, 2).combatUnit = unit(a, { id: "archer", label: "弓兵", hp: 70, movement: 1, movementRemaining: 1 });
        a.setDynamicProperty("strategic_gold", 130);
        save();
        const r = C.cmdUpgradeCombatUnit(a, 2, 2);
        assert.ok(r.ok);
        const u = tl(2, 2).combatUnit;
        assert.deepEqual([u.id, u.hp, u.movementRemaining, u.rangedCombatStrength, u.ownerId], ["crossbowman", 70, 0, 50, "aa"]);
        assert.equal(a.getDynamicProperty("strategic_gold"), 10);
        assert.equal(C.cmdUpgradeCombatUnit(a, 2, 2).ok, false);
        T.endTurn(a);
        T.endTurn(b);
        assert.equal(tl(2, 2).combatUnit.movementRemaining, 1);
    },
    "R4 refused upgrades cost nothing"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const put = (x, z, o) => {
            tl(x, z).combatUnit = unit(a, { id: "archer", movement: 1, movementRemaining: 1, ...o });
            save();
        };
        const no = (x, z) => {
            assert.equal(C.cmdUpgradeCombatUnit(a, x, z).ok, false);
            assert.equal(a.getDynamicProperty("strategic_gold"), gold);
            assert.notEqual(tl(x, z).combatUnit?.id, "crossbowman");
        };
        let gold = 500;
        a.setDynamicProperty("strategic_gold", gold);
        put(2, 2);
        no(2, 2);
        tech(a, "machinery");
        put(2, 2, { movementRemaining: 0 });
        no(2, 2);
        put(6, 6);
        no(6, 6);
        gold = 119;
        a.setDynamicProperty("strategic_gold", gold);
        put(2, 2);
        no(2, 2);
        gold = 500;
        a.setDynamicProperty("strategic_gold", gold);
        tl(9, 9).combatUnit = unit(b, { id: "archer" });
        save();
        no(9, 9);
        T.endTurn(a);
        gold = a.getDynamicProperty("strategic_gold");
        no(2, 2);
    },
    "R5 resource, skipping and chains"() {
        start([a, b]);
        const up = (id) => P.getUnitUpgrade(a, id);
        assert.equal(up("warrior"), null);
        tech(a, "ironWorking");
        assert.equal(up("warrior"), null, "no iron");
        a.setDynamicProperty("strategic_iron", 1);
        assert.deepEqual([up("warrior").id, up("warrior").goldCost], ["swordsman", 120]);
        a.setDynamicProperty("strategic_iron", 0);
        tech(a, "electricity");
        assert.deepEqual([up("warrior").id, up("warrior").goldCost], ["modernInfantry", 420]);
        assert.equal(up("modernInfantry"), null);
        assert.equal(up("fighter"), null);
        assert.equal(up("uoooo"), null);
        tech(a, "ironWorking");
        a.setDynamicProperty("strategic_iron", 1);
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        pg.getProgressState(a, "technology").completed.push("ironWorking");
        a.setDynamicProperty("strategic_iron", 1);
        a.setDynamicProperty("strategic_gold", 500);
        tl(2, 2).combatUnit = unit(a);
        save();
        assert.ok(C.cmdUpgradeCombatUnit(a, 2, 2).ok);
        assert.equal(tl(2, 2).combatUnit.id, "swordsman");
        assert.equal(a.getDynamicProperty("strategic_iron"), 0);
    },
    "R6 every unit is produced exactly as createUnit says"() {
        start([a, b]);
        let n = 0;
        for (const id in P.PRODUCTION_DEFS) {
            const f = P.PRODUCTION_DEFS[id];
            if (!f.createUnit) continue;
            n++;
            const u = f.createUnit("aa", "AA");
            assert.equal(u.id, id);
            assert.equal(u.ownerId, "aa");
            if (u.domain === "air" && id !== "airship") continue;
            const p = { getDynamicProperty: () => 9, setDynamicProperty() {} };
            const t = { "1,1": { ownerId: "aa", ownerName: "AA", type: "grassland", city: {} }, "1,2": { type: "sea" } };
            f.onComplete(t["1,1"].city, { cityKey: "1,1", tiles: t, player: p, isAllied: () => false });
            assert.deepEqual(t["1,1"].combatUnit ?? t["1,2"].combatUnit, u, id);
        }
        assert.equal(n, Object.keys(P.PRODUCTION_DEFS).filter((k) => P.PRODUCTION_DEFS[k].unitClass || k === "uoooo").length);
    },
    "R7 bot upgrades with spare gold and keeps a reserve; iron tiles are kept for the smithy"() {
        map();
        online(a);
        const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
        state.setTurnState({ turnNumber: 20, playerOrder: [a.id, y], currentIndex: 0, started: false });
        T.startGame();
        settle(a, 2, 2);
        const h = civs.getCivStorageHandle(y),
            s = state.getTiles();
        const cty = JSON.parse(JSON.stringify(tl(2, 2).city));
        Object.assign(s["9,9"], { ownerId: y, ownerName: "B1", city: { ...cty, name: "BC", population: 3, housing: 3 } });
        Object.assign(s["10,9"], { ownerId: y, ownerName: "B1", belongsToCityKey: "9,9", resource: "iron" });
        s["9,9"].city.workerUnits = [3, 3];
        pg.getProgressState(h, "technology").completed.push("machinery", "apprenticeship", "astrology", "writing");
        s["9,9"].combatUnit = unit({ id: y, name: "B1" }, { id: "archer", movement: 1, movementRemaining: 1 });
        h.setDynamicProperty("strategic_gold", 400);
        state.setTiles(s);
        const n = state.getTurnState();
        n.currentIndex = 1;
        state.setTurnState(n);
        B.runBotTurn(y);
        const all = Object.values(state.getTiles())
            .filter((x) => x.combatUnit?.ownerId === y)
            .map((x) => x.combatUnit.id);
        assert.ok(all.includes("crossbowman"), all.join());
        assert.ok(h.getDynamicProperty("strategic_gold") >= 60);
        assert.equal(tl(10, 9).facility ?? null, null);
        assert.ok(!tl(10, 9).underDistrictConstruction && !tl(10, 9).district);
    },
    "S1 factory and plant reach own cities within 2 tiles only"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const run = (f, ox, pw) => {
            const t = state.getTiles();
            const cty = JSON.parse(JSON.stringify(t["2,2"].city));
            for (const k of ["6,2", "7,2", "4,4"]) {
                t[k].city = null;
                t[k].ownerId = null;
            }
            Object.assign(t[ox + ",2"], {
                ownerId: "aa",
                ownerName: "AA",
                city: { ...cty, name: "C2", isCapital: false, factory: false, coalPowerPlant: false },
            });
            Object.assign(t["4,4"], {
                ownerId: "bb",
                ownerName: "BB",
                city: { ...cty, name: "E", isCapital: false, factory: false, coalPowerPlant: false, powerReceived: 0 },
            });
            Object.assign(t["4,2"], {
                ownerId: "aa",
                ownerName: "AA",
                belongsToCityKey: "2,2",
                district: { id: "industrialZone", label: "I" },
            });
            a.setDynamicProperty("strategic_coal", 9);
            for (const k of ["2,2", ox + ",2"]) {
                const c = t[k].city;
                c.population = 1;
                c.foodStorage = 0;
                c.production = { id: "tradingPost", progress: 0, cost: 99999 };
                c.productionCarry = 0;
            }
            t["2,2"].city.factory = f;
            t["2,2"].city.coalPowerPlant = pw;
            save();
            const n = state.getTurnState();
            n.currentIndex = 0;
            T.endTurn(a);
            T.endTurn(b);
            return [
                tl(2, 2).city.production.progress,
                tl(ox, 2).city.production.progress,
                tl(ox, 2).city.powerReceived,
                tl(4, 4).city.powerReceived,
            ];
        };
        const p0 = run(false, 6, false),
            p1 = run(true, 6, false);
        assert.deepEqual([p1[0] - p0[0], p1[1] - p0[1]], [8, 8]);
        const p2 = run(true, 6, true);
        assert.deepEqual([p2[2], p2[3]], [4, 0]);
        assert.equal(p2[1] - p0[1], 14);
        const q0 = run(false, 7, false),
            q1 = run(true, 7, true);
        assert.deepEqual([q1[1] - q0[1], q1[2]], [0, 0]);
    },
    "S2 tank 105, machine gunner 110"() {
        assert.equal(P.PRODUCTION_DEFS.tank.createUnit("a", "A").combatStrength, 105);
        const m = P.PRODUCTION_DEFS.machineGunner.createUnit("a", "A");
        assert.deepEqual([m.rangedCombatStrength, m.combatStrength], [110, 45]);
    },
    "U1 space projects: tech, order, one base, upkeep 0"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const s = state.getTiles();
        const cty = JSON.parse(JSON.stringify(s["2,2"].city));
        Object.assign(s["6,2"], { ownerId: "aa", ownerName: "AA", city: { ...cty, name: "C2", isCapital: false } });
        state.setTiles(s);
        const can = (k, id) => P.canStartProduction(state.getTiles()[k].city, id, state.getTiles()[k], a, k, state.getTiles()).ok;
        assert.equal(can("2,2", "satellite"), false);
        tech(a, "rocketry");
        tech(a, "aviation");
        pg.getProgressState(a, "technology").completed.push("rocketry", "aviation");
        assert.deepEqual(
            [can("2,2", "satellite"), can("6,2", "satellite"), can("2,2", "moonLanding"), can("2,2", "marsShip")],
            [true, true, false, false],
        );
        P.startProduction(tl(6, 2).city, "satellite");
        assert.equal(can("2,2", "satellite"), false);
        P.cancelProduction(tl(6, 2).city);
        assert.equal(can("2,2", "satellite"), true);
        tl(2, 2).city.spaceStage = 1;
        assert.deepEqual(
            [can("2,2", "satellite"), can("2,2", "moonLanding"), can("6,2", "satellite"), can("6,2", "moonLanding")],
            [false, true, false, false],
        );
        assert.equal(T.getProductionGoldUpkeep("satellite"), 0);
        assert.equal(T.getProductionGoldUpkeep("granary"), 1);
    },
    "U2 launch wins exactly 6 turns later, with notices"() {
        state.setMatchSettings({ logsEnabled: false });
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const k = tl(2, 2).city;
        k.spaceStage = 2;
        k.production = { id: "marsShip", progress: 549, cost: 550 };
        k.population = 1;
        save();
        const all = () => [...E.chat, ...a.sent].map(String).join("|");
        T.endTurn(a);
        T.endTurn(b);
        const L = tl(2, 2).city.spaceLaunchTurn;
        assert.equal(L, state.getTurnState().turnNumber);
        assert.ok(/打ち上げました/.test(all()));
        let n = 0;
        while (state.getTurnState().started && n < 20) {
            for (const x of ["2,2", "9,9"]) state.getTiles()[x].city.foodStorage = 50;
            T.endTurn(a);
            if (state.getTurnState().started) T.endTurn(b);
            n++;
        }
        assert.equal(n, 6);
        assert.ok(/あと1ターンです/.test(all()) && /科学勝利/.test(all()));
        assert.equal(a.getDynamicProperty("civ:victoryPoints"), 1);
        assert.ok(!(b.getDynamicProperty("civ:victoryPoints") > 0));
    },
    "U3 capture and destruction erase the program"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        D.declareWar(a, b);
        const s = state.getTiles();
        const cty = JSON.parse(JSON.stringify(s["9,9"].city));
        Object.assign(s["5,9"], {
            ownerId: "bb",
            ownerName: "BB",
            city: { ...cty, name: "B2", isCapital: false, hp: 0, spaceStage: 3, spaceLaunchTurn: 1 },
        });
        s["5,9"].combatUnit = unit(a, { movement: 1, movementRemaining: 1 });
        state.setTiles(s);
        assert.ok(C.cmdCaptureCity(a, 5, 9).ok);
        const c = tl(5, 9).city;
        assert.deepEqual([c.spaceStage, c.spaceLaunchTurn, tl(5, 9).ownerId], [undefined, undefined, "aa"]);
        const u = state.getTiles();
        u["5,9"].city.production = { id: "satellite", progress: 9, cost: 250 };
        E.chat.length = 0;
        T.destroyCity(u, "5,9", state.getMapConfig(), null);
        assert.equal(u["5,9"].city, null);
        pg.getProgressState(b, "technology").completed.push("rocketry");
        assert.ok(P.canStartProduction(u["9,9"].city, "satellite", u["9,9"], b, "9,9", u).ok);
    },
    "U4 bot builds the program and declares war on a base at stage 2"() {
        map();
        online(a);
        const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
        state.setTurnState({ turnNumber: 20, playerOrder: [a.id, y], currentIndex: 0, started: false });
        T.startGame();
        settle(a, 2, 2);
        const h = civs.getCivStorageHandle(y);
        const s = state.getTiles();
        const cty = JSON.parse(JSON.stringify(s["2,2"].city));
        Object.assign(s["9,9"], { ownerId: y, ownerName: "B1", city: { ...cty, name: "BC", population: 3, production: null } });
        s["9,9"].combatUnit = unit({ id: y, name: "B1" });
        s["9,8"].ownerId = y;
        s["9,8"].combatUnit = unit({ id: y, name: "B1" });
        s["2,2"].combatUnit = unit(a);
        h.setDynamicProperty("strategic_gold", 300);
        pg.getProgressState(h, "technology").completed.push("rocketry");
        s["2,2"].city.spaceStage = 1;
        state.setTiles(s);
        const go = () => {
            const n = state.getTurnState();
            n.currentIndex = 1;
            n.turnNumber = 5;
            state.setTurnState(n);
            B.runBotTurn(y);
        };
        go();
        assert.equal(D.isAtWar(y, a.id), false);
        assert.equal(tl(9, 9).city.production?.id, "satellite");
        tl(2, 2).city.spaceStage = 2;
        save();
        go();
        assert.equal(D.isAtWar(y, a.id), true);
    },
    "V1 aqueduct and sewer: tech, once per city, housing by water"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const can = (id) => P.canStartProduction(tl(2, 2).city, id, tl(2, 2), a, "2,2", state.getTiles()).ok;
        assert.deepEqual([can("aqueduct"), can("sewer")], [false, false]);
        pg.getProgressState(a, "technology").completed.push("engineering", "industrialization");
        assert.deepEqual([can("aqueduct"), can("sewer")], [true, true]);
        const c = tl(2, 2).city;
        const run = (id) => {
            const h = c.housing;
            P.PRODUCTION_DEFS[id].onComplete(c, { cityKey: "2,2", tiles: state.getTiles() });
            return c.housing - h;
        };
        assert.equal(run("aqueduct"), 4);
        c.aqueduct = false;
        for (const [k, type, want] of [
            ["3,2", "river", 2],
            ["2,1", "lake", 2],
            ["1,2", "pond", 2],
            ["2,3", "sea", 4],
            ["3,3", "river", 4],
        ]) {
            const old = tl(...k.split(",").map(Number)).type;
            state.getTiles()[k].type = type;
            assert.equal(run("aqueduct"), want, k + type);
            state.getTiles()[k].type = old;
        }
        assert.equal(run("sewer"), 3);
        assert.deepEqual([can("aqueduct"), can("sewer")], [false, false]);
        assert.equal(T.getProductionGoldUpkeep("aqueduct"), T.getProductionGoldUpkeep("granary"));
    },
    "V2 settle housing by water is unchanged"() {
        for (const [type, want] of [
            ["river", 5],
            ["pond", 5],
            ["lake", 5],
            ["sea", 3],
            ["grassland", 2],
        ]) {
            start([a, b]);
            state.getTiles()["3,2"].type = type;
            settle(a, 2, 2);
            assert.equal(tl(2, 2).city.housing, want, type);
        }
    },
    "V3 growth resumes after an aqueduct, report names the ways"() {
        state.setMatchSettings({ logsEnabled: true });
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const c = tl(2, 2).city;
        c.population = 2;
        c.housing = 2;
        c.foodStorage = 60;
        save();
        a.sent.length = 0;
        T.endTurn(a);
        T.endTurn(b);
        assert.equal(tl(2, 2).city.population, 2);
        const r = a.sent.map(String).join("|");
        assert.ok(/増やす方法: 穀物庫、水道橋、下水道、森の伐採/.test(r) || /Granary/.test(r), r.slice(0, 900));
        const k = tl(2, 2).city;
        k.production = { id: "aqueduct", progress: 119, cost: 120 };
        k.foodStorage = 60;
        save();
        T.endTurn(a);
        T.endTurn(b);
        const h = tl(2, 2).city;
        assert.equal(h.aqueduct, true);
        assert.equal(h.housing, 6);
        h.foodStorage = 60;
        save();
        T.endTurn(a);
        T.endTurn(b);
        assert.ok(tl(2, 2).city.population > 2);
    },
    "V4 bot builds housing only near the limit, before space"() {
        for (const [pop, want, lim] of [
            [9, "aqueduct", 6],
            [3, "satellite", 10],
        ]) {
            map();
            online(a);
            const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
            state.setTurnState({ turnNumber: 20, playerOrder: [a.id, y], currentIndex: 0, started: false });
            T.startGame();
            settle(a, 2, 2);
            const h = civs.getCivStorageHandle(y);
            const s = state.getTiles();
            const cty = JSON.parse(JSON.stringify(s["2,2"].city));
            Object.assign(s["9,9"], {
                ownerId: y,
                ownerName: "B1",
                city: { ...cty, name: "BC", population: pop, housing: lim, production: null },
            });
            s["9,9"].combatUnit = unit({ id: y, name: "B1" });
            s["9,8"].ownerId = y;
            s["9,8"].combatUnit = unit({ id: y, name: "B1" });
            h.setDynamicProperty("strategic_gold", 300);
            pg.getProgressState(h, "technology").completed.push("rocketry", "engineering");
            state.setTiles(s);
            const n = state.getTurnState();
            n.currentIndex = 1;
            n.turnNumber = 5;
            state.setTurnState(n);
            B.runBotTurn(y);
            assert.equal(tl(9, 9).city.production?.id, want);
            civs.removeAllBots?.();
        }
    },
    "V5 bot keeps cities free to earn gold before it goes bankrupt, except for space projects"() {
        // [ターン, 残高, 宇宙計画の技術があるか, 作り途中の物, 期待する生産]
        for (const [turnNumber, gold, space, making, want] of [
            [30, 60, false, null, null], // 赤字で残りわずか: 作り始めない
            [30, 60, true, null, "satellite"], // 宇宙計画だけは始める
            [30, 60, false, "granary", "granary"], // 作り途中の物は続ける
            [30, 2000, false, null, "any"], // 残高があれば作る
            [20, 60, false, null, "any"], // 21ターン目より前は節約しない
        ]) {
            map();
            online(a);
            const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
            state.setTurnState({ turnNumber: 20, playerOrder: [a.id, y], currentIndex: 0, started: false });
            T.startGame();
            settle(a, 2, 2);
            const h = civs.getCivStorageHandle(y);
            const s = state.getTiles();
            const cty = JSON.parse(JSON.stringify(s["2,2"].city));
            const production = making ? { id: making, progress: 0, cost: 9999 } : null;
            Object.assign(s["9,9"], { ownerId: y, ownerName: "B1", city: { ...cty, name: "BC", population: 3, housing: 10, production } });
            // 維持費の重い部隊を並べて、赤字にする
            for (const k of ["9,9", "9,8", "8,9", "8,8"]) {
                s[k].ownerId = y;
                s[k].combatUnit = unit({ id: y, name: "B1" }, { id: "tank" });
            }
            h.setDynamicProperty("strategic_gold", gold);
            pg.getProgressState(h, "technology").completed.push("pottery", "writing", "astrology", ...(space ? ["rocketry"] : []));
            state.setTiles(s);
            const n = state.getTurnState();
            Object.assign(n, { currentIndex: 1, turnNumber });
            state.setTurnState(n);
            B.runBotTurn(y);
            const { production: now, districtConstruction } = tl(9, 9).city;
            const label = JSON.stringify([turnNumber, gold, space, making, now?.id, districtConstruction?.id]);
            if (want === "any") assert.ok(now || districtConstruction, label);
            else {
                assert.equal(now?.id ?? null, want, label);
                assert.equal(districtConstruction ?? null, null, label);
            }
            civs.removeAllBots?.();
        }
    },

    "V6 city project: idle production becomes science or faith instead of gold, only with the district"() {
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        tech(a, "mining");
        tl(2, 2).productionYield = 30;
        const turnOf = (index) => state.setTurnState({ ...state.getTurnState(), currentIndex: index });
        const give = (x, z, id) => Object.assign(tl(x, z), { ownerId: "aa", ownerName: "AA", belongsToCityKey: "2,2", district: { id, label: id, ownerId: "aa" } });
        const science = () => { const s = pg.getProgressState(a, "technology"); return s.completed.length * 1e6 + s.progress + s.carry; };
        // 使い道だけを変えて同じ1ターンを進め、増えた量を返す
        const run = (project, change = {}) => {
            const city = tl(2, 2).city;
            Object.assign(city, { production: null, districtConstruction: null, population: 1, foodStorage: 0, faithStorage: 0, project, ...change });
            const progress = pg.getProgressState(a, "technology");
            Object.assign(progress, { completed: ["mining"], activeId: null, progress: 0, carry: 0 });
            a.setDynamicProperty("strategic_gold", 500);
            save();
            turnOf(0);
            const before = science();
            T.endTurn(a);
            T.endTurn(b);
            return { gold: a.getDynamicProperty("strategic_gold"), science: science() - before, faith: tl(2, 2).city.faithStorage, production: tl(2, 2).city.currentTurnProduction };
        };
        turnOf(0);
        at(a, 2, 2);
        assert.ok(!C.cmdSetCityProject(a, "research").ok, "no campus yet");
        assert.ok(!C.cmdSetCityProject(a, "nothing").ok);
        const none = run("research"); // 区域がなければ、設定があってもゴールド
        assert.equal(none.gold, run(undefined).gold);
        give(3, 2, "campus");
        give(2, 3, "sacredSite");
        save();
        const gold = run(undefined);
        const { production } = gold;
        assert.ok(production >= 20, "production " + production);
        const amount = Math.floor(production * 0.15);
        const research = run("research");
        const prayer = run("prayer");
        assert.deepEqual([research.gold, research.science, research.faith], [gold.gold - Math.floor(production * 0.25), gold.science + amount, gold.faith]);
        assert.deepEqual([prayer.gold, prayer.science, prayer.faith], [research.gold, gold.science, gold.faith + amount]);
        const busy = run("research", { production: { id: "tradingPost", progress: 0, cost: 99999 } });
        assert.equal(busy.science, gold.science, "busy cities do not run a project");
        // 表示の内訳も合う
        run("research");
        assert.equal(T.getCityGoldBreakdown("2,2", state.getTiles()).idle, 0);
        // 選ぶ・戻す・手番
        turnOf(0);
        assert.ok(C.cmdSetCityProject(a, "prayer").ok);
        assert.equal(tl(2, 2).city.project, "prayer");
        assert.ok(C.cmdSetCityProject(a, "gold").ok);
        assert.equal(tl(2, 2).city.project, undefined);
        assert.ok(C.cmdSetCityProject(a, "research").ok);
        turnOf(1);
        assert.ok(!C.cmdSetCityProject(a, "gold").ok, "not on another civ's turn");
        // 占領されると設定は消える(国が滅びて試合が終わらないよう、もう1つ都市を持たせる)
        settle(a, 2, 9);
        D.declareWar(b, a);
        tl(2, 2).city.hp = 0;
        tl(2, 2).combatUnit = unit(b);
        save();
        at(b, 2, 2);
        assert.ok(C.cmdCaptureCity(b, 2, 2).ok);
        assert.equal(tl(2, 2).city.project, undefined);
        assert.equal(T.getCityProject("2,2", state.getTiles()), "gold");
    },
    async "V7 city project: chosen from both menus, and the city is no longer listed as something to do"() {
        const { ActionFormData } = await import("@minecraft/server-ui");
        const proto = Object.getPrototypeOf(ActionFormData.prototype);
        const raw = (v) => (typeof v === "string" ? v : (v?.rawtext ?? []).map((x) => x.text).join("")).replace(/\u0001([^\u0002]*)\u0002[^\u0003]*\u0003/g, "$1").replace(/§./g, "");
        let labels = [];
        let body = "";
        let plan = [];
        let screens = [];
        proto.title = function () { return this; };
        proto.body = function (t) { body = raw(t); return this; };
        proto.button = function (t) { labels.push(raw(t)); return this; };
        proto.show = () => {
            screens.push({ labels, body });
            const want = plan.shift();
            const selection = want === undefined ? -1 : labels.findIndex((x) => x.includes(want));
            if (want !== undefined) assert.ok(selection >= 0, `${want} is on the screen: ${labels.filter(Boolean).join("|")}`);
            labels = [];
            return Promise.resolve(want === undefined ? { canceled: true } : { canceled: false, selection });
        };
        const open = async (...steps) => {
            plan = steps;
            screens = [];
            await g.ui.openMainMenu(a);
            return screens;
        };
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        at(a, 2, 2);
        const has = (screen, text) => screen.labels.some((x) => x.includes(text));
        for (const kind of ["technology", "civic"]) pg.getProgressState(a, kind).activeId = Object.keys(pg.getDefinitions(kind))[0];
        assert.ok(!has((await open("生産を選ぶ"))[1], "研究"), "gold only: the row is not shown");
        Object.assign(tl(3, 2), { ownerId: "aa", ownerName: "AA", belongsToCityKey: "2,2", district: { id: "campus", label: "campus", ownerId: "aa" } });
        save();
        let seen = await open("生産を選ぶ", "科学力");
        assert.equal(tl(2, 2).city.project, "research");
        assert.ok(!has(seen.at(-1), "生産を選ぶ"), "no longer asked every turn");
        assert.ok(seen.at(-1).body.includes("研究(空き)"), seen.at(-1).body);
        // 元のメニュー: 選べない理由が出て、選ぶと生産メニューに戻る
        a.setDynamicProperty("civ:menuStyle", "form");
        seen = await open("生産メニュー", "空いたときの使い道: 研究", "ゴールド:");
        assert.ok(seen[2].body.includes("祈り") && seen[2].body.includes("聖地"), seen[2].body);
        assert.ok(has(seen[2], "(今の設定)"));
        assert.ok(has(seen[3], "空いたときの使い道: ゴールド"));
        assert.equal(tl(2, 2).city.project, undefined);
    },
    "V8 city project: a bot uses it only while it has gold to spare"() {
        map();
        online(a);
        const y = civs.addVirtualCiv(a, "B1", { isBot: true }).id;
        state.setTurnState({ turnNumber: 20, playerOrder: [a.id, y], currentIndex: 0, started: false });
        T.startGame();
        settle(a, 2, 2);
        const h = civs.getCivStorageHandle(y);
        const s = state.getTiles();
        const city = JSON.parse(JSON.stringify(s["2,2"].city));
        Object.assign(s["9,9"], { ownerId: y, ownerName: "B1", city: { ...city, name: "BC", population: 3, housing: 10, production: { id: "granary", progress: 0, cost: 9999 } } });
        Object.assign(s["9,8"], { ownerId: y, ownerName: "B1", belongsToCityKey: "9,9", district: { id: "campus", label: "campus", ownerId: y } });
        state.setTiles(s);
        for (const [gold, want] of [[100, undefined], [200, "research"], [100, "research"], [50, undefined]]) {
            h.setDynamicProperty("strategic_gold", gold);
            state.setTurnState({ ...state.getTurnState(), currentIndex: 1, turnNumber: 30 });
            B.runBotTurn(y);
            assert.equal(tl(9, 9).city.project, want, "gold " + gold);
        }
    },
    async "V9 only allies see each other's city details, not pact partners"() {
        const dip = await g.L("diplomacy.js"), home = await g.L("homeMenu.js"), ui = await g.L("i18n.js");
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const hud = () => {
            const tiles = state.getTiles();
            return ui.localize(home.buildShortHud({ viewerId: a.id, handle: civs.getCivStorageHandle(a.id), tile: tiles["9,9"], tx: 9, tz: 9, tiles, turn: state.getTurnState() }), "ja");
        };
        assert.equal(T.canSeeCityDetails(a.id, a.id), true, "own city");
        const seen = () => [T.canSeeCityDetails(a.id, b.id), T.canSeeCityDetails(b.id, a.id), hud().includes("人口")];
        assert.deepEqual(seen(), [false, false, false], "no relation");
        dip.signAgreement(a, b, "pact");
        assert.equal(dip.getRelation(civs.getCivStorageHandle(a.id), b.id), "pact");
        assert.deepEqual(seen(), [false, false, false], "pact");
        dip.signAgreement(a, b, "alliance");
        assert.deepEqual(seen(), [true, true, true], "alliance");
        assert.equal(T.canSeeCityDetails("spectator", b.id), true, "spectator");
    },
    async "V10 the short display shows city yields, and the growth forecast matches what happens"() {
        const home = await g.L("homeMenu.js"), i18n = await g.L("i18n.js");
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const land = tl(2, 3);
        Object.assign(land, { ownerId: a.id, ownerName: "AA", belongsToCityKey: "2,2" });
        state.setTile(2, 3, land);
        const hud = (viewer, x, z) => {
            const tiles = state.getTiles();
            const text = home.buildShortHud({ viewerId: viewer.id, handle: civs.getCivStorageHandle(viewer.id), tile: tiles[`${x},${z}`], tx: x, tz: z, tiles, turn: state.getTurnState() });
            return i18n.localize(text, "ja").replace(/§./g, "");
        };
        const { food, production } = T.getCityCurrentYields("2,2", state.getTiles());
        for (const [x, z] of [[2, 2], [2, 3]]) assert.ok(hud(a, x, z).includes(`食料+${food} 生産力+${production}`), hud(a, x, z));
        for (const [x, z] of [[2, 2], [2, 3]]) assert.ok(!/食料\+|ターンで成長/.test(hud(b, x, z)), "hidden from others: " + hud(b, x, z));

        const set = (fields) => {
            const t = tl(2, 2);
            Object.assign(t.city, fields);
            state.setTile(2, 2, t);
            mc.system.currentTick += 100;
        };
        set({ population: 2, housing: 2 });
        assert.match(hud(a, 2, 2), /住宅が上限/);
        set({ population: 40, housing: 50 });
        assert.match(hud(a, 2, 2), /食料不足/);

        // 見込みどおりのターンに人口が増えるか、実際に手番を進めて確かめる
        for (const foodStorage of [0, 3, 9]) {
            set({ population: 2, housing: 10, foodStorage, starvationTurns: 0, production: null });
            const { kind, turns } = T.getGrowthForecast("2,2", state.getTiles());
            assert.equal(kind, "growing");
            assert.ok(hud(a, 2, 2).includes(`あと${turns}ターンで成長`));
            for (let i = 1; i <= turns; i++) {
                assert.equal(tl(2, 2).city.population, 2, `too early at ${i}/${turns}`);
                T.forceEndTurn();
                T.forceEndTurn();
            }
            assert.equal(tl(2, 2).city.population, 3, `storage ${foodStorage}, ${turns} turns`);
        }
    },
    async "V11 the baton lights up reachable tiles and moves the unit where it is released"() {
        const baton = await g.L("unitBaton.js"), combat = await g.L("combat.js");
        start([a, b]);
        const unit = { ...P.PRODUCTION_DEFS.warrior, id: "warrior", ownerId: a.id, ownerName: "AA", hp: 100, maxHp: 100, movement: 2, movementRemaining: 2 };
        const t = tl(5, 5);
        t.combatUnit = unit;
        state.setTile(5, 5, t);
        const lit = new Set();
        let look = [5, 5];
        for (const p of [a, b]) Object.assign(p, {
            selectedSlotIndex: 1,
            getEntitiesFromViewDirection: () => [],
            getBlockFromViewDirection: () => look && { block: { location: { x: look[0] * 5 + 1, y: 0, z: look[1] * 5 + 3 } } },
            getHeadLocation: () => ({ x: 27, y: 21, z: 27 }),
            getViewDirection: () => ({ x: 0.5, y: -1, z: 0 }),
            spawnParticle: (id, l, v) => { if (v["variable.tint"].blue === 0.7) lit.add(`${Math.floor(l.x / 5)},${Math.floor(l.z / 5)}`); },
        });
        let tick;
        mc.system.runInterval = (f) => { tick = f; return 7; };
        const unitAt = (x, z) => tl(x, z).combatUnit?.id;

        baton.startBaton(b); // 手番ではない
        assert.ok(!baton.isUsingBaton(b));
        look = [1, 1]; // 部隊のいないマス
        baton.startBaton(a);
        assert.ok(!baton.isUsingBaton(a));

        look = [5, 5];
        const expected = combat.getReachablePositions(unit, 5, 5, state.getTiles(), state.getMapConfig(), 2);
        baton.startBaton(a);
        tick();
        assert.deepEqual([...lit].sort(), [...expected.keys()].sort(), "lit tiles are exactly the reachable ones");
        look = [10, 10]; // 届かないマスで放すと、やめる
        await baton.finishBaton(a);
        assert.equal(unitAt(5, 5), "warrior");
        assert.ok(!baton.isUsingBaton(a));

        look = [5, 5];
        baton.startBaton(a);
        a.selectedSlotIndex = 2; // 持ち替えると、やめる
        tick();
        assert.ok(!baton.isUsingBaton(a));

        baton.startBaton(a);
        look = null; // ブロックを調べられないほど遠いときは、視線と地面が交わるマス(x=37 → 7)
        await baton.finishBaton(a);
        await baton.finishBaton(a); // 放した通知が2回来ても、1回だけ動く
        assert.equal(unitAt(7, 5), "warrior");
        assert.equal(unitAt(5, 5), undefined);
        assert.equal(tl(7, 5).combatUnit.movementRemaining, 0);
    },
    async "V12 the baton shows the forecast only to its user, and attacks the enemy it is released on"() {
        const baton = await g.L("unitBaton.js"), i18n = await g.L("i18n.js");
        start([a, b]);
        const put = (p, x, z) => {
            const t = tl(x, z);
            t.combatUnit = { ...P.PRODUCTION_DEFS.warrior, id: "warrior", label: "戦士", ownerId: p.id, ownerName: p.name, combatStrength: 20, attackRange: 1, hp: 100, maxHp: 100, movement: 1, movementRemaining: 1 };
            state.setTile(x, z, t);
        };
        put(a, 5, 5);
        put(b, 6, 5);
        const shown = [];
        mc.world.primitiveShapesManager.addText = (t) => shown.push(t);
        let tick, look = [5, 5];
        mc.system.runInterval = (f) => { tick = f; return 7; };
        const enemyLit = new Set();
        Object.assign(a, {
            selectedSlotIndex: 0,
            getEntitiesFromViewDirection: () => [],
            getBlockFromViewDirection: () => ({ block: { location: { x: look[0] * 5 + 1, y: 0, z: look[1] * 5 + 3 } } }),
            spawnParticle: (id, l, v) => { if (v["variable.tint"].green === 0.2) enemyLit.add(`${Math.floor(l.x / 5)},${Math.floor(l.z / 5)}`); },
        });

        baton.startBaton(a); // 戦争していない相手は、攻撃できる敵に入らない
        tick();
        assert.equal(enemyLit.size, 0);
        look = [6, 5];
        await baton.finishBaton(a);
        assert.equal(tl(6, 5).combatUnit.hp, 100);

        D.declareWar(a, b);
        look = [5, 5];
        baton.startBaton(a);
        tick();
        assert.deepEqual([...enemyLit], ["6,5"]);
        look = [6, 5];
        tick();
        tick();
        assert.equal(shown.length, 1, "the text is written once while the aim stays");
        const [text] = shown;
        assert.deepEqual([text.defaultVisibleToAll, text.visibleTo], [false, [a]]);
        const words = String(text.text).replace(/§./g, "");
        assert.match(words, /戦士 100 → \d+〜\d+\n戦士 100 → \d+〜\d+\n.*倒せ.*\n反撃を受ける\n放すと攻撃/);
        let removed = 0;
        text.remove = () => removed++;
        await baton.finishBaton(a);
        assert.equal(removed, 1, "the text goes away on release");
        assert.ok(tl(6, 5).combatUnit.hp < 100, "attacked");
        assert.equal(tl(5, 5).combatUnit.movementRemaining, 0);
    },
    async "M1 map decorations keep the spots the game uses free, and add no yields"() {
        const mapGen = await g.L("mapGen.js"), shape = await g.L("tileShape.js");
        const N = 16;
        const config = { originX: 0, originZ: 0, ySurface: 0, width: N, height: N };
        const seen = new Set();
        for (const seed of [11, 22, 33]) {
            E.blocks.clear();
            const tiles = {};
            const result = await mapGen.generateMap(mc.world.getDimension("overworld"), { ...config, seed, useTickingArea: false, genSettings: state.getMapGenSettings() }, (x, z, type, resource) => { tiles[`${x},${z}`] = { type, resource }; });
            assert.equal(result.failedTiles.length, 0);
            assert.equal(Object.keys(tiles).length, N * N);
            for (const [key, id] of E.blocks) {
                const [x, y, z] = key.split(",").map(Number);
                const tile = tiles[`${Math.floor(x / 5)},${Math.floor(z / 5)}`];
                if (!tile || y < 0) continue;
                const [dx, dz] = [x % 5, z % 5];
                const at = `${id} at ${dx},${y},${dz} on ${tile.type}`;
                const resourceBlock = mapGen.RESOURCE_TYPES[tile.resource]?.block;
                if (/wheat|hay_block|iron_ore|gold_ore|magma/.test(id)) assert.ok(id === resourceBlock && dx === 1 && dz === 2, "yield block that is not the resource: " + at);
                if (y === 0) continue;
                seen.add(id);
                const hill = /stone|andesite|:snow$/.test(id) || id === resourceBlock;
                assert.ok(y <= (hill ? 5 : 8), "too high: " + at);
                if (hill) { assert.ok(tile.type.startsWith("mountain"), at); continue; }
                assert.ok(!(dx % 4 === 0 && dz % 4 === 0), "corner: " + at);
                if (!/_leaves/.test(id) || y <= 3) assert.ok(!(dx >= 3 && dz >= 3), "unit spot: " + at);
                if (/_log/.test(id)) assert.ok(["forest", "rainforest", "cold"].includes(tile.type), at);
            }
            // 伐採や都市の建設で、マスの木が残らない
            for (const key in tiles) shape.clearTrees(mc.world.getDimension("overworld"), config, ...key.split(",").map(Number));
            assert.ok(![...E.blocks.values()].some((id) => /log|leaves/.test(id)));
        }
        for (const id of ["short_grass", "cactus", "spruce_log", "oak_leaves", "jungle_log", "waterlily"]) assert.ok(seen.has("minecraft:" + id), id);
    },
    async "M2 terrain gathers into regions, keeps its shares, and follows the settings"() {
        const mapGen = await g.L("mapGen.js");
        const N = 24;
        const make = async (seed, biomes) => {
            const rows = Array.from({ length: N }, () => []);
            await mapGen.generateMap(mc.world.getDimension("overworld"), { originX: 0, originZ: 0, ySurface: 0, width: N, height: N, seed, useTickingArea: false, genSettings: { biomes, resourceChance: 25 } }, (x, z, type) => { rows[z][x] = type; });
            return rows;
        };
        const count = {}, south = { cold: [], desert: [] };
        let same = 0, pairs = 0;
        for (let seed = 1; seed <= 12; seed++) {
            const rows = await make(seed * 999);
            rows.forEach((row, z) => row.forEach((type, x) => {
                const name = type === "mountainRange" ? "mountain" : type;
                count[name] = (count[name] ?? 0) + 1;
                south[type]?.push(z);
                const next = row[x + 1];
                const plain = ["grassland", "forest", "rainforest", "desert", "cold"];
                if (!plain.includes(type) || !plain.includes(next)) return;
                pairs++;
                if (type === next) same++;
            }));
        }
        assert.ok(same / pairs > 0.5, `neighbours are alike: ${same / pairs}`); // バラバラに決めると約0.22
        const land = ["grassland", "forest", "rainforest", "desert", "cold", "mountain"];
        const total = land.reduce((sum, k) => sum + count[k], 0);
        const weights = land.reduce((sum, k) => sum + mapGen.TERRAIN_TYPES[k].weight, 0);
        for (const k of land) {
            const [share, wanted] = [count[k] / total, mapGen.TERRAIN_TYPES[k].weight / weights];
            assert.ok(Math.abs(share - wanted) < 0.06, `${k}: ${share.toFixed(2)} (wanted ${wanted.toFixed(2)})`);
        }
        const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
        assert.ok(mean(south.cold) < N * 0.42 && mean(south.desert) > N * 0.58, "cold in the north, desert in the south");

        const off = Object.fromEntries([...land, "sea", "river"].map((k) => [k, { enabled: k === "cold" }]));
        assert.ok((await make(5, off)).flat().every((t) => t === "cold"), "only the enabled terrain appears");
        for (const k in off) off[k].enabled = false;
        assert.ok((await make(5, off)).flat().every((t) => t === "grassland"), "falls back to grassland");
    },
    async "W1 everyone leaves, then a later player returns: the game resumes with income"() {
        await g.L("main.js");
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        const before = state.getTurnState();
        before.currentIndex = 0;
        before.turnNumber = 5;
        state.setTurnState(before);
        online();
        for (const f of E.subs["after.playerLeave"] ?? []) f({ playerId: "aa", playerName: "AA" });
        flush();
        assert.equal(state.getTurnState().waitingForPlayers, true);
        assert.equal(state.getTurnState().turnNumber, 5, "waiting does not advance the turn number");
        const spawn = (p) => {
            for (const f of E.subs["after.playerSpawn"] ?? []) f({ initialSpawn: true, player: p });
            flush();
        };
        online(c);
        spawn(c);
        assert.equal(state.getTurnState().waitingForPlayers, true, "a non-participant does not resume it");
        const goldBefore = b.getDynamicProperty("strategic_gold") ?? 0;
        // 退出で手番はBBに移って待っている。先に戻ったのは手番でないAA
        assert.equal(state.getTurnState().playerOrder[state.getTurnState().currentIndex], b.id);
        const aGold = a.getDynamicProperty("strategic_gold") ?? 0;
        online(a);
        spawn(a);
        const now = state.getTurnState();
        assert.equal(now.playerOrder[now.currentIndex], a.id);
        assert.equal(now.turnNumber, 6);
        assert.ok(!now.waitingForPlayers);
        assert.ok((a.getDynamicProperty("strategic_gold") ?? 0) > aGold, "turn-start income arrives");
        assert.equal(b.getDynamicProperty("strategic_gold") ?? 0, goldBefore);
        // もう一度入り直しても、収入は二重に入らない
        const once = a.getDynamicProperty("strategic_gold");
        spawn(a);
        assert.equal(a.getDynamicProperty("strategic_gold"), once);
        assert.ok(T.endTurn(a).ok);
    },
    async "W2 the civ that was waiting returns: same turn, income once"() {
        await g.L("main.js");
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 9, 9);
        online();
        for (const f of E.subs["after.playerLeave"] ?? []) f({ playerId: "aa", playerName: "AA" });
        flush();
        const turn = state.getTurnState();
        assert.equal(turn.playerOrder[turn.currentIndex], b.id);
        const gold = b.getDynamicProperty("strategic_gold") ?? 0;
        online(b);
        assert.ok(B.resumeWaitingTurnAuto().ok);
        assert.equal(state.getTurnState().playerOrder[state.getTurnState().currentIndex], b.id);
        assert.ok((b.getDynamicProperty("strategic_gold") ?? 0) > gold);
        assert.equal(B.resumeWaitingTurnAuto().ok, false);
    },
    async "W3 move list shows population only for cities whose details are visible"() {
        const { ActionFormData } = await import("@minecraft/server-ui");
        start([a, b]);
        settle(a, 2, 2);
        settle(b, 6, 6);
        assert.ok(D.declareWar(a, b).ok);
        const t = state.getTiles();
        t["6,6"].city.hp = 0;
        t["6,6"].combatUnit = null;
        t["5,6"].combatUnit = unit(a, { movement: 5, movementRemaining: 5 });
        state.setTiles(t);
        const turn = state.getTurnState();
        turn.currentIndex = 0;
        state.setTurnState(turn);
        at(a, 5, 6);
        // 「ユニットの移動」を押し、次に開いた移動先の一覧を全ページ読む(元のメニューの表示を調べる)
        a.setDynamicProperty("civ:menuStyle", "form");
        const seen = [];
        let labels = [];
        const proto = Object.getPrototypeOf(ActionFormData.prototype);
        proto.button = function (text) {
            labels.push(JSON.stringify(text));
            return this;
        };
        proto.show = function () {
            const mine = labels;
            labels = [];
            seen.push(...mine);
            const want = mine.findIndex((x) => x.includes("ユニットの移動") && !x.includes("宗教"));
            const next = mine.findIndex((x) => x.includes("次のページ"));
            const pick = want >= 0 ? want : next;
            return Promise.resolve(pick >= 0 ? { canceled: false, selection: pick } : { canceled: true });
        };
        await g.ui.openMainMenu(a);
        const own = seen.filter((x) => x.includes("(2, 2)") && x.includes("都市"));
        const enemy = seen.filter((x) => x.includes("(6, 6)") && x.includes("都市"));
        assert.ok(enemy.length > 0, "the enemy city is listed");
        assert.ok(enemy.every((x) => !x.includes("人口")), "enemy population is hidden");
        assert.ok(own.some((x) => x.includes("人口")), "own population is shown");
    },
    async "W4 names of district buildings under construction, and IDs in the help"() {
        const dis = await g.L("districts.js");
        assert.equal(dis.getDistrictConstructionDef({ kind: "building", id: "shrine" }), dis.getDistrictBuildingDef("shrine"));
        assert.equal(dis.getDistrictConstructionDef({ kind: "district", id: "campus" }), dis.getDistrictDef("campus"));
        for (const id of dis.getDistrictIds()) assert.equal(dis.getDistrictBuildingDef(id), null, "IDs do not overlap");
        start([a, b]);
        C.registerScriptCommands();
        a.sent.length = 0;
        for (const f of E.subs["sysafter.scriptEventReceive"] ?? []) f({ id: "civ:cmd", message: "help", sourceEntity: a });
        flush();
        const text = JSON.stringify(a.sent);
        const ids = [...P.getProductionIds(), ...F.getFacilityIds(), ...dis.getDistrictIds(), ...dis.getDistrictBuildingIds()];
        for (const id of [...ids, "/civ:research", "/civ:civic", "/civ:help"]) assert.ok(text.includes(id), id);
        assert.ok(!text.includes("${"));
    },
    async "X1 menu style: new menu by default, and switching both ways"() {
        const { ActionFormData } = await import("@minecraft/server-ui");
        const home = await g.L("homeMenu.js");
        start([a, b]);
        at(a, 2, 2);
        const proto = Object.getPrototypeOf(ActionFormData.prototype);
        const text = (v) => (typeof v === "string" ? v : (v?.rawtext ?? []).map((x) => x.text).join(""));
        let title = "";
        let labels = [];
        let plan = [];
        let titles = [];
        proto.title = function (t) {
            title = text(t);
            return this;
        };
        proto.button = function (t) {
            labels.push(text(t));
            return this;
        };
        proto.show = function () {
            const mine = labels;
            labels = [];
            titles.push(title);
            const want = plan.shift();
            const pick = want ? mine.findIndex((x) => x.includes(want)) : -1;
            if (want) assert.ok(pick >= 0, `${want} is on the screen`);
            return Promise.resolve(pick >= 0 ? { canceled: false, selection: pick } : { canceled: true });
        };
        const open = async (...steps) => {
            plan = steps;
            titles = [];
            await g.ui.openMainMenu(a);
            return titles;
        };
        const HOME = "§h§o§m§e";
        assert.equal(home.getMenuStyle(a), "home");
        assert.ok((await open())[0].startsWith(HOME), "new menu by default");
        assert.ok(!(await open("設定", "元のメニュー")).at(-1).startsWith("§h"), "back to the plain form");
        assert.equal(home.getMenuStyle(a), "form");
        assert.ok(!(await open())[0].startsWith("§"), "stays on the old menu");
        assert.ok((await open("新しいメニューに切り替える")).at(-1).startsWith(HOME));
        assert.ok((await open("設定", "チェストUI")).at(-1).startsWith("§c§h§e§s§t"));
        assert.equal(home.getMenuStyle(a), "chest");
        a.setDynamicProperty("civ:menuStyle", "trial"); // 試作のころに保存された値
        assert.equal(home.getMenuStyle(a), "home");
    },
    async "Y1 city map: predicted gains match what placing really gives"() {
        const view = await g.L("cityView.js");
        const districts = await g.L("districts.js");
        const { standInAt } = await g.L("homeMenu.js");
        const pg = await g.L("progression.js");
        const a = mk("a");
        const b = mk("b");
        start([a, b]);
        settle(a, 3, 3);
        settle(a, 7, 3);
        settle(b, 10, 10);
        for (const kind of ["technology", "civic"]) {
            const progress = pg.getProgressState(a, kind);
            progress.completed = Object.keys(pg.getDefinitions(kind));
            pg.saveProgressState(a, kind, progress);
        }
        // 価値が同じマスと違うマス、いろいろな地形と資源を混ぜる。人口は、全部のマスでは働けない数にする。
        const types = ["grassland", "mountain", "forest", "sea", "grassland", "desert", "mountainRange"];
        const resources = [null, "iron", null, "fish", "horse", "meteor", null];
        const tiles = state.getTiles();
        let n = 0;
        for (let x = 1; x <= 9; x++) for (let z = 1; z <= 5; z++) {
            const tile = tiles[`${x},${z}`];
            if (tile.city) continue;
            const i = (x * 3 + z * 5) % 7;
            Object.assign(tile, { type: types[i], resource: resources[i], foodYield: i % 3, productionYield: (i + 1) % 2, ownerId: "a", ownerName: "A" });
            if (n++ % 6 === 0) tile.facility = { id: "quarry", label: "Q" };
        }
        for (const key of ["3,3", "7,3"]) Object.assign(tiles[key].city, { population: 5, workerUnits: [3], production: null, districtConstruction: null });
        state.setTiles(tiles);
        const before = JSON.stringify(state.getTiles());
        const reset = () => state.setTiles(JSON.parse(before));
        const total = () => {
            const sum = {};
            for (const key of ["3,3", "7,3"]) for (const [y, v] of Object.entries(T.getCityCurrentYields(key, state.getTiles()))) if (!y.startsWith("_")) sum[y] = (sum[y] ?? 0) + v;
            return sum;
        };
        const tools = view.getPlacementTools(a, "3,3", state.getTiles());
        let checked = 0;
        for (const tool of [...tools.facilities, ...tools.districts]) {
            reset();
            const options = view.getPlacementOptions(a, "3,3", state.getTiles(), tool);
            assert.equal(JSON.stringify(state.getTiles()), before, "the preview changes nothing");
            for (const [key, option] of options) {
                if (!option.ok) continue;
                reset();
                const old = total();
                const there = standInAt(a, state.getMapConfig(), ...key.split(",").map(Number));
                assert.ok((tool.kind === "facility" ? C.cmdInstallFacility(there, tool.id) : C.cmdStartDistrict(there, tool.id)).ok, `${tool.id} at ${key}`);
                if (tool.kind === "district") {
                    districts.tickDistrictConstruction(tl(3, 3).city, 9999, state.getTiles(), "a");
                    save();
                }
                const now = total();
                for (const y in now) assert.equal(option.gain[y] ?? 0, now[y] - old[y], `${tool.id} at ${key}: ${y}`);
                checked++;
            }
        }
        assert.ok(checked > 40, `checked ${checked}`);
    },
    async "Y2 city map: choose a facility, choose a lit tile, build it from afar"() {
        const { ActionFormData } = await import("@minecraft/server-ui");
        const proto = Object.getPrototypeOf(ActionFormData.prototype);
        const raw = (v) => (typeof v === "string" ? v : (v?.rawtext ?? []).map((x) => x.text).join("")).replace(/\u0001([^\u0002]*)\u0002[^\u0003]*\u0003/g, "$1").replace(/§./g, "");
        let labels = [];
        let plan = [];
        let last = [];
        proto.title = proto.body = function () { return this; };
        proto.button = function (text) { labels.push(raw(text)); return this; };
        proto.show = () => {
            last = labels;
            labels = [];
            const want = plan.shift();
            const selection = typeof want === "string" ? last.lastIndexOf(want) : want;
            if (want !== undefined) assert.ok(selection >= 0, `${want} is on the screen`);
            return Promise.resolve(want === undefined ? { canceled: true } : { canceled: false, selection });
        };
        const { openCityView } = await g.L("cityView.js");
        const pg = await g.L("progression.js");
        const a = mk("a");
        const b = mk("b");
        start([a, b]);
        settle(a, 3, 3);
        settle(b, 10, 10);
        Object.assign(tl(4, 3), { ownerId: "a", ownerName: "A" });
        Object.assign(tl(5, 3), { type: "mountain" });
        Object.assign(tl(3, 3).city, { population: 3, workerUnits: [] });
        save();
        const open = async (...steps) => {
            plan = steps;
            await openCityView(a, state.getMapConfig(), 3, 3);
        };
        // 都市の土地は (2〜4, 2〜4) の中にあるので、地図の左上は (0,0)。マス(4,3)は 3×7+4 番。
        const slot = 3 * 7 + 4;
        tl(3, 3).city.workerUnits = [3];
        save();
        await open("採石場", slot);
        assert.equal(last[slot], "+2", "the gain is shown before the research is done");
        assert.ok(!last.includes("ここに置く"), "not researched, no button");
        const progress = pg.getProgressState(a, "technology");
        progress.completed = ["mining"];
        pg.saveProgressState(a, "technology", progress);
        tl(3, 3).city.workerUnits = [];
        save();
        await open("採石場", slot);
        assert.equal(last[slot], "+2", "one mountain, doubled by the yield multiplier");
        assert.ok(!last.includes("ここに置く"), "no worker, no button");
        tl(3, 3).city.workerUnits = [3];
        save();
        at(a, 9, 9);
        await open("採石場", slot, "ここに置く");
        assert.equal(tl(4, 3).facility?.id, "quarry");
        assert.equal(tl(9, 9).facility, undefined, "not where the player stands");
        assert.deepEqual(tl(3, 3).city.workerUnits, [2]);
        plan = ["都市の地図", "戻る"]; // 自分の土地でない(9,9)からも開ける
        await g.ui.openMainMenu(a);
        assert.equal(plan.length, 0);
        Object.assign(tl(3, 4), { ownerId: "a", ownerName: "A" });
        save();
        T.endTurn(a);
        await open("採石場", slot + 6);
        assert.match(last[slot + 6], /^\+?\d/, "the tile fits");
        assert.ok(!last.includes("ここに置く"), "not on another civ's turn");
    },
    async "Y3 city map: claim a tile from afar, with the usual cost and limits"() {
        const { ActionFormData } = await import("@minecraft/server-ui");
        const proto = Object.getPrototypeOf(ActionFormData.prototype);
        const raw = (v) => (typeof v === "string" ? v : (v?.rawtext ?? []).map((x) => x.text).join("")).replace(/\u0001([^\u0002]*)\u0002[^\u0003]*\u0003/g, "$1").replace(/§./g, "");
        const CLAIM = "領有(人口-1)";
        let labels = [];
        let plan = [];
        let last = [];
        proto.title = proto.body = function () { return this; };
        proto.button = function (text) { labels.push(raw(text)); return this; };
        proto.show = () => {
            last = labels;
            labels = [];
            const want = plan.shift();
            const selection = typeof want === "string" ? last.lastIndexOf(want) : want;
            if (want !== undefined) assert.ok(selection >= 0, `${want} is on the screen`);
            return Promise.resolve(want === undefined ? { canceled: true } : { canceled: false, selection });
        };
        const { openCityView } = await g.L("cityView.js");
        const a = mk("a");
        const b = mk("b");
        start([a, b]);
        settle(a, 3, 3);
        settle(b, 10, 10);
        tl(3, 3).city.population = 3;
        save();
        at(a, 9, 9);
        const open = async (...steps) => {
            plan = steps;
            await openCityView(a, state.getMapConfig(), 3, 3);
        };
        // 土地は都心だけなので、地図の左上は (0,0)。
        const slot = (x, z) => z * 7 + x;
        await open(slot(6, 3));
        assert.ok(!last.includes(CLAIM), "too far from the territory");
        await open(slot(3, 3));
        assert.ok(!last.includes(CLAIM), "already owned");
        await open("牧場", slot(4, 3), CLAIM);
        assert.equal(tl(4, 3).ownerId, "a");
        assert.equal(tl(9, 9).ownerId, null, "not where the player stands");
        assert.equal(tl(3, 3).city.population, 2);
        assert.match(last[slot(4, 3)], /^\+/, "the claimed tile lights up for the chosen facility");
        await open(slot(4, 4), CLAIM, slot(5, 3));
        assert.equal(tl(3, 3).city.population, 1);
        assert.ok(!last.includes(CLAIM), "population 1 cannot pay");
        tl(3, 3).city.population = 5;
        save();
        T.endTurn(a);
        await open(slot(5, 3));
        assert.ok(!last.includes(CLAIM), "not on another civ's turn");
    },
};
// ---- 戦闘の予測
Object.assign(tests, {
    async "Z1 combat forecast: every real result falls inside the predicted range"() {
        const K = await g.L("combat.js");
        const view = await g.L("battleView.js");
        const a = mk("a");
        const b = mk("b");
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 6, 5);
        D.declareWar(a, b);
        const unit = (id, owner, hp) => Object.assign(P.PRODUCTION_DEFS[id].createUnit(owner, owner.toUpperCase()), { hp });
        const random = Math.random;
        let checked = 0;
        for (const mine of ["warrior", "archer", "spearman", "horseman", "catapult"]) for (const foe of ["warrior", "archer", "horseman", "city", "walled", "garrison"]) for (const [myHp, foeHp] of [[100, 100], [20, 100], [100, 15]]) {
            const isCity = ["city", "walled", "garrison"].includes(foe);
            const target = isCity ? [6, 5] : [5, 6];
            const from = K.getAttackRange(unit(mine, "a", 100)) > 1 ? [4, 4] : [5, 5];
            const place = () => {
                const all = state.getTiles();
                for (const key in all) all[key].combatUnit = null;
                all[from.join()].combatUnit = unit(mine, "a", myHp);
                all["4,6"].combatUnit = unit("warrior", "a", 100); // 包囲ボーナス
                Object.assign(all["6,5"].city, { hp: foeHp * 2, wall: foe === "walled", wallHp: 5 });
                if (foe === "garrison") all["6,5"].combatUnit = unit("archer", "b", 50);
                if (!isCity) all[target.join()].combatUnit = unit(foe, "b", foeHp);
                state.setTiles(all);
            };
            place();
            const before = JSON.stringify(state.getTiles());
            const forecast = view.getBattleTargets(a, tl(...from).combatUnit, ...from, state.getTiles(), state.getMapConfig()).find((t) => t.key === target.join()).preview;
            assert.equal(JSON.stringify(state.getTiles()), before, "the forecast changes nothing");
            const seen = { target: [], attacker: [], wall: [] };
            let kills = 0;
            let deaths = 0;
            const rolls = [0, 0.13, 0.37, 0.5, 0.71, 0.94, 1 - 1e-9];
            for (const first of rolls) for (const counter of rolls) {
                place();
                const queue = [first, counter];
                Math.random = () => queue.shift() ?? 0.5;
                const mineNow = tl(...from).combatUnit;
                const foeNow = isCity ? tl(...target).city : tl(...target).combatUnit;
                const done = isCity ? C.cmdAttackCity(a, ...from, ...target) : C.cmdAttackCombatUnit(a, ...from, ...target);
                Math.random = random;
                assert.ok(done.ok);
                seen.target.push(Math.max(0, foeNow.hp));
                seen.attacker.push(Math.max(0, mineNow.hp));
                if (foe === "walled") seen.wall.push(foeNow.wallHp);
                if (foeNow.hp <= 0) kills++;
                if (mineNow.hp <= 0) deaths++;
            }
            const label = `${mine}(${myHp}) -> ${foe}(${foeHp})`;
            const ends = (list) => [Math.min(...list), Math.max(...list)];
            assert.deepEqual(forecast.targetHp, ends(seen.target), `${label}: target`);
            assert.deepEqual(forecast.attackerHp, ends(seen.attacker), `${label}: attacker`);
            if (foe === "walled") assert.deepEqual(forecast.wallHp, ends(seen.wall), `${label}: wall`);
            for (const [chance, count] of [[forecast.killChance, kills], [forecast.deathChance, deaths]]) {
                assert.equal(chance === 1, count === rolls.length ** 2, `${label}: certain`);
                assert.equal(chance === 0, count === 0, `${label}: impossible`);
            }
            checked++;
        }
        assert.equal(checked, 90);
    },
    async "Z2 combat forecast: opens from the menu, attacks the chosen enemy, shows the result"() {
        const { ActionFormData } = await import("@minecraft/server-ui");
        const proto = Object.getPrototypeOf(ActionFormData.prototype);
        const raw = (v) => (typeof v === "string" ? v : (v?.rawtext ?? []).map((x) => x.text).join("")).replace(/\u0001([^\u0002]*)\u0002[^\u0003]*\u0003/g, "$1").replace(/§./g, "");
        let labels = [];
        let plan = [];
        let last = [];
        let body = "";
        proto.title = function () { return this; };
        proto.body = function (text) { body = raw(text); return this; };
        proto.button = function (text) { labels.push(raw(text)); return this; };
        proto.show = () => {
            last = labels;
            labels = [];
            const want = plan.shift();
            const selection = typeof want === "string" ? last.findIndex((x) => x.split("\n")[0] === want) : want;
            if (want !== undefined) assert.ok(selection >= 0, `${want} is on the screen`);
            return Promise.resolve(want === undefined ? { canceled: true } : { canceled: false, selection });
        };
        const a = mk("a");
        const b = mk("b");
        start([a, b]);
        settle(a, 1, 1);
        settle(b, 10, 10);
        const put = (id, owner, x, z, hp) => (tl(x, z).combatUnit = Object.assign(P.PRODUCTION_DEFS[id].createUnit(owner, owner.toUpperCase()), { hp }));
        put("archer", "a", 5, 5, 100);
        put("warrior", "b", 5, 6, 100);
        put("warrior", "b", 7, 5, 5);
        save();
        at(a, 5, 5);
        const open = async (...steps) => {
            plan = steps;
            await g.ui.openMainMenu(a);
        };
        await open("攻撃");
        assert.ok(!last.includes("攻撃する"), "not at war");
        D.declareWar(a, b);
        await open("攻撃");
        assert.match(body, /確実に倒せる/, "the sure kill comes first");
        assert.match(body, /反撃なし/);
        // 地図の左上は (2,2)。マス(5,6)は 4×7+3 番。
        await open("攻撃", 4 * 7 + 3);
        assert.match(body, /倒せない/);
        assert.equal(tl(5, 6).combatUnit.hp, 100, "nothing happens until the attack button");
        // 半角の % はMinecraftの画面で消えるので、見込みは全角で出す。
        let chances = 0;
        for (let hp = 5; hp <= 60; hp += 5) {
            tl(5, 6).combatUnit.hp = hp;
            await open("攻撃", 4 * 7 + 3);
            assert.ok(!body.includes("%"), body);
            if (/見込み 約\d+％/.test(body)) chances++;
        }
        assert.ok(chances > 0, "a partial chance is shown with a sign");
        tl(5, 6).combatUnit.hp = 100;
        await open("攻撃", 4 * 7 + 3, "次の相手", "攻撃する");
        assert.equal(tl(7, 5).combatUnit, null);
        assert.equal(tl(5, 6).combatUnit.hp, 100);
        assert.match(body, /敵を倒しました/);
        assert.ok(!last.includes("攻撃する"), "one attack per turn");
    },
});

// ---- 勝利レース
Object.assign(tests, {
    async "Z3 victory race: the countdowns reach 0 exactly when the match is won, scores add up"() {
        const R = await g.L("religion.js");
        state.setMatchSettings({ logsEnabled: false });
        const [a, b, c, d] = ["a", "b", "c", "d"].map(mk);
        start([a, b, c]);
        assert.ok(T.getVictoryRace(), "3 civs");
        settle(a, 1, 1);
        settle(b, 9, 9);
        const civ = (id) => T.getVictoryRace().civs.find((x) => x.id === id);
        assert.deepEqual([civ("c").alive, civ("c").score, T.getVictoryRace().aliveCount], [false, 0, 2], "no city yet");
        tech(a, "mining");
        for (const s of T.getCivScores()) {
            assert.equal(s.cityPoints + s.populationPoints + s.progressPoints, s.score);
            assert.equal(civ(s.id).score, s.score);
        }
        assert.equal(civ("a").progressPoints, 3);
        settle(c, 1, 9);

        // 宗教: 広まった国の数と、勝つまでの残りターン
        assert.equal(civ("a").founded, false);
        R.foundReligion(a);
        assert.deepEqual([civ("a").founded, civ("a").followers], [true, 0]);
        const press = (...spots) => {
            for (const [x, z] of spots) R.applySacredSitePressure(tl(x, z).city, "a");
            save();
        };
        press([1, 1], [9, 9]);
        assert.equal(civ("a").followers, 2);
        assert.equal(T.getVictoryRace().hold, null);
        press([1, 9]);
        const turn = state.getTurnState();
        turn.turnNumber = 47;
        state.setTurnState(turn);
        const cycle = () => {
            for (const p of [a, b, c]) {
                if (!state.getTurnState().started) return;
                for (const key of ["1,1", "9,9", "1,9"]) tl(...key.split(",")).city.foodStorage = 50;
                T.endTurn(p);
            }
        };
        const countdown = (read) => {
            const seen = [];
            for (let i = 0; i < 20; i++) {
                cycle();
                if (!state.getTurnState().started) return seen;
                seen.push(read());
            }
            return seen;
        };
        const faith = countdown(() => T.getVictoryRace().hold?.turnsLeft);
        assert.equal(T.getVictoryRace(), null, "won, so there is no race left");
        assert.equal(faith.at(-1), 1);
        faith.slice(1).forEach((n, i) => assert.equal(n, faith[i] - 1));

        // 宇宙: 作りかけ、打ち上げ、到着
        start([a, b, c]);
        settle(a, 1, 1);
        settle(b, 9, 9);
        settle(c, 1, 9);
        tl(9, 9).city.spaceStage = 1;
        tl(9, 9).city.production = { id: "moonLanding", progress: 0, cost: 9999 };
        assert.deepEqual([civ("b").space.stage, civ("b").space.working, civ("b").space.turnsLeft], [1, true, null]);
        Object.assign(tl(9, 9).city, { production: null, spaceStage: 3, spaceLaunchTurn: state.getTurnState().turnNumber });
        save();
        const ship = countdown(() => civ("b").space.turnsLeft);
        assert.deepEqual(ship, [5, 4, 3, 2, 1]);
        start([a, b, c]);
        assert.equal(T.getVictoryRace().allianceAllowed, false);
        start([a, b, c, d]);
        for (const [p, x, z] of [[a, 1, 1], [b, 9, 9]]) settle(p, x, z);
        assert.equal(T.getVictoryRace().allianceAllowed, true);
        start([a]);
        assert.equal(T.getVictoryRace(), null, "alone, there is nothing to race");
    },
    async "Z4 victory race: opens from the menu, warns about the nearest loss first, pages past 8 civs"() {
        const { ActionFormData } = await import("@minecraft/server-ui");
        const proto = Object.getPrototypeOf(ActionFormData.prototype);
        const raw = (v) => (typeof v === "string" ? v : (v?.rawtext ?? []).map((x) => x.text).join("")).replace(/\u0001([^\u0002]*)\u0002[^\u0003]*\u0003/g, "$1").replace(/§./g, "");
        let labels = [];
        let plan = [];
        const screens = [];
        let body = "";
        proto.title = function () { return this; };
        proto.body = function (text) { body = raw(text); return this; };
        proto.button = function (text) { labels.push(raw(text)); return this; };
        proto.show = () => {
            screens.push({ labels, body });
            const want = plan.shift();
            const selection = want === undefined ? -1 : labels.findIndex((x) => x.split("\n")[0] === want);
            if (want !== undefined) assert.ok(selection >= 0, `${want} is on the screen`);
            labels = [];
            return Promise.resolve(want === undefined ? { canceled: true } : { canceled: false, selection });
        };
        const open = async (...steps) => {
            plan = steps;
            screens.length = 0;
            await g.ui.openMainMenu(ps[0]);
        };
        const ps = "abcdefghi".split("").map(mk);
        start(ps);
        const spots = [[1, 1], [9, 9], [1, 9]];
        spots.forEach(([x, z], i) => settle(ps[i], x, z));
        at(ps[0], 1, 1);
        tl(1, 1).city.population = 2;
        tl(9, 9).city.population = 6;
        Object.assign(tl(1, 9).city, { spaceStage: 3, spaceLaunchTurn: state.getTurnState().turnNumber });
        save();
        await open("勝利レース", "次へ", "次へ", "戻る");
        assert.equal(screens.length, 5, "home, page 1, page 2, page 1 again, home");
        const [, first, second] = screens;
        assert.equal(first.labels.length, 93);
        assert.deepEqual([first.labels[2], second.labels[2]], ["B", "I"], "sorted by score, then the civs without a city");
        assert.match(first.body.split("\n")[0], /Cの宇宙船があと6ターンで到着.*\(1, 9\)の占領/);
        assert.match(first.body, /1位のBまであと8点/);
        assert.ok(first.body.split("\n").length <= 4);
        assert.ok(!first.labels.join("").includes("%"));
        start([ps[0]]);
        await open();
        assert.ok(!screens[0].labels.includes("勝利レース"), "not in a match alone");
    },
});

// ---- 戻る。メニューを自動でたどり、どの画面からも1つ前へ帰れることを確かめる。
const MENU_STYLES = [["home", undefined], ["home", "list"], ["form", "monitor"], ["form", "list"]];
for (const [style, unitStyle] of MENU_STYLES) Object.assign(tests, {
    async [`Z5 menus (${style}, ${unitStyle ?? "default"}): every screen can go back exactly one step`]() {
        const ui = await import("@minecraft/server-ui");
        const plain = (v) => (typeof v === "string" ? v : (v?.rawtext ?? []).map((x) => x.text).join("")).replace(/\u0001([^\u0002]*)\u0002[^\u0003]*\u0003/g, "$1").replace(/§./g, "").replace(/^stack#\d+dur#\d+/, "");
        const BACK = /^(« )?(戻る|キャンセル|やめる)(\n|$)/;
        // 入力の画面には、戻るボタンを置けない。閉じたら1つ前へ帰ればよい。
        const screens = [];
        let plan = [];
        const kinds = [["ActionFormData", "action"], ["MessageFormData", "message"], ["ModalFormData", "modal"]];
        for (const [name, kind] of kinds) {
            const proto = ui[name].prototype;
            const data = new WeakMap();
            const of = (form) => data.get(form) ?? data.set(form, { kind, title: "", labels: [] }).get(form);
            const chain = (method, run) => (proto[method] = function (...args) { run?.(of(this), ...args); return this; });
            chain("title", (d, t) => (d.title = plain(t)));
            chain("body");
            for (const method of ["button", "button1", "button2"]) chain(method, (d, t) => d.labels.push(plain(t)));
            for (const method of ["textField", "slider", "toggle", "dropdown", "submitButton", "label", "header", "divider"]) chain(method);
            proto.show = function () {
                const shown = of(this);
                screens.push(shown);
                const pick = plan.shift();
                return Promise.resolve(typeof pick === "number" ? { canceled: false, selection: pick } : { canceled: true });
            };
        }
        const R = await g.L("religion.js");
        const random = Math.random;
        let spot;
        const world = () => {
            Math.random = () => 0.5; // 都市の名前をいつも同じにする
            const ps = ["a", "b"].map(mk);
            const [a, b] = ps;
            a.playerPermissionLevel = 2;
            start(ps);
            settle(a, 5, 5);
            settle(b, 9, 9);
            tech(a, "mining", "archery");
            for (const [id, owner, x, z] of [["archer", "a", 5, 5], ["warrior", "a", 4, 4], ["warrior", "b", 5, 6]]) tl(x, z).combatUnit = P.PRODUCTION_DEFS[id].createUnit(owner, owner.toUpperCase());
            const city = tl(5, 5).city;
            Object.assign(city, { wall: true, wallHp: 50, missiles: 1, population: 5, faithStorage: 500, shrine: true });
            city.airbase = { units: [P.PRODUCTION_DEFS.bomber.createUnit("a", "A")] };
            save();
            D.declareWar(a, b);
            D.sendRequest(b, a, "peace");
            R.foundReligion(a);
            for (const x of [4, 6]) Object.assign(tl(x, 5), { ownerId: "a", ownerName: "A", belongsToCityKey: "5,5" });
            tl(4, 5).district = { id: "campus", label: "campus", ownerId: "a", ownerName: "A" };
            tl(4, 5).religiousUnit = { ...R.getReligiousUnitDef("apostle"), id: "apostle", ownerId: "a", ownerName: "A", movementRemaining: 2 };
            save();
            at(a, ...spot);
            Math.random = random;
            return a;
        };
        const settleForms = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };
        const run = async (steps) => {
            const a = world();
            a.setDynamicProperty("civ:menuStyle", style);
            a.setDynamicProperty("civ:unitActionUiStyle", unitStyle);
            screens.length = 0;
            plan = [...steps];
            await g.ui.openMainMenu(a);
            await settleForms();
            return [...screens];
        };
        // 押すと試合や表示の形が変わるもの。画面のつながりとは関係ない。
        const SKIP = /リセット|へ切替|手番を飛ばす|手番を強制|ターン終了|ターンを終了|切り替え|元のメニュー|チェストUIに|^チェストUI$|選び方切替|Language|言語|即勝利|即座に勝利|^(前へ|次へ|西|北|南|東)|◀|▲|▼|▶|ページ/;
        const same = (x, y) => x.kind === y.kind && x.title.split("\n")[0] === y.title.split("\n")[0];
        const problems = [];
        const seen = new Set();
        let count = 0;
        const visit = async (path, parents) => {
            const shown = parents.at(-1);
            let labels = shown.labels.map((text, i) => ({ text, i })).filter((x) => x.text.trim() && !SKIP.test(x.text) && !BACK.test(x.text));
            // マスを並べた画面は、最初の2マスと、下の操作の列だけ試す
            if (shown.labels.length >= 60) labels = [...labels.slice(0, 2), ...labels.slice(2).filter((x) => x.i >= shown.labels.length - 15)];
            const tried = new Set();
            for (const { text, i } of labels) {
                // 同じ種類のボタン(マスや国)は1つだけ試す
                const sort = text.replace(/[-+]?\d+/g, "0");
                if (tried.has(sort)) continue;
                tried.add(sort);
                const steps = [...path, i];
                const now = await run(steps);
                const next = now[steps.length];
                if (!next || parents.some((x) => same(x, next))) continue; // 閉じた・通ってきた画面へ戻った
                const id = `${shown.title.split("\n")[0]}|${next.kind}|${next.title.split("\n")[0]}`;
                if (seen.has(id)) continue;
                seen.add(id);
                count++;
                const back = next.labels.findIndex((x) => BACK.test(x));
                const where = `${shown.title.split("\n")[0]} > ${next.title.split("\n")[0]}`;
                if (next.kind !== "modal" && back < 0) {
                    problems.push(`${where}: no back button`);
                    continue;
                }
                const after = (await run([...steps, next.kind === "modal" ? "close" : back]))[steps.length + 1];
                if (!after || !same(after, shown)) problems.push(`${where}: back leads to ${after ? after.title.split("\n")[0] : "nothing"}`);
                if (steps.length < 5) await visit(steps, [...parents, next]);
            }
        };
        // 都市・区域と宗教ユニットのいるマス・空いた自分のマス
        for (spot of [[5, 5], [4, 5], [6, 5]]) await visit([], [(await run([]))[0]]);
        if (process.env.SHOW_MENUS) console.log(`${count}\n${[...seen].join("\n")}\n---\n${problems.join("\n")}`);
        assert.deepEqual(problems, []);
        assert.ok(count > 25, `${count} screens`);
    },
});

Object.assign(tests, {
    async "Z6 menus: leaving the admin list keeps the civ being controlled"() {
        const { ActionFormData } = await import("@minecraft/server-ui");
        const proto = ActionFormData.prototype;
        const plain = (v) => (typeof v === "string" ? v : (v?.rawtext ?? []).map((x) => x.text).join("")).replace(/\u0001([^\u0002]*)\u0002[^\u0003]*\u0003/g, "$1").replace(/§./g, "");
        const a = mk("a");
        a.playerPermissionLevel = 2;
        map();
        online(a);
        const other = civs.addVirtualCiv(a, "Second");
        state.setTurnState({ turnNumber: 1, playerOrder: ["a", other.id], currentIndex: 0, started: false });
        assert.ok(T.startGame().ok);
        assert.ok(civs.setActiveCivId(a, other.id).ok);
        at(a, 5, 5);
        const titles = [];
        let labels = [];
        const plan = ["管理者", "マップ", "戻る", "戻る"];
        proto.title = function (t) { titles.push(plain(t)); return this; };
        proto.button = function (t) { labels.push(plain(t).replace(/^stack#\d+dur#\d+/, "")); return this; };
        proto.show = () => {
            const want = plan.shift();
            const selection = labels.findIndex((x) => x.split("\n")[0] === want);
            assert.ok(want === undefined || selection >= 0, `${want} in ${labels.filter(Boolean)}`);
            labels = [];
            return Promise.resolve(want === undefined ? { canceled: true } : { canceled: false, selection });
        };
        await g.ui.openMainMenu(civs.getActingPlayer(a));
        assert.equal(plan.length, 0);
        assert.match(titles.at(-1), /操作中 Second/);
    },
});

// ---- ユニットの3Dモデル(testapia_models)

const MODELS = new URL("../testapia_models/", import.meta.url);
const modelJson = (file) => JSON.parse(fs.readFileSync(new URL(file, MODELS), "utf8"));
const modelNames = fs.readdirSync(new URL("entity/", MODELS)).map((f) => f.split(".")[0]);

Object.assign(tests, {
    async "M1 models: every file a model refers to exists and matches"() {
        assert.ok(modelNames.length >= 12);
        for (const n of modelNames) {
            const d = modelJson(`entity/${n}.entity.json`)["minecraft:client_entity"].description;
            const geo = modelJson(`models/entity/${n}.geo.json`)["minecraft:geometry"][0];
            const server = JSON.parse(fs.readFileSync(new URL(`../testapia/entities/${n}.entity.json`, MODELS), "utf8"));
            assert.equal(server["minecraft:entity"].description.identifier, d.identifier, n);
            assert.equal(geo.description.identifier, d.geometry.default, n);
            const png = fs.readFileSync(new URL(d.textures.default + ".png", MODELS));
            assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [geo.description.texture_width, geo.description.texture_height], n);
            const bones = new Set(geo.bones.map((b) => b.name));
            const anims = d.animations ? modelJson(`animations/${n}.animation.json`).animations : {};
            for (const id of Object.values(d.animations ?? {})) {
                assert.ok(anims[id], id);
                for (const b of Object.keys(anims[id].bones)) assert.ok(bones.has(b), `${id}: ${b}`);
            }
        }
    },

    async "M2 models: animations repeat without a jump"() {
        for (const n of modelNames) {
            if (!fs.existsSync(new URL(`animations/${n}.animation.json`, MODELS))) continue;
            for (const [id, a] of Object.entries(modelJson(`animations/${n}.animation.json`).animations)) {
                for (const [, speed] of JSON.stringify(a.bones).matchAll(/query\.anim_time \* (-?[\d.]+)/g)) {
                    const turns = (Number(speed) * a.animation_length) / 360;
                    assert.ok(Math.abs(turns - Math.round(turns)) < 1e-6, `${id}: ${speed} x ${a.animation_length}s`);
                }
            }
        }
    },

    async "M3 models: faces follow the Bedrock convention"() {
        for (const n of modelNames) {
            for (const b of modelJson(`models/entity/${n}.geo.json`)["minecraft:geometry"][0].bones)
                for (const c of b.cubes ?? [])
                    for (const [face, { uv_size: s }] of Object.entries(c.uv)) {
                        const vertical = face === "up" || face === "down";
                        assert.ok(vertical ? s[0] > 0 && s[1] < 0 : s[0] < 0 && s[1] > 0, `${n} ${face} ${s}`);
                    }
        }
        // 戦車の履帯は、外側(xが大きい側 = Bedrockでは west)に転輪の絵、内側に単色が付く。
        const tank = modelJson("models/entity/tank.geo.json")["minecraft:geometry"][0];
        const track = tank.bones.find((b) => b.name === "hull").cubes.find((c) => c.origin[0] === 6 && c.size[2] === 26);
        assert.deepEqual(track.uv.west.uv_size, [-26, 5]);
        assert.deepEqual(track.uv.east.uv_size, [-4, 4]);
    },

    async "M4 models: a model that was unloaded is not shown twice"() {
        const a = mk("a");
        map();
        online(a);
        const models = await g.L("unitModels.js");
        const dim = mc.world.getDimension("overworld");
        const alive = [];
        let far = false;
        let next = 1;
        dim.getEntities = ({ type }) => alive.filter((e) => e.isValid && e.typeId === type);
        dim.spawnEntity = (typeId, location) => {
            if (far) throw new Error("unloaded");
            const e = { id: String(next++), typeId, location, isValid: true, teleport() {} };
            e.remove = () => {
                if (!e.isValid) throw new Error("invalid");
                e.isValid = false;
                alive.splice(alive.indexOf(e), 1);
            };
            alive.push(e);
            return e;
        };
        const load1 = (e) => {
            e.isValid = true;
            for (const f of E.subs["after.entityLoad"]) f({ entity: e });
            flush();
        };
        const sync = () => {
            mc.system.currentTick += 100;
            models.syncUnitModels();
        };
        const put = (key, unit) => {
            const t = state.getTiles();
            t[key].combatUnit = unit;
            state.setTiles(t);
        };

        put("3,3", { id: "tank", hp: 100, ownerId: "a" });
        sync();
        assert.equal(alive.length, 1);

        // 離れて戻っただけなら、同じモデルをそのまま使う
        const first = alive[0];
        first.isValid = false;
        load1(first);
        sync();
        assert.deepEqual(alive.map((e) => e.id), [first.id]);

        // 離れている間に同期が走っても、戻ったときに1つだけになる
        first.isValid = false;
        far = true;
        put("5,5", { id: "warrior", hp: 100, ownerId: "a" });
        sync();
        far = false;
        load1(first);
        sync();
        assert.deepEqual(alive.map((e) => e.typeId).sort(), ["civ:tank", "civ:warrior"]);

        // 離れている間に居なくなったユニットのモデルは、戻ったときに消える
        const tank = alive.find((e) => e.typeId === "civ:tank");
        tank.isValid = false;
        put("3,3", null);
        sync();
        load1(tank);
        sync();
        assert.deepEqual(alive.map((e) => e.typeId), ["civ:warrior"]);

        // ほかのエンティティには触らない
        const cow = dim.spawnEntity("minecraft:cow", { x: 0, y: 0, z: 0 });
        load1(cow);
        assert.ok(cow.isValid);
    },

    async "M5 models: land units stand clear of flags, trees and mountain steps"() {
        const a = mk("a");
        map();
        online(a);
        const models = await g.L("unitModels.js");
        const dim = mc.world.getDimension("overworld");
        const spawned = {};
        const moves = [];
        dim.spawnEntity = (typeId, location) => {
            const e = { id: typeId, typeId, location, isValid: true, remove() {}, teleport(l) { e.location = l; moves.push(l.y); } };
            spawned[typeId] = e;
            return e;
        };
        const set = (x, y, z, id) => dim.getBlock({ x, y, z }).setType(id);
        const t = state.getTiles();
        const unit = (id) => ({ id, hp: 100, ownerId: "a" });
        t["0,0"].combatUnit = unit("tank"); // 旗のあるマス
        set(2, 1, 2, "minecraft:oak_fence");
        set(2, 2, 2, "minecraft:white_wool");
        t["2,2"].type = "forest";
        t["2,2"].combatUnit = unit("warrior");
        t["4,4"].type = "mountain"; // 山は中心ほど高い
        t["4,4"].combatUnit = unit("cannon");
        for (let dx = 0; dx < 5; dx++)
            for (let dz = 0; dz < 5; dz++)
                for (let h = 1; h <= 3 - Math.abs(dx - 2) - Math.abs(dz - 2); h++) set(20 + dx, h, 20 + dz, "minecraft:stone");
        t["6,6"].type = "sea";
        t["6,6"].combatUnit = unit("dreadnought");
        t["7,7"].combatUnit = unit("airship");
        state.setTiles(t);
        models.syncUnitModels();
        assert.deepEqual(spawned["civ:tank"].location, { x: 4, y: 1, z: 4 });
        assert.deepEqual(spawned["civ:warrior"].location, { x: 14, y: 1, z: 14 });
        assert.deepEqual(spawned["civ:cannon"].location, { x: 24, y: 2, z: 24 });
        assert.deepEqual(spawned["civ:dreadnought"].location, { x: 32.5, y: 1, z: 32.5 });
        assert.deepEqual(spawned["civ:airship"].location, { x: 37.5, y: 8, z: 37.5 });

        // 森を斜めに通っても、幹や葉の上へは登らない
        for (let h = 1; h <= 4; h++) set(7, h, 7, "minecraft:oak_log");
        for (let x = 6; x <= 8; x++) for (let z = 6; z <= 8; z++) set(x, 4, z, "minecraft:oak_leaves");
        const walk = [];
        mc.system.runInterval = (f) => walk.push(f);
        const done = models.animateUnitModelMove(0, 0, 1, 1);
        assert.equal(walk.length, 1);
        for (let i = 0; i < 50; i++) walk[0]();
        await done;
        assert.ok(moves.length > 5 && moves.every((y) => y === 1), String(moves));
        assert.deepEqual(spawned["civ:tank"].location, { x: 9, y: 1, z: 9 });
    },

    async "M6 models: army models fit beside the flag"() {
        for (const n of ["tank", "warrior", "cannon", "artillery", "machine_gunner"]) {
            const file = new URL(`../testapia/entities/${n}.entity.json`, MODELS);
            const scale = JSON.parse(fs.readFileSync(file, "utf8"))["minecraft:entity"].components["minecraft:scale"]?.value ?? 1;
            let reach = 0;
            let top = 0;
            for (const b of modelJson(`models/entity/${n}.geo.json`)["minecraft:geometry"][0].bones)
                for (const { origin: o, size: s } of b.cubes ?? []) {
                    reach = Math.max(reach, -o[0], o[0] + s[0], -o[2], o[2] + s[2]);
                    top = Math.max(top, o[1] + s[1]);
                }
            assert.ok((reach / 16) * scale < Math.SQRT2, `${n} ${(reach / 16) * scale}`); // 旗の柱の角まで
            assert.ok((top / 16) * scale < 2, `${n} ${(top / 16) * scale}`); // ラベルの下
        }
    },

    async "O1 speed: a tile's blocks are read once per tick, and again on the next tick"() {
        start([a]);
        settle(a, 2, 2);
        const dim = mc.world.getDimension("overworld");
        const { getBlock, getBlocks } = dim;
        let reads = 0;
        dim.getBlock = (l) => (reads++, getBlock(l));
        dim.getBlocks = (...args) => (reads++, getBlocks(...args));
        const food = () => {
            save(); // 状態が変わると、都市の産出は計算し直される
            tl(2, 2).city.foodStorage++;
            state.setTile(2, 2, tl(2, 2));
            reads = 0;
            return T.getCityCurrentYields("2,2", state.getTiles()).food;
        };
        mc.system.currentTick++;
        const before = food();
        assert.ok(reads > 0);
        assert.equal(food(), before);
        assert.equal(reads, 0, "same tick: no block is read again");
        getBlock({ x: 14, y: 1, z: 14 }).setType("minecraft:hay_block"); // プレイヤーが領土に置いたブロック
        mc.system.currentTick++;
        assert.equal(food(), before + 2); // 干し草の食料+1に、初期設定の産出倍率2が掛かる
        assert.ok(reads > 0);
    },

    async "O4 speed: blocks that raise yields are counted in bulk, only inside the tile"() {
        start([a]);
        settle(a, 2, 2);
        state.setMatchSettings({ yieldMultiplier: 1 });
        const dim = mc.world.getDimension("overworld");
        const put = (x, y, z, id) => dim.getBlock({ x, y, z }).setType("minecraft:" + id);
        const yields = () => {
            mc.system.currentTick += 100;
            tl(2, 2).city.foodStorage++;
            state.setTile(2, 2, tl(2, 2));
            const { food, production } = T.getCityCurrentYields("2,2", state.getTiles());
            return [food, production];
        };
        // マス(2,2)は x・z が10〜14、地表から2段上まで。範囲の端と、種類ごとの増え方を確かめる
        const [food, production] = yields();
        const cases = [["wheat", 1, 0], ["hay_block", 1, 0], ["iron_ore", 0, 1], ["gold_ore", 0, 1], ["magma", 0, 2], ["dirt", 0, 0], ["wool", 0, 0]];
        for (const [id, f, p] of cases)
            for (const [x, y, z] of [[10, 0, 14], [14, 2, 10]]) {
                put(x, y, z, "air");
                const [f0, p0] = yields();
                put(x, y, z, id);
                assert.deepEqual(yields(), [f0 + f, p0 + p], id);
                put(x, y, z, "air");
            }
        assert.deepEqual(yields(), [food, production]);
        put(12, 3, 12, "hay_block"); // 3段上は数えない
        assert.deepEqual(yields(), [food, production], "above the tile");
        put(12, 3, 12, "air");
        let reads = 0;
        const { getBlock } = dim;
        dim.getBlock = (l) => (reads++, getBlock(l));
        yields();
        dim.getBlock = getBlock;
        const tiles = Object.values(state.getTiles()).filter((t) => t.ownerId === a.id).length;
        assert.ok(reads < tiles * 10, `one by one: ${reads} reads for ${tiles} tiles`);
    },

    async "O2 speed: blocks replaced by founding a city are counted again in the same tick"() {
        start([a]);
        settle(a, 2, 2);
        const t = tl(7, 7);
        Object.assign(t, { ownerId: "aa", ownerName: "AA", belongsToCityKey: "2,2" });
        state.setTile(7, 7, t);
        mc.world.getDimension("overworld").getBlock({ x: 36, y: 1, z: 37 }).setType("minecraft:hay_block");
        mc.system.currentTick++;
        T.getCityCurrentYields("2,2", state.getTiles()); // ここで(7,7)の干し草が数えられる
        settle(a, 7, 7); // 都市の周りのブロックが片付けられ、干し草も消える
        const now = T.getCityCurrentYields("7,7", state.getTiles()).food;
        mc.system.currentTick += 100;
        assert.equal(now, T.getCityCurrentYields("7,7", state.getTiles()).food);
    },

    async "O3 speed: the gold forecast follows production that is only put aside for a moment"() {
        start([a]);
        settle(a, 2, 2);
        const city = tl(2, 2).city;
        city.production = { id: "warrior", progress: 0, cost: 40 };
        save();
        const net = () => T.getProjectedNetGold("aa", state.getTiles());
        const busy = net();
        const saved = city.production;
        city.production = null; // Botが防衛への切り替え先を探す間と同じ。保存はしない
        assert.equal(net(), busy + T.getProductionGoldUpkeep("warrior"));
        city.production = saved;
        assert.equal(net(), busy);
    },
});

// ---- 1件だけ動かす。名前を渡さなければ、テストの名前の一覧を出す。
if (!name) {
    console.log(JSON.stringify(Object.keys(tests)));
    process.exit(0);
}
try {
    await tests[name]();
    console.log("PASS " + name);
} catch (e) {
    const message = String(e.message).split("\n").filter(Boolean).slice(0, 8).join(" / ");
    const where = e.stack.split("\n").find((l) => l.includes("game_tests.mjs"))?.match(/game_tests\.mjs:(\d+)/)?.[1];
    console.log(`FAIL ${name} :: ${message} (game_tests.mjs:${where})`);
}
process.exit(0);
