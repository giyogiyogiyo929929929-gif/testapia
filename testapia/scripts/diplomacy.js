// diplomacy.js
// 🤝 外交関係(不可侵条約・同盟・戦争)と申請・破棄を管理するモジュール
//
// 【関係の状態遷移】
//   none(関係なし) --宣戦布告(declareWar)--> war(戦争)
//   none --提案/承認(sendRequest+acceptRequest)--> pact(不可侵条約) --同上--> alliance(同盟)
//   war --提案/承認(sendRequest(type:"peace")+acceptRequest)--> none (=講和)
//   pact/alliance --解消(breakRelation、相手の承諾不要)--> none
//   pact/alliance --宣戦布告(declareWar)--> war (=同盟や不可侵条約を破っての開戦)
// 戦争中は新たな不可侵条約・同盟を提案できない(sendRequestが拒否する。まず講和を提案して
// 承認されてから提案し直す)。講和(戦争状態の終了)は不可侵条約・同盟の解消(breakRelation、
// 一方的に成立)とは異なり、「送っただけで即成立」だと都合が良すぎるため、他の外交提案と
// 同じ申請→承認の流れにしている(breakRelationは戦争状態を扱わない。§9参照)。
// 試合の設定(state.js の getMatchSettings().peaceEnabled)が無効な場合、講和の提案・承認は
// どちらも拒否される(不可侵条約・同盟の解消は常に可能。この設定はあくまで「一度始まった
// 戦争を終わらせられるか」だけを制御する)。

import { getCivStorageHandle } from "./civs.js"
import { getMatchSettings, getTiles, getTurnState } from "./state.js"

const DIPLOMACY_KEY = "civ:diplomacy";
// 💡 講和が成立してから、その2国の間で宣戦布告できないターン数(停戦。§15)。
const TRUCE_TURNS = 10;
import { tr } from "./i18n.js";

// 💡 外交提案/関係種別の表示名。以前はcombat.jsのUNIT_CLASS_LABELSと同じことを、
//    こことui.js側の複数箇所で個別のternary chainとして書いており、一部(openCivDiplomacyDetail)
//    はpeaceケースの追加漏れが起きていた。1箇所にまとめて全呼び出し元から参照する。
export const RELATION_REQUEST_TYPE_LABELS = { pact: tr("不可侵条約", "Non-Aggression Pact"), alliance: tr("同盟", "Alliance"), peace: tr("講和", "Peace") };

/** 外交提案/関係種別(pact/alliance/peace)の表示名を取得する(未知の値ならそのまま返す)。 */
export function getRelationTypeLabel(type) {
    return RELATION_REQUEST_TYPE_LABELS[type] ?? type ?? tr("不明", "Unknown");
}

/**
 * プレイヤー/文明の外交データを取得
 */
function blankState() {
    // truces: { [相手のID]: 講和したターン } / warSince: { [相手のID]: 開戦したターン }
    return { nonAggression: [], alliances: [], wars: [], requests: [], truces: {}, warSince: {} };
}

