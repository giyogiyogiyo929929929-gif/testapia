import { tr } from "./i18n.js";
// プレイヤー単位の研究・社会制度の進行を管理する。

export const TECHNOLOGIES = {
    animalHusbandry: { label: tr("畜産", "Animal Husbandry"), cost: 10, prerequisites: [], effect: tr("弓術・騎乗の前提条件になる。施設「牧場」を解放", "Prerequisite for Archery and Horseback Riding. Unlocks the Pasture facility") },
    mining: { label: tr("採掘", "Mining"), cost: 10, prerequisites: [], effect: tr("施設「採石場」を解放。製錬技術の前提条件になる", "Unlocks the Quarry facility. Prerequisite for Smelting") },
    // 💡 占星術: 前提条件なし。取得後、都市にオベリスク(信仰力+4)を建設できるようになる。
    astrology: { label: tr("占星術", "Astrology"), cost: 10, prerequisites: [], effect: tr("建造物「オベリスク」・区域「聖地」を解放", "Unlocks the Obelisk building and the Holy Site district") },
    // 💡 弓術: 弓兵の生産に必要。前提条件として畜産が必要。
    archery: { label: tr("弓術", "Archery"), cost: 15, prerequisites: ["animalHusbandry"], effect: tr("ユニット「弓兵」を解放", "Unlocks the Archer unit") },
    // 💡 陶磁器: 前提条件なし。取得後、都市に穀物庫(食料生産量+1、住居+2)を建設できるようになる。
    pottery: { label: tr("陶磁器", "Pottery"), cost: 10, prerequisites: [], effect: tr("建造物「穀物庫」を解放。筆記の前提条件になる", "Unlocks the Granary building. Prerequisite for Writing") },
    // 💡 製錬技術: 前提は採掘。取得後、鉄のあるマスに施設「鍛冶場」を建設できるようになる。
    smelting: { label: tr("製錬技術", "Smelting"), cost: 100, prerequisites: ["mining"], effect: tr("施設「鍛冶場」を解放。徒弟制度の前提条件になる", "Unlocks the Smithy facility. Prerequisite for Apprenticeship") },
    // 💡 徒弟制度: 前提は製錬技術。取得後、区域「工業地帯」を配置できるようになる。
    apprenticeship: { label: tr("徒弟制度", "Apprenticeship"), cost: 300, prerequisites: ["smelting"], effect: tr("区域「工業地帯」を解放", "Unlocks the Industrial Zone district") },
    // 💡 筆記: 前提は陶磁器。取得後、区域「キャンパス」を配置できるようになる。
    writing: { label: tr("筆記", "Writing"), cost: 20, prerequisites: ["pottery"], effect: tr("区域「キャンパス」を解放", "Unlocks the Campus district") },
    // 💡 青銅器: 前提は採掘。取得後、ユニット「槍兵」を生産できるようになる。鉄器の前提条件にもなる。
    bronzeWorking: { label: tr("青銅器", "Bronze Working"), cost: 30, prerequisites: ["mining"], effect: tr("ユニット「槍兵」を解放。鉄器の前提条件になる", "Unlocks the Spearman unit. Prerequisite for Iron Working") },
    // 💡 騎乗: 前提は畜産。取得後、ユニット「騎兵」を生産できるようになる。
    horsebackRiding: { label: tr("騎乗", "Horseback Riding"), cost: 30, prerequisites: ["animalHusbandry"], effect: tr("ユニット「騎兵」を解放", "Unlocks the Horseman unit") },
    // 💡 航海術: 前提は陶磁器。取得後、水上マスに施設「港」を設置できるようになる。造船術の前提条件にもなる。
    sailing: { label: tr("航海術", "Sailing"), cost: 25, prerequisites: ["pottery"], effect: tr("施設「港」を解放。造船術の前提条件になる", "Unlocks the Harbor facility. Prerequisite for Shipbuilding") },
    // 💡 貨幣経済: 前提は陶磁器。取得後、建造物「市場」を生産できるようになる(社会制度「商業」も別途必要)。
    currency: { label: tr("貨幣経済", "Currency"), cost: 30, prerequisites: ["pottery"], effect: tr("建造物「市場」を解放(社会制度「商業」も必要)", "Unlocks the Market building (also requires the Commerce civic)") },
    // 💡 教育: 前提は筆記。取得後、キャンパス上に建造物「図書館」を建設できるようになる。
    education: { label: tr("教育", "Education"), cost: 40, prerequisites: ["writing"], effect: tr("キャンパスの建造物「図書館」を解放", "Unlocks the Library building in the Campus") },
    // 💡 鉄器: 前提は青銅器・製錬技術。取得後、ユニット「剣士」を生産できるようになる。
    ironWorking: { label: tr("鉄器", "Iron Working"), cost: 120, prerequisites: ["bronzeWorking", "smelting"], effect: tr("ユニット「剣士」を解放", "Unlocks the Swordsman unit") },
    // 💡 造船術: 前提は航海術。取得後、ユニット「巡洋艦」を生産できるようになる。
    shipBuilding: { label: tr("造船術", "Shipbuilding"), cost: 90, prerequisites: ["sailing"], effect: tr("ユニット「巡洋艦」を解放", "Unlocks the Cruiser unit") },
    // 💡 工学: 前提は徒弟制度。取得後、ユニット「カタパルト」を生産できるようになる。
    engineering: { label: tr("工学", "Engineering"), cost: 260, prerequisites: ["apprenticeship"], effect: tr("ユニット「カタパルト」・建造物「水道橋」を解放", "Unlocks the Catapult unit and the Aqueduct building") },
    // 💡 機械工学: 前提は工学。取得後、ユニット「重装弓兵」を生産できるようになる。
    machinery: { label: tr("機械工学", "Machinery"), cost: 390, prerequisites: ["engineering"], effect: tr("ユニット「重装弓兵」を解放", "Unlocks the Crossbowman unit") },
    // 💡 石工術: 前提は採掘。取得後、都市に建造物「防壁」を建設できるようになる(§13参照)。
    masonry: { label: tr("石工術", "Masonry"), cost: 80, prerequisites: ["mining"], effect: tr("建造物「防壁」を解放", "Unlocks the Walls building") },
    // 💡 火薬: 前提は鉄器。取得後、ユニット「銃士」を生産できるようになる(剣士の上位互換)。
    gunpowder: { label: tr("火薬", "Gunpowder"), cost: 350, prerequisites: ["ironWorking"], effect: tr("ユニット「銃士」を解放", "Unlocks the Musketman unit") },
    // 💡 冶金術: 前提は火薬・徒弟制度。取得後、ユニット「大砲」を生産できるようになる(カタパルトの上位互換)。
    metallurgy: { label: tr("冶金術", "Metallurgy"), cost: 460, prerequisites: ["gunpowder", "apprenticeship"], effect: tr("ユニット「大砲」を解放", "Unlocks the Cannon unit") },
    // 💡 産業化: 前提は冶金術・機械工学。取得後、ユニット「戦車」「戦艦」を生産できるようになる。
    industrialization: { label: tr("産業化", "Industrialization"), cost: 700, prerequisites: ["metallurgy", "machinery"], effect: tr("ユニット「戦車」「戦艦」・建造物「下水道」を解放", "Unlocks the Tank and Battleship units and the Sewer building") },
    // 💡 電力: 前提は産業化。取得後、ユニット「機関銃兵」「近代歩兵」を生産できるようになる。
    electricity: { label: tr("電力", "Electricity"), cost: 610, prerequisites: ["industrialization"], effect: tr("ユニット「機関銃兵」「近代歩兵」を解放", "Unlocks the Machine Gunner and Modern Infantry units") },
    // 💡 ロケット工学: 前提は電力(採掘→…→機械工学→産業化→電力→ロケット工学と続く、
    //    このツリーで最も深い前提チェーンの先)。取得後、ミサイル・対空砲(いずれもcost 200)を
    //    生産できるようになる。以前はどちらも前提技術なしで生産できてしまっていたため、
    //    技術ツリーの最終到達点として追加した。
    rocketry: { label: tr("ロケット工学", "Rocketry"), cost: 530, prerequisites: ["electricity"], effect: tr("ミサイル・対空砲を解放", "Unlocks Missiles and the Anti-Air Gun") },
    // 💡 航空力学: 前提は産業化(電力とは別枝)。取得後、ユニット「戦闘機」を生産可能に。
    //    「爆撃機」は(航空力学ではなく)ロケット工学を前提にしている。ロケット工学自体が
    //    電力経由でこのツリー最深部にあるため、航空力学を経由しなくても単独で「空軍の
    //    最終形態」としての重みが出る(rocketryの前提にaviationを追加すると、ミサイル・
    //    対空砲まで巻き込んで前提が重くなってしまうため、あえて独立させている)。
    aviation: { label: tr("航空力学", "Flight"), cost: 670, prerequisites: ["industrialization"], effect: tr("ユニット「戦闘機」「飛行船」を解放", "Unlocks the Fighter and Airship units") },
};

