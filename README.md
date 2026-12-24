# Civ Tactics(testapia)

Minecraft Bedrock で動く、Civilization風のターン制・タイルベース戦略ゲームのアドオン。
スーパーフラット上にマスを生成し、複数のプレイヤー(または1人のOPが操作する複数のテスト国家)が
領土・都市・生産・研究・外交・戦闘を行い、最後まで生き残った国家(または同盟)の勝利を目指す。

## 遊び方

1. ワールドで次の3つのパックを有効にする。
   - `testapia`(ビヘイビアーパック: ゲーム本体)
   - `Civ Tactics - Unit Models`(リソースパック: ユニットの3Dモデル)
   - `Civ Tactics - Chest UI`(リソースパック: 専用画面)
2. ベータ版のScript APIを使うので、ワールドの設定で「ベータAPI」の実験的機能を有効にする。
   Minecraftは1.21.120以降が必要(調べたのは1.26.71のAPI)。
3. コンパスを使ってメニューを開く。コマンドは [§19](docs/spec/19-commands.md) を参照。

ゲームの流れは [§1 全体の流れ](docs/spec/01-game-flow.md) から読むとよい。

## フォルダ

| 場所 | 中身 |
|---|---|
| [docs/](docs/README.md) | **仕様書と開発用の文書。** コード中の `§13` などの番号もここで引ける |
| [testapia/](testapia/) | ビヘイビアーパック(ゲーム本体) |
| [testapia_models/](testapia_models/) | リソースパック(ユニットの3Dモデル) |
| [testapia_ui/](testapia_ui/) | リソースパック(チェスト風メニュー、マップモニター、ツリー画面) |
| [tools/](tools/) | 文書とコードのずれを調べる道具、自動テスト、Bot同士を戦わせて測る道具 |
| [CLAUDE.md](CLAUDE.md) | Claude Code への指示(開発の進め方) |

## 開発の進め方

先に仕様書を直し、それに合わせてコードを直す。

1. `docs/spec/` の該当する章を、作りたい動きに書き換える。
2. コードを直す。
3. `node tools/check_docs.mjs` で文書とコードのずれを調べ、`node tools/run_tests.mjs` で自動テストを動かす。
4. [docs/verification.md](docs/verification.md) に沿ってMinecraftで確認する。
