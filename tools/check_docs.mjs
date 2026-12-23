// 文書とコードのずれを調べる。使い方: node tools/check_docs.mjs
// ゲームの動きが正しいかどうかは調べない(docs/verification.md を参照)。
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPTS = path.join(ROOT, "testapia/scripts");
const SPEC = path.join(ROOT, "docs/spec");
const errors = [];
const summary = [];
const read = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const rel = (p) => path.relative(ROOT, p).replaceAll("\\", "/");

function walk(dir, ext) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        if (e.name === ".git" || e.name === "node_modules" || e.name === "backup") return [];
        const p = path.join(dir, e.name);
        return e.isDirectory() ? walk(p, ext) : ext.some((x) => e.name.endsWith(x)) ? [p] : [];
    });
}

const scripts = fs.readdirSync(SCRIPTS).filter((f) => f.endsWith(".js"));
const mdFiles = walk(ROOT, [".md"]);

// 1. 仕様書: 番号の重複がなく、ファイル名・見出し・目次がそろっている
const specs = new Map();
const index = read(path.join(ROOT, "docs/README.md"));
for (const f of fs.readdirSync(SPEC).filter((x) => x.endsWith(".md"))) {
    const n = Number(f.match(/^(\d{2,})-/)?.[1]);
    const text = read(path.join(SPEC, f));
    if (!n) { errors.push(`docs/spec/${f}: ファイル名が「番号-名前.md」になっていない`); continue; }
    if (specs.has(n)) errors.push(`docs/spec/${f}: §${n} が重複している`);
    specs.set(n, text);
    if (!text.startsWith(`# ${n}. `)) errors.push(`docs/spec/${f}: 1行目が「# ${n}. 」で始まっていない`);
    if (!index.includes(`| ${n} | [`) || !index.includes(`(spec/${f})`)) errors.push(`docs/README.md: §${n}(${f})が目次にない`);
}
summary.push(`仕様書 ${specs.size}章`);

// 2. §番号の参照先がある(§6 や §3-1。§c や §4[ などの色コードは除く)
// 色コード(§0〜§9)と区別できないので、文字列の中の1桁は見ず、コメントと文書だけを調べる。
let refs = 0;
let codeRefs = 0;
function checkRefs(file, text) {
    text.split("\n").forEach((line, i) => {
        for (const m of line.matchAll(/§(\d{1,2})(?:-(\d+))?(?![\d[【])/g)) {
            refs++;
            const spec = specs.get(Number(m[1]));
            if (!spec) errors.push(`${rel(file)}:${i + 1}: §${m[1]} の仕様書がない`);
            else if (m[2] && !new RegExp(`^#+ ${m[1]}-${m[2]}\\.`, "m").test(spec)) errors.push(`${rel(file)}:${i + 1}: §${m[1]}-${m[2]} の見出しがない`);
        }
    });
}
for (const f of scripts) {
    const p = path.join(SCRIPTS, f);
    checkRefs(p, read(p).split("\n").map((l) => l.match(/^\s*(?:\/\/|\/?\*).*|\s\/\/ .*$/)?.[0] ?? "").join("\n"));
}
codeRefs = refs;
for (const p of mdFiles) if (rel(p).startsWith("docs/") || !rel(p).includes("/")) checkRefs(p, read(p).replace(/`[^`\n]*`/g, ""));
summary.push(`§参照 ${refs}件(うちコード ${codeRefs}件)`);

// 3. 文書内のリンク先がある
let links = 0;
for (const p of mdFiles) {
    for (const m of read(p).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(https?:|mailto:|#)/.test(m[1])) continue;
        links++;
        const target = path.resolve(path.dirname(p), decodeURIComponent(m[1].split("#")[0]));
        if (!fs.existsSync(target)) errors.push(`${rel(p)}: リンク先がない: ${m[1]}`);
    }
}
summary.push(`リンク ${links}件`);

// 4. コマンド: コードに登録したものと §19 が一致する
const inCode = new Set([...read(path.join(SCRIPTS, "commands.js")).matchAll(/^\s*cmd\("([a-z]+)"/gm)].map((m) => m[1]));
const inSpec = new Set([...(specs.get(19) ?? "").matchAll(/^\/civ:([a-z]+)/gm)].map((m) => m[1]));
for (const c of inCode) if (!inSpec.has(c)) errors.push(`§19 に /civ:${c} がない`);
for (const c of inSpec) if (!inCode.has(c)) errors.push(`§19 の /civ:${c} がコードにない`);
if (!inCode.size) errors.push("commands.js からコマンドを読み取れない(登録の書き方が変わった?)");
summary.push(`コマンド ${inCode.size}個`);

// 5. ゲームデータのIDが仕様書のどこかに書いてある
const allSpecs = [...specs.values()].join("\n");
let ids = 0;
for (const [file, table] of [
    ["production.js", "PRODUCTION_DEFS"], ["facilities.js", "FACILITY_DEFS"], ["districts.js", "DISTRICT_DEFS"],
    ["districts.js", "DISTRICT_BUILDING_DEFS"], ["religion.js", "RELIGIOUS_UNIT_DEFS"],
    ["progression.js", "TECHNOLOGIES"], ["progression.js", "CIVICS"],
]) {
    const body = read(path.join(SCRIPTS, file)).split(`export const ${table} = {\n`)[1]?.split("\n};")[0];
    const found = [...(body ?? "").matchAll(/^ {4}(\w+): \{/gm)].map((m) => m[1]);
    if (!found.length) errors.push(`${file} の ${table} を読み取れない(書き方が変わった?)`);
    ids += found.length;
    for (const id of found) if (!new RegExp(`\\b${id}\\b`).test(allSpecs)) errors.push(`${file} の ${table}.${id} が仕様書にない`);
}
summary.push(`項目ID ${ids}個`);

// 6. スクリプトの一覧(§20 と architecture.md)に漏れがない
for (const [name, text] of [["§20", specs.get(20) ?? ""], ["docs/architecture.md", read(path.join(ROOT, "docs/architecture.md"))]]) {
    for (const f of scripts) if (!text.includes(`\`${f}\``)) errors.push(`${name} に ${f} がない`);
}

// 7. manifest のバージョンがパック内でそろっている
for (const pack of ["testapia", "testapia_models", "testapia_ui"]) {
    const m = JSON.parse(read(path.join(ROOT, pack, "manifest.json")));
    const want = m.header.version.join(".");
    for (const mod of m.modules) if (mod.version.join(".") !== want) errors.push(`${pack}/manifest.json: ${mod.type} の version が header(${want})と違う`);
}

// 8. スクリプトの構文
await Promise.all(scripts.map((f) => new Promise((resolve) => {
    const child = spawn(process.execPath, ["--input-type=module", "--check"], { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.stdin.on("error", () => {});
    child.on("close", (code) => {
        if (code !== 0) errors.push(`${f}: 構文エラー\n    ${err.trim().split("\n").slice(0, 5).join("\n    ")}`);
        resolve();
    });
    child.stdin.end(fs.readFileSync(path.join(SCRIPTS, f)));
})));
summary.push(`スクリプト ${scripts.length}本`);

console.log(`調べたもの: ${summary.join("、")}`);
if (errors.length) {
    console.error(`\nずれが ${errors.length}件あります:`);
    for (const e of errors) console.error(`- ${e}`);
    process.exit(1);
}
console.log("ずれはありません。");