export const CIVICS = {
    codeOfLaws: { label: tr("法典", "Code of Laws"), cost: 10, prerequisites: [], effect: tr("すべての都市の食料生産量+1", "+1 food in all cities") },
    // 💡 使節団の前提条件に法典を追加。
    emissaries: { label: tr("使節団", "Emissaries"), cost: 10, prerequisites: ["codeOfLaws"], effect: tr("不可侵条約を締結可能", "Allows non-aggression pacts") },
    diplomacy: { label: tr("外交", "Diplomacy"), cost: 15, prerequisites: ["emissaries"], effect: tr("同盟を締結可能", "Allows alliances") },
    // 💡 政治哲学: 前提は法典。軍制改革・神権政治への橋渡し役の社会制度。
    politicalPhilosophy: { label: tr("政治哲学", "Political Philosophy"), cost: 20, prerequisites: ["codeOfLaws"], effect: tr("軍制改革・神権政治の前提条件になる", "Prerequisite for Military Tradition and Theocracy") },
    // 💡 軍制改革: 前提は政治哲学。取得後、建造物「訓練場」を生産できるようになる。
    militaryTradition: { label: tr("軍制改革", "Military Tradition"), cost: 35, prerequisites: ["politicalPhilosophy"], effect: tr("建造物「訓練場」を解放", "Unlocks the Training Ground building") },
    // 💡 神権政治: 前提は政治哲学。取得後、聖地上に建造物「大聖堂」を建設できるようになる。
    theocracy: { label: tr("神権政治", "Theocracy"), cost: 35, prerequisites: ["politicalPhilosophy"], effect: tr("聖地の建造物「大聖堂」を解放", "Unlocks the Cathedral building in the Holy Site") },
    // 💡 商業: 前提は使節団。取得後、建造物「市場」を生産できるようになる(技術「貨幣経済」も別途必要)。
    commerce: { label: tr("商業", "Commerce"), cost: 20, prerequisites: ["emissaries"], effect: tr("建造物「市場」を解放(技術「貨幣経済」も必要)", "Unlocks the Market building (also requires the Currency technology)") },
    // 💡 封建制度: 前提は政治哲学(軍制改革・神権政治と同じ兄弟分岐)。取得後、ユニット
    //    「長槍兵」を生産できるようになる。社会制度がユニットを直接解放するのはこれが初めて
    //    (今までrequiresCivicは建造物のみに使われていた)。
    feudalism: { label: tr("封建制度", "Feudalism"), cost: 60, prerequisites: ["politicalPhilosophy"], effect: tr("ユニット「長槍兵」を解放", "Unlocks the Pikeman unit") },
    // 💡 騎士道: 前提は封建制度。取得後、ユニット「騎士」を生産できるようになる(騎兵の上位互換)。
    chivalry: { label: tr("騎士道", "Chivalry"), cost: 90, prerequisites: ["feudalism"], effect: tr("ユニット「騎士」を解放", "Unlocks the Knight unit") },
};

