// ゲームのルールのテストを、模擬環境(mock_minecraft.mjs)で全部動かす。
// 使い方: node tools/run_tests.mjs [--only 名前の一部] [--dir スクリプトの場所]
//   --dir は、前の版のコードと比べるときに使う(省略すると testapia/scripts)。
import { execFile } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { DEFAULT_SCRIPTS } from "./mock_minecraft.mjs";

const run = promisify(execFile);
const TESTS = fileURLToPath(new URL("./game_tests.mjs", import.meta.url));
const { values } = parseArgs({ options: { only: { type: "string", default: "" }, dir: { type: "string", default: DEFAULT_SCRIPTS } } });

const list = await run(process.execPath, [TESTS, values.dir]);
const names = JSON.parse(list.stdout.trim().split("\n").pop()).filter((n) => n.includes(values.only));
const queue = [...names];
const failures = [];

async function worker() {
    while (queue.length) {
        const name = queue.shift();
        try {
            const { stdout } = await run(process.execPath, [TESTS, values.dir, name], { timeout: 60000 });
            const line = stdout.split("\n").find((l) => l.startsWith("PASS ") || l.startsWith("FAIL "));
            if (!line?.startsWith("PASS ")) failures.push(line ?? `FAIL ${name} :: 結果が出なかった`);
        } catch (e) {
            failures.push(`FAIL ${name} :: 途中で止まった: ${String(e.stderr || e.message).split("\n").slice(0, 5).join(" | ")}`);
        }
    }
}
await Promise.all(Array.from({ length: Math.max(1, Math.floor(os.availableParallelism() / 2)) }, worker));

for (const f of failures.sort()) console.log(f);
console.log(`テスト ${names.length}件中、${names.length - failures.length}件が通った。`);
process.exit(failures.length || !names.length ? 1 : 0);
