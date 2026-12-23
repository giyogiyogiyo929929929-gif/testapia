// i18n.js
// プレイヤーごとの表示言語(日本語/英語)の切り替え。
//
// 💡 仕組み: 表示文字列は tr(ja, en) で「両言語を1本に埋め込んだ文字列(ペア文字列)」として作る。
//    ペア文字列は普通の string なので、連結・テンプレートへの埋め込み・join・保存(JSON)などは
//    これまで通りそのまま動く。実際にプレイヤーへ見せる直前(チャット送信・アクションバー・
//    フォーム表示)に localize(text, lang) で受け手の言語の方だけを取り出す。
//    こうすることで、全体チャット(broadcast)も受け手ごとに別の言語で届けられる。
//
//    書式: PAIR_START + 日本語 + PAIR_SEP + 英語 + PAIR_END
//    tr() は引数に含まれるペア文字列を先にそれぞれの言語で解決してから埋め込むため、
//    入れ子になっても常に平坦な(1段の)ペアにしかならない(ループで文字列を積み上げても
//    サイズが倍々に膨らまない)。
//
// 💡 表示直前の解決を忘れた場合、制御文字と両言語が並んだまま表示される(クラッシュはしない)。
//    新しく表示経路を足すときは sendLocalized / broadcastLocalized / localizeFor か、
//    このファイルの ActionFormData/ModalFormData/MessageFormData を使うこと。
// 💡 ペア文字列に対する includes()/startsWith() などの部分一致は、日本語の部分文字列で
//    判定すれば従来通り当たる(ペアの中に日本語がそのまま入っているため)。tr() 同士の
//    部分一致は当たらないので注意。

import { world, Player } from "@minecraft/server";
import * as nativeUi from "@minecraft/server-ui";

export const LANG_JA = "ja";
export const LANG_EN = "en";
export const LANGS = [LANG_JA, LANG_EN];
export const DEFAULT_LANG = LANG_JA;

const LANG_PROPERTY = "civ:lang";

const PAIR_START = "\u0001";
const PAIR_SEP = "\u0002";
const PAIR_END = "\u0003";
const PAIR_PATTERN = /\u0001([^\u0001\u0002\u0003]*)\u0002([^\u0001\u0002\u0003]*)\u0003/g;

/** 両言語の文字列から、表示直前に言語を選べるペア文字列を作る。 */
export function tr(ja, en) {
    return `${PAIR_START}${localize(ja, LANG_JA)}${PAIR_SEP}${localize(en, LANG_EN)}${PAIR_END}`;
}

/** ペア文字列(を含む文字列)から lang の方だけを取り出す。ペアを含まない値はそのまま返す。 */
export function localize(text, lang) {
    if (typeof text !== "string" || text.indexOf(PAIR_START) === -1) return text;
    return text.replace(PAIR_PATTERN, lang === LANG_EN ? "$2" : "$1");
}

/**
 * 受け手の言語を選べない表示(カスタムコマンドの説明文など、登録時に1つに決まるもの)向けに、
 * ペアを「日本語 / English」の併記に展開する。
 */
export function bilingual(text) {
    if (typeof text !== "string" || text.indexOf(PAIR_START) === -1) return text;
    return text.replace(PAIR_PATTERN, "$1 / $2");
}

/** 文字列・RawMessage・配列・オプションオブジェクトの中の文字列を再帰的に解決する(フォーム引数用)。 */
function localizeDeep(value, lang) {
    if (typeof value === "string") return localize(value, lang);
    if (Array.isArray(value)) return value.map((v) => localizeDeep(v, lang));
    if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
        const out = {};
        for (const key in value) out[key] = localizeDeep(value[key], lang);
        return out;
    }
    return value;
}

// 💡 アクションバー(0.5秒ごと×全プレイヤー)から毎回Dynamic Propertyを読まないためのキャッシュ。
const langCache = new Map();

function toRealPlayer(player) {
    const real = player?.__realPlayer ?? player;
    return real instanceof Player ? real : null;
}