/** 保存データの { [相手のID]: ターン } を読む(この項目が無い古いデータは空として扱う)。 */
function parseTurnMap(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function getState(handle) {
    if (!handle) return blankState();
    try {
        const raw = handle.getDynamicProperty?.(DIPLOMACY_KEY);
        if (typeof raw === "string") {
            const parsed = JSON.parse(raw);
            return {
                nonAggression: Array.isArray(parsed.nonAggression) ? parsed.nonAggression : [],
                alliances: Array.isArray(parsed.alliances) ? parsed.alliances : [],
                wars: Array.isArray(parsed.wars) ? parsed.wars : [],
                requests: Array.isArray(parsed.requests) ? parsed.requests : [],
                truces: parseTurnMap(parsed.truces),
                warSince: parseTurnMap(parsed.warSince),
            };
        }
    } catch {
        // 保存データのパース失敗時は初期値を返す
    }
    return blankState();
}

// 💡 関係を調べるだけの処理は、Botの1手番に数百回呼ばれる。保存データの文字列が同じ間は、読み解いた結果を使い回す。
const parsedStates = new Map();
const MAX_PARSED_STATES = 32;

/** 読むだけのときに使う getState。返した物は使い回すので、中身を書き換えないこと(書き換えるなら getState)。 */
function readState(handle) {
    const raw = handle?.getDynamicProperty?.(DIPLOMACY_KEY);
    if (typeof raw !== "string") return blankState();
    let state = parsedStates.get(raw);
    if (!state) {
        if (parsedStates.size >= MAX_PARSED_STATES) parsedStates.clear();
        state = getState(handle);
        parsedStates.set(raw, state);
    }
    return state;
}

/**
 * プレイヤー/文明の外交データを保存 (ReferenceError 回避のため内部定義)
 */
function saveState(handle, state) {
    if (!handle?.setDynamicProperty) return;
    try {
        handle.setDynamicProperty(DIPLOMACY_KEY, JSON.stringify(state));
    } catch (e) {
        // 必要に応じてログ出力等
    }
}

/** state に届いている提案のうち、fromId からのもの(typesを渡せばその種類だけ)を取り消す。 */
function dropRequestsFrom(state, fromId, types = null) {
    state.requests = (state.requests ?? []).filter(r => r.fromId !== fromId || (types && !types.includes(r.type)));
}

/** 外交データのリセット */
export function resetDiplomacy(handle) {
    saveState(handle, blankState());
}

/** 1国が同時に同盟できる相手の数。全員同盟での勝利を防ぐための上限(§15)。 */
export function getAllianceLimit() {
    return Math.max(1, Math.floor((getTurnState().playerOrder?.length ?? 0) / 2) - 1);
}

/**
 * 上限に数える同盟相手の数。脱落した国(首都を置いたことがあり、今は都市が0の国)は数えない。
 * まだ首都を置いていない国は脱落ではないので数える。
 */
export function getActiveAllianceCount(handle) {
    const alliances = getState(handle).alliances;
    if (!alliances.length) return 0;
    const founded = getTurnState().foundedCapitals ?? {};
    const tiles = getTiles();
    const withCity = new Set();
    for (const key in tiles) if (tiles[key].city) withCity.add(tiles[key].ownerId);
    return alliances.filter(id => withCity.has(id) || !founded[id]).length;
}

/** 同盟の上限を確かめる。どちらかの国が上限なら、断る理由のメッセージを返す(空きがあればnull)。 */
function getAllianceLimitError(myHandle, otherHandle) {
    const limit = getAllianceLimit();
    if (getActiveAllianceCount(myHandle) >= limit) {
        return tr(`§cこれ以上は同盟できません。(この試合で同盟できるのは${limit}国まで)`, `§cYou cannot form any more alliances. (Limit in this match: ${limit})`);
    }
    if (getActiveAllianceCount(otherHandle) >= limit) {
        return tr(`§c【${otherHandle?.name ?? otherHandle?.id}】は、すでに上限の${limit}国と同盟しています。`, `§c[${otherHandle?.name ?? otherHandle?.id}] has already reached the alliance limit (${limit}).`);
    }
    return null;
}

/** 講和後の停戦の残りターン数(停戦中でなければ0)。0になるまで宣戦布告できない(§15)。 */
export function getTruceRemaining(handle, targetId) {
    const since = readState(handle).truces[targetId];
    if (!Number.isFinite(since)) return 0;
    return Math.max(0, since + TRUCE_TURNS - getTurnState().turnNumber);
}

/** 今の戦争が始まってからのターン数。記録の無い古い戦争はInfinityを返す。 */
export function getTurnsSinceWarStart(handle, targetId) {
    const since = readState(handle).warSince[targetId];
    return Number.isFinite(since) ? getTurnState().turnNumber - since : Infinity;
}

/** 協定を直接締結する関数 (互換性用) */
export function signAgreement(handle, target, type) {
    const state = getState(handle);
    const targetId = typeof target === "string" ? target : target?.id;
    if (!targetId) return;

    const isPact = type === "pact" || type === "nonAggression";
    const isAlliance = type === "alliance" || type === "alliances";

    if (isPact) {
        state.nonAggression = state.nonAggression ?? [];
        if (!state.nonAggression.includes(targetId)) state.nonAggression.push(targetId);
    } else if (isAlliance) {
        state.alliances = state.alliances ?? [];
        if (!state.alliances.includes(targetId)) state.alliances.push(targetId);
    }
    saveState(handle, state);

    if (typeof target !== "string" && target?.id && handle?.id) {
        const targetState = getState(target);
        if (isPact) {
            targetState.nonAggression = targetState.nonAggression ?? [];
            if (!targetState.nonAggression.includes(handle.id)) targetState.nonAggression.push(handle.id);
        } else if (isAlliance) {
            targetState.alliances = targetState.alliances ?? [];
            if (!targetState.alliances.includes(handle.id)) targetState.alliances.push(handle.id);
        }
        saveState(target, targetState);
    }
}

/**
 * 2国間の現在の関係を取得
 * @returns {"none" | "pact" | "alliance" | "war"}
 */
export function getRelation(fromHandle, targetCivId) {
    const state = readState(fromHandle);
    if ((state.wars ?? []).includes(targetCivId)) return "war";
    if ((state.alliances ?? []).includes(targetCivId)) return "alliance";
    if ((state.nonAggression ?? []).includes(targetCivId)) return "pact";
    return "none";
}

/**
 * 相手に宣戦布告する。即座に双方を戦争状態にし、結んでいた不可侵条約・同盟があれば
 * 同時に破棄する(=同盟や不可侵条約を破っての開戦も可能)。承認・拒否のような
 * 相手側の意思確認は不要(宣戦布告は一方的に成立する)。
 */
export function declareWar(fromHandle, toHandle) {
    const targetId = toHandle?.id;
    if (!targetId || !fromHandle?.id) return { ok: false, message: tr("§c対象が見つかりません。", "§cTarget not found.") };
    if (fromHandle.id === targetId) return { ok: false, message: tr("§c自国には宣戦布告できません。", "§cYou cannot declare war on yourself.") };

    const myState = getState(fromHandle);
    if ((myState.wars ?? []).includes(targetId)) {
        return { ok: false, message: tr(`§cすでに【${toHandle.name ?? targetId}】と戦争状態です。`, `§cAlready at war with [${toHandle.name ?? targetId}].`) };
    }

    const truceRemaining = getTruceRemaining(fromHandle, targetId);
    if (truceRemaining > 0) {
        return { ok: false, message: tr(`§c【${toHandle.name ?? targetId}】とは講和したばかりです。あと${truceRemaining}ターンは宣戦布告できません。`, `§cYou recently made peace with [${toHandle.name ?? targetId}]. You cannot declare war for ${truceRemaining} more turn(s).`) };
    }

    const turnNumber = getTurnState().turnNumber;
    myState.nonAggression = (myState.nonAggression ?? []).filter(id => id !== targetId);
    myState.alliances = (myState.alliances ?? []).filter(id => id !== targetId);
    myState.wars = myState.wars ?? [];
    myState.wars.push(targetId);
    myState.warSince[targetId] = turnNumber;
    delete myState.truces[targetId];
    // 💡 開戦前の提案が後から承認されて「戦争中なのに同盟」にならないよう、未回答の提案は取り消す。
    dropRequestsFrom(myState, targetId);
    saveState(fromHandle, myState);

    const targetState = getState(toHandle);
    targetState.nonAggression = (targetState.nonAggression ?? []).filter(id => id !== fromHandle.id);
    targetState.alliances = (targetState.alliances ?? []).filter(id => id !== fromHandle.id);
    targetState.wars = targetState.wars ?? [];
    if (!targetState.wars.includes(fromHandle.id)) targetState.wars.push(fromHandle.id);
    targetState.warSince[fromHandle.id] = turnNumber;
    delete targetState.truces[fromHandle.id];
    dropRequestsFrom(targetState, fromHandle.id);
    saveState(toHandle, targetState);

    return { ok: true, message: tr(`§4【${fromHandle.name ?? fromHandle.id}】が【${toHandle.name ?? targetId}】に宣戦布告しました！`, `§4[${fromHandle.name ?? fromHandle.id}] declared war on [${toHandle.name ?? targetId}]!`) };
}

/** 届いている申請一覧を取得 */
export function getRequestsFor(handle) {
    const state = getState(handle);
    return state.requests ?? [];
}

/**
 * 外交提案（申請）を送信。type は "pact"(不可侵条約) / "alliance"(同盟) / "peace"(講和)。
 * 💡 peaceは他の2つと前提条件が逆(戦争状態でなければ提案できない、diplomacyEnabledではなく
 *    peaceEnabledを見る)なので、ここで分岐する。以前はbreakRelationで戦争状態を一方的に
 *    (相手の承諾無しに)即終了できたが、「送ったら即講和」は都合が良すぎるため、他の外交提案
 *    (不可侵条約・同盟)と同じ申請→承認の流れに統一した。
 */
export function sendRequest(fromHandle, toHandle, type) {
    const relation = getRelation(fromHandle, toHandle?.id);
    if (type === "peace") {
        if (relation !== "war") {
            return { ok: false, message: tr("§c戦争状態の相手にしか講和を提案できません。", "§cYou can only propose peace to a civ you are at war with.") };
        }
        if (!getMatchSettings().peaceEnabled) {
            return { ok: false, message: tr("§cこの試合では講和(戦争状態の解消)が無効に設定されています。", "§cPeace (ending a war) is disabled in this match.") };
        }
    } else {
        if (!getMatchSettings().diplomacyEnabled) {
            return { ok: false, message: tr("§cこの試合では不可侵条約・同盟が無効に設定されています。", "§cNon-aggression pacts and alliances are disabled in this match.") };
        }
        if (relation === "war") {
            return { ok: false, message: tr("§c戦争状態の相手には提案できません。先に講和を提案してください。", "§cYou cannot propose this to a civ you are at war with. Propose peace first.") };
        }
        const limitError = type === "alliance" ? getAllianceLimitError(fromHandle, toHandle) : null;
        if (limitError) return { ok: false, message: limitError };
    }

    const toState = getState(toHandle);
    const requests = toState.requests ?? [];

    const fromId = fromHandle.id;
    const fromName = fromHandle.name ?? tr("不明な国家", "Unknown civ");

    if (requests.some(r => r.fromId === fromId && r.type === type)) {
        return { ok: false, message: tr("§cすでに同じ提案を送信済みです。", "§cYou have already sent the same proposal.") };
    }

    requests.push({
        id: `${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        fromId,
        fromName,
        type,
        timestamp: Date.now()
    });

    toState.requests = requests;
    saveState(toHandle, toState);

    const typeLabel = getRelationTypeLabel(type);
    return { ok: true, message: tr(`§a【${typeLabel}】の提案を送信しました。相手の承諾をお待ちください。`, `§aSent a [${typeLabel}] proposal. Waiting for them to accept.`) };
}

/** 外交提案を承認 */
export function acceptRequest(myHandle, fromHandle, requestId) {
    const myState = getState(myHandle);
    const req = (myState.requests ?? []).find(r => r.id === requestId);
    if (!req) return { ok: false, message: tr("§c該当する申請が見つかりません。", "§cNo matching proposal was found.") };

    // 💡 提案者がオフラインだと相手側の外交データを書き換えられず、片方だけ関係が変わってしまう。
    if (!fromHandle?.setDynamicProperty) {
        return { ok: false, message: tr(`§c【${req.fromName}】がオフラインのため、今は承認できません。(提案は残ります)`, `§c[${req.fromName}] is offline, so this cannot be accepted right now. (The proposal is kept.)`) };
    }

    const targetId = fromHandle.id;

    // 💡 提案された後に関係が変わっていたら(例: 不可侵条約の提案後に開戦)、古い提案は無効にする。
    const relation = getRelation(myHandle, targetId);
    if ((req.type === "peace") !== (relation === "war")) {
        myState.requests = myState.requests.filter(r => r.id !== requestId);
        saveState(myHandle, myState);
        return { ok: false, message: tr("§c提案された時から両国の関係が変わったため、この提案は無効になりました。", "§cThis proposal is no longer valid because the relationship has changed since it was sent.") };
    }

    // 💡 講和(peace)は戦争状態(wars配列)を解消するだけで、不可侵条約・同盟とは別枠の扱い
    //    (diplomacyEnabledではなくpeaceEnabledで許可判定する)。
    if (req.type === "peace") {
        if (!getMatchSettings().peaceEnabled) {
            return { ok: false, message: tr("§cこの試合では講和(戦争状態の解消)が無効に設定されています。(提案は拒否するか、設定を有効にしてから承認してください)", "§cPeace (ending a war) is disabled in this match. (Decline the proposal, or enable the setting before accepting.)") };
        }

        const turnNumber = getTurnState().turnNumber;
        myState.wars = (myState.wars ?? []).filter(id => id !== targetId);
        myState.truces[targetId] = turnNumber;
        delete myState.warSince[targetId];
        // 💡 双方が講和を提案していた場合、残った提案が次の戦争で使われないよう一緒に取り消す。
        dropRequestsFrom(myState, targetId, ["peace"]);
        saveState(myHandle, myState);

        const targetState = getState(fromHandle);
        targetState.wars = (targetState.wars ?? []).filter(id => id !== myHandle.id);
        targetState.truces[myHandle.id] = turnNumber;
        delete targetState.warSince[myHandle.id];
        dropRequestsFrom(targetState, myHandle.id, ["peace"]);
        saveState(fromHandle, targetState);

        return { ok: true, message: tr(`§a【${req.fromName}】と講和しました(戦争状態を終了)。`, `§aMade peace with [${req.fromName}] (war ended).`) };
    }

    if (!getMatchSettings().diplomacyEnabled) {
        return { ok: false, message: tr("§cこの試合では不可侵条約・同盟が無効に設定されています。(提案は拒否するか、設定を有効にしてから承認してください)", "§cNon-aggression pacts and alliances are disabled in this match. (Decline the proposal, or enable the setting before accepting.)") };
    }

    // 💡 上限で承認できなくても提案は残す(同盟相手が脱落するなどして空きができたら承認できる)。
    const limitError = req.type === "alliance" ? getAllianceLimitError(myHandle, fromHandle) : null;
    if (limitError) return { ok: false, message: limitError };

    myState.nonAggression = myState.nonAggression ?? [];
    myState.alliances = myState.alliances ?? [];

    if (req.type === "pact") {
        if (!myState.nonAggression.includes(targetId)) myState.nonAggression.push(targetId);
    } else if (req.type === "alliance") {
        if (!myState.alliances.includes(targetId)) myState.alliances.push(targetId);
    }

    myState.requests = (myState.requests ?? []).filter(r => r.id !== requestId);
    saveState(myHandle, myState);

    const targetState = getState(fromHandle);
    targetState.nonAggression = targetState.nonAggression ?? [];
    targetState.alliances = targetState.alliances ?? [];

    if (req.type === "pact") {
        if (!targetState.nonAggression.includes(myHandle.id)) targetState.nonAggression.push(myHandle.id);
    } else if (req.type === "alliance") {
        if (!targetState.alliances.includes(myHandle.id)) targetState.alliances.push(myHandle.id);
    }
    saveState(fromHandle, targetState);

    const typeLabel = getRelationTypeLabel(req.type);
    return { ok: true, message: tr(`§a【${req.fromName}】との【${typeLabel}】を締結しました！`, `§aConcluded a [${typeLabel}] with [${req.fromName}]!`) };
}

/** 外交提案を拒否 */
export function rejectRequest(myHandle, requestId) {
    const myState = getState(myHandle);
    const req = (myState.requests ?? []).find(r => r.id === requestId);
    if (!req) return { ok: false, message: tr("§c該当する申請が見つかりません。", "§cNo matching proposal was found.") };

    myState.requests = (myState.requests ?? []).filter(r => r.id !== requestId);
    saveState(myHandle, myState);

    const typeLabel = getRelationTypeLabel(req.type);
    return { ok: true, message: tr(`§7【${req.fromName}】からの【${typeLabel}】の提案を拒否しました。`, `§7Declined the [${typeLabel}] proposal from [${req.fromName}].`) };
}

/**
 * 不可侵条約・同盟の一方的な解消・破棄(相手の承諾は不要)。戦争状態(war)はここでは扱わない
 * ── 講和(戦争状態の終了)は一方的に成立させず、sendRequest(type: "peace")→acceptRequestの
 * 申請・承認制にしている(送っただけで即講和が成立するのは都合が良すぎるため)。
 */
export function breakRelation(myHandle, targetHandle) {
    const myState = getState(myHandle);
    const targetState = getState(targetHandle);

    const targetId = targetHandle.id;
    const myId = myHandle.id;

    const currentRel = getRelation(myHandle, targetId);
    if (currentRel === "none") {
        return { ok: false, message: tr("§c解消する外交関係が存在しません。", "§cThere is no diplomatic relationship to end.") };
    }
    if (currentRel === "war") {
        return { ok: false, message: tr("§c戦争状態は一方的に終了できません。相手に講和を提案し、承諾を待ってください。", "§cA war cannot be ended unilaterally. Propose peace and wait for them to accept.") };
    }

    myState.nonAggression = (myState.nonAggression ?? []).filter(id => id !== targetId);
    myState.alliances = (myState.alliances ?? []).filter(id => id !== targetId);
    saveState(myHandle, myState);

    targetState.nonAggression = (targetState.nonAggression ?? []).filter(id => id !== myId);
    targetState.alliances = (targetState.alliances ?? []).filter(id => id !== myId);
    saveState(targetHandle, targetState);

    const typeLabel = getRelationTypeLabel(currentRel);
    return { ok: true, message: tr(`§c【${targetHandle.name}】との【${typeLabel}】を解消・破棄しました。`, `§cEnded the [${typeLabel}] with [${targetHandle.name}].`) };
}

export function hasDiplomaticAgreement(playerId, otherPlayerId) {
    if (!playerId || !otherPlayerId || playerId === otherPlayerId) return false;
    const handle = getCivStorageHandle(playerId);
    if (!handle) return false;
    const state = readState(handle);
    return state.nonAggression.includes(otherPlayerId) || state.alliances.includes(otherPlayerId);
}

/** 2国が戦争状態かどうか(playerId視点、宣戦布告は双方向に成立するので対称)。 */
export function isAtWar(playerId, otherPlayerId) {
    if (!playerId || !otherPlayerId || playerId === otherPlayerId) return false;
    const handle = getCivStorageHandle(playerId);
    if (!handle) return false;
    return getRelation(handle, otherPlayerId) === "war";
}

/**
 * playerId が territoryOwnerId の領土(所有マス)に進入できるかどうか。
 * 「関係なし」の相手の領土には入れない(宣戦布告した相手・不可侵条約・同盟の相手になら入れる)、
 * というルールの判定に使う(combat.js の canUnitEnterTile から呼ばれる)。
 * 自国の領土・無所属のマス(territoryOwnerIdが無い)は常にtrue。
 */
export function canEnterTerritory(playerId, territoryOwnerId) {
    if (!territoryOwnerId || playerId === territoryOwnerId) return true;
    const handle = getCivStorageHandle(playerId);
    if (!handle) return false;
    return getRelation(handle, territoryOwnerId) !== "none";
}