const CONFIG = {
    technology: {
        property: "civ:technologyProgress",
        legacyPointsProperty: "science",
        label: tr("技術", "Technology"),
        pointsLabel: tr("科学力", "Science"),
        defs: TECHNOLOGIES,
    },
    civic: {
        property: "civ:civicProgress",
        legacyPointsProperty: "culture",
        label: tr("社会制度", "Civic"),
        pointsLabel: tr("文化力", "Culture"),
        defs: CIVICS,
    },
};

// 同じターン中に研究画面・ターン処理などから何度も同じDynamic Propertyを
// 取得しないよう、プレイヤーID+種別ごとに進行状態をメモリへ保持する。
// Dynamic Propertyへの保存は saveProgressState() に集約しているため、状態変更時も
// キャッシュと永続データがずれない。
const progressStateCache = new Map();
// 直前に永続化した値も保持し、状態が変化していない saveProgressState() では
// Dynamic Property へのJSON化・書き込みを省略する。
const progressStateRawCache = new Map();
const legacyPointsCache = new Map();

function getConfig(kind) {
    return CONFIG[kind] ?? null;
}

function blankState() {
    return { activeId: null, progress: 0, carry: 0, completed: [] };
}

function getCacheKey(player, kind) {
    return `${player?.id ?? "unknown"}:${kind}`;
}