/** プレイヤー(操作中の仮想国家のプロキシでも可)の表示言語。Botなど実体の無い相手は既定言語。 */
export function getPlayerLang(player) {
    const real = toRealPlayer(player);
    if (!real) return DEFAULT_LANG;
    const cached = langCache.get(real.id);
    if (cached) return cached;
    let lang = DEFAULT_LANG;
    try {
        const raw = real.getDynamicProperty(LANG_PROPERTY);
        if (LANGS.includes(raw)) lang = raw;
    } catch {
        // 読めない場合は既定言語のまま扱う。
    }
    langCache.set(real.id, lang);
    return lang;
}

export function setPlayerLang(player, lang) {
    const real = toRealPlayer(player);
    if (!real || !LANGS.includes(lang)) return false;
    real.setDynamicProperty(LANG_PROPERTY, lang);
    langCache.set(real.id, lang);
    return true;
}

/** player の言語で text を解決する。 */
export function localizeFor(player, text) {
    return localize(text, getPlayerLang(player));
}

/**
 * player.sendMessage の言語対応版。実プレイヤー(と操作中の仮想国家のプロキシ)はその言語で、
 * Botのダミー/仮想国家ハンドルなど独自の sendMessage を持つ相手にはそのまま渡す
 * (ハンドル側が最終的に実プレイヤーへ送る際に sendLocalized を通す)。
 */
export function sendLocalized(player, text) {
    if (!player) return;
    const real = toRealPlayer(player);
    if (real) real.sendMessage(localize(text, getPlayerLang(real)));
    else player.sendMessage?.(text);
}

/** player.onScreenDisplay.setActionBar の言語対応版。 */
export function setActionBarLocalized(player, text) {
    const real = toRealPlayer(player) ?? player;
    real.onScreenDisplay.setActionBar(localize(text, getPlayerLang(real)));
}

/**
 * ワールド上の全員が同じものを見る表示(TextPrimitiveのラベルなど)の言語。
 * オンラインの全員が英語を選んでいる場合だけ英語、それ以外は既定言語。
 */
export function getSharedLang() {
    const players = world.getAllPlayers();
    if (players.length === 0) return DEFAULT_LANG;
    return players.every((p) => getPlayerLang(p) === LANG_EN) ? LANG_EN : DEFAULT_LANG;
}

/** world.sendMessage の言語対応版(受け手ごとの言語で送る)。 */
export function broadcastLocalized(text) {
    if (typeof text !== "string" || text.indexOf(PAIR_START) === -1) {
        world.sendMessage(text);
        return;
    }
    for (const player of world.getAllPlayers()) {
        player.sendMessage(localize(text, getPlayerLang(player)));
    }
}

/**
 * @minecraft/server-ui のフォームと同じ使い方ができるラッパー。組み立て時の呼び出しを記録しておき、
 * show(player) の時点でそのプレイヤーの言語に解決してから本物のフォームを組み立てる。
 */
class LocalizedForm {
    #NativeForm;
    #calls = [];

    constructor(NativeForm) {
        this.#NativeForm = NativeForm;
    }

    _record(method, args) {
        this.#calls.push([method, args]);
        return this;
    }

    show(player) {
        const lang = getPlayerLang(player);
        const form = new this.#NativeForm();
        for (const [method, args] of this.#calls) {
            form[method](...args.map((arg) => localizeDeep(arg, lang)));
        }
        return form.show(toRealPlayer(player) ?? player);
    }
}

const FORM_METHODS = ["title", "body", "button", "button1", "button2", "header", "label", "divider", "dropdown", "slider", "textField", "toggle", "submitButton"];
for (const method of FORM_METHODS) {
    LocalizedForm.prototype[method] = function (...args) {
        return this._record(method, args);
    };
}

export class ActionFormData extends LocalizedForm {
    constructor() { super(nativeUi.ActionFormData); }
}

export class ModalFormData extends LocalizedForm {
    constructor() { super(nativeUi.ModalFormData); }
}

export class MessageFormData extends LocalizedForm {
    constructor() { super(nativeUi.MessageFormData); }
}