/** 旧来の science/culture 値があれば、初回のみ繰越ポイントとして移行する。 */
export function getProgressState(player, kind) {
    const config = getConfig(kind);
    if (!config) return blankState();

    const cacheKey = getCacheKey(player, kind);
    const cached = progressStateCache.get(cacheKey);
    if (cached) return cached;

    const raw = player.getDynamicProperty(config.property);
    if (typeof raw === "string") {
        try {
            const parsed = JSON.parse(raw);
            const state = {
                activeId: typeof parsed.activeId === "string" ? parsed.activeId : null,
                progress: Number(parsed.progress) || 0,
                carry: Number(parsed.carry) || 0,
                completed: Array.isArray(parsed.completed) ? parsed.completed : [],
            };
            progressStateCache.set(cacheKey, state);
            progressStateRawCache.set(cacheKey, raw);
            const legacy = state.activeId ? state.progress : state.carry;
            legacyPointsCache.set(cacheKey, legacy);
            return state;
        } catch {
            // 壊れた保存値は安全な初期状態へ戻す。
        }
    }

    const state = blankState();
    state.carry = Number(player.getDynamicProperty(config.legacyPointsProperty)) || 0;
    saveProgressState(player, kind, state);
    return state;
}

export function saveProgressState(player, kind, state) {
    const config = getConfig(kind);
    if (!config) return;

    const cacheKey = getCacheKey(player, kind);
    const raw = JSON.stringify(state);
    if (progressStateRawCache.get(cacheKey) !== raw) {
        player.setDynamicProperty(config.property, raw);
        progressStateRawCache.set(cacheKey, raw);
    }

    // 既存の表示用プロパティにも、現在使えるポイントを反映して互換性を保つ。
    // 値が変わっていない場合はDynamic Propertyへの書き込みを省略する。
    const legacyPoints = state.activeId ? state.progress : state.carry;
    if (legacyPointsCache.get(cacheKey) !== legacyPoints) {
        player.setDynamicProperty(config.legacyPointsProperty, legacyPoints);
        legacyPointsCache.set(cacheKey, legacyPoints);
    }
    progressStateCache.set(cacheKey, state);
}

/** 新しいゲーム開始時にプレイヤーの研究進行を初期化する。 */
export function resetProgress(player, kind) {
    const state = blankState();
    saveProgressState(player, kind, state);
}

// 💡 偉人システム。技術/文化力/信仰力の産出の一部を「偉人ポイント」として3種別
//    (science/civic/faith)別に貯め、閾値に達したら即時ボーナスと引き換えに使い切れる。
//    技術/文化のような「選択中の項目に注ぎ込む」仕組みは不要な単純な貯蓄なので、
//    getProgressState/saveProgressStateのような読み取り頻度の高いキャッシュ層は設けず、
//    Dynamic Propertyを素直に読み書きする(ターン処理・招聘操作のときにしか触らないため)。
const GREAT_PERSON_POINTS_PROPERTY = "civ:greatPersonPoints";
export const GREAT_PERSON_THRESHOLD = 150;
export const GREAT_PERSON_POINT_SHARE = 0.2; // 技術/文化/信仰力の産出のうち偉人ポイントに回る割合

function blankGreatPersonPoints() {
    return { science: 0, civic: 0, faith: 0 };
}

export function getGreatPersonPoints(player) {
    const raw = player?.getDynamicProperty(GREAT_PERSON_POINTS_PROPERTY);
    if (typeof raw !== "string") return blankGreatPersonPoints();
    try {
        const parsed = JSON.parse(raw);
        return {
            science: Number(parsed.science) || 0,
            civic: Number(parsed.civic) || 0,
            faith: Number(parsed.faith) || 0,
        };
    } catch {
        return blankGreatPersonPoints();
    }
}

function saveGreatPersonPoints(player, points) {
    player.setDynamicProperty(GREAT_PERSON_POINTS_PROPERTY, JSON.stringify(points));
}

/** technology/civic/faithそれぞれの今ターンの産出のうち、一定割合を偉人ポイントに加算する。 */
export function addGreatPersonPoints(player, sciencePoints, civicPoints, faithPoints) {
    if (!player) return;
    const points = getGreatPersonPoints(player);
    points.science += Math.max(0, sciencePoints) * GREAT_PERSON_POINT_SHARE;
    points.civic += Math.max(0, civicPoints) * GREAT_PERSON_POINT_SHARE;
    points.faith += Math.max(0, faithPoints) * GREAT_PERSON_POINT_SHARE;
    saveGreatPersonPoints(player, points);
}

/**
 * 偉人を招聘する(ポイント種別を1つ消費)。閾値未満なら失敗を返す。
 * 実際のボーナス効果(技術ポイント付与・信仰力備蓄加算など)は呼び出し元(commands.js)が
 * 担当する(progression.jsはポイントの管理のみに専念する)。
 */
export function recruitGreatPerson(player, type) {
    const points = getGreatPersonPoints(player);
    if ((points[type] ?? 0) < GREAT_PERSON_THRESHOLD) return { ok: false };
    points[type] = 0;
    saveGreatPersonPoints(player, points);
    return { ok: true };
}

export function getDefinition(kind, id) {
    return getConfig(kind)?.defs[id] ?? null;
}

export function hasCompletedProgress(player, kind, id) {
    return getProgressState(player, kind).completed.includes(id);
}

/** その種別(technology/civic)の項目を全部取得し終えたかどうか。 */
export function hasCompletedAll(player, kind) {
    const completed = getProgressState(player, kind).completed;
    return Object.keys(getDefinitions(kind)).every(id => completed.includes(id));
}

export function getDefinitions(kind) {
    return getConfig(kind)?.defs ?? {};
}

export function getKindLabel(kind) {
    return getConfig(kind)?.label ?? "";
}

export function getPointsLabel(kind) {
    return getConfig(kind)?.pointsLabel ?? "";
}

function prerequisitesMet(state, def) {
    return (def.prerequisites ?? []).every(id => state.completed.includes(id));
}

function completeIfReady(state, def) {
    if (state.progress < def.cost) return false;
    state.carry += state.progress - def.cost;
    state.progress = 0;
    state.completed.push(state.activeId);
    state.activeId = null;
    return true;
}

/**
 * 研究または社会制度の取得を開始する。繰越ポイントは直ちに適用される。
 */
export function startProgress(player, kind, id) {
    const config = getConfig(kind);
    const def = getDefinition(kind, id);
    if (!config || !def) return { ok: false, message: tr("§c不明な項目です。", "§cUnknown item.") };

    const state = getProgressState(player, kind);
    if (state.activeId) return { ok: false, message: tr(`§c現在${getKindLabel(kind)}【${getDefinition(kind, state.activeId)?.label ?? state.activeId}】を進行中です。`, `§cAlready working on the ${getKindLabel(kind)} [${getDefinition(kind, state.activeId)?.label ?? state.activeId}].`) };
    if (state.completed.includes(id)) return { ok: false, message: tr(`§c【${def.label}】はすでに取得済みです。`, `§c[${def.label}] has already been acquired.`) };
    if (!prerequisitesMet(state, def)) return { ok: false, message: tr("§c前提条件を満たしていません。", "§cPrerequisites not met.") };

    state.activeId = id;
    state.progress = state.carry;
    state.carry = 0;
    const completedImmediately = completeIfReady(state, def);
    saveProgressState(player, kind, state);

    if (completedImmediately) {
        return { ok: true, completed: true, message: tr(`§a${getKindLabel(kind)}【${def.label}】を取得しました！`, `§aAcquired the ${getKindLabel(kind)} [${def.label}]!`) };
    }
    return { ok: true, completed: false, message: tr(`§e${getKindLabel(kind)}【${def.label}】を開始しました。 (${state.progress}/${def.cost} ${getPointsLabel(kind)})`, `§eStarted the ${getKindLabel(kind)} [${def.label}]. (${state.progress}/${def.cost} ${getPointsLabel(kind)})`) };
}

/** ターン開始時に人口由来のポイントを加算し、完了時は余剰を繰越へ保存する。 */
// 💡 社会制度を全部取ったあとに入る文化力のうち、科学力に変わる割合(§14)。
export const CULTURE_TO_SCIENCE_SHARE = 0.5;

export function grantProgressPoints(player, kind, amount) {
    const state = getProgressState(player, kind);
    const gained = Math.max(0, Number(amount) || 0);
    if (kind === "civic" && hasCompletedAll(player, "civic")) {
        const science = Math.floor(gained * CULTURE_TO_SCIENCE_SHARE);
        // 技術も全部取り終わっていれば使い道がないので、毎ターンの報告には出さない。
        if (science <= 0 || hasCompletedAll(player, "technology")) return null;
        const techMessage = grantProgressPoints(player, "technology", science) ?? "";
        return tr(`§7文化力の半分を科学力に回しました (+${science})。${techMessage}`, `§7Converted half of your culture into science (+${science}). ${techMessage}`);
    }
    if (!state.activeId) {
        state.carry += gained;
        saveProgressState(player, kind, state);
        return null;
    }

    const def = getDefinition(kind, state.activeId);
    if (!def) {
        state.activeId = null;
        state.carry += state.progress + gained;
        state.progress = 0;
        saveProgressState(player, kind, state);
        return null;
    }

    state.progress += gained;
    if (completeIfReady(state, def)) {
        saveProgressState(player, kind, state);
        return tr(`§a${getKindLabel(kind)}【${def.label}】を取得しました！ 余剰${getPointsLabel(kind)}: ${state.carry}`, `§aAcquired the ${getKindLabel(kind)} [${def.label}]! Leftover ${getPointsLabel(kind)}: ${state.carry}`);
    }

    saveProgressState(player, kind, state);
    return tr(`§7${getKindLabel(kind)}【${def.label}】: +${gained} ${getPointsLabel(kind)} (${state.progress}/${def.cost})`, `§7${getKindLabel(kind)} [${def.label}]: +${gained} ${getPointsLabel(kind)} (${state.progress}/${def.cost})`);
}
