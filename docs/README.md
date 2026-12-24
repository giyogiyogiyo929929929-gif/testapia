# 文書の目次

ゲームの仕様はすべてこのフォルダにある。動きを変えるときは、先にここを直してからコードを直す。

## 開発用の文書

| 文書 | 内容 |
|---|---|
| [todo.md](todo.md) | やることリスト。Minecraftで確かめること、直すこと、あとで決めること |
| [architecture.md](architecture.md) | コードの構成、保存データ、ユニットモデルや専用画面を構成するファイル(英語) |
| [conventions.md](conventions.md) | コードを書くときの決まり。表示文字、日英対応、性能、パックのバージョン(英語) |
| [decisions.md](decisions.md) | 「なぜそうしたか」の記録 |
| [balance-2026-12-24.md](balance-2026-12-24.md) | ゲームバランスの測定結果と、直すならどこからか |
| [verification.md](verification.md) | Minecraftでの動作確認の手順 |
| [plans/_template.md](plans/_template.md) | 大きな機能を作る前に書く計画のひな形 |
| [plans/match-ending.md](plans/match-ending.md) | 計画: 試合の終わり方を直す(実装済み、Minecraftでは一部確認) |
| [plans/growth-and-bots.md](plans/growth-and-bots.md) | 計画: 人口と都市を増やす意味を作り、Botを戦えるようにする(実装済み、Minecraft未確認) |
| [plans/late-game.md](plans/late-game.md) | 計画: 終盤の数値を直す(実装済み、Minecraft未確認) |
| [plans/unit-upgrade.md](plans/unit-upgrade.md) | 計画: 古いユニットを新しくし、余った生産力を使えるようにする(実装済み、Minecraft未確認) |
| [plans/science-victory.md](plans/science-victory.md) | 計画: 科学勝利(宇宙開発)を足す(実装済み、Minecraft未確認) |
| [plans/housing-amenities.md](plans/housing-amenities.md) | 計画: 住宅と快適性を足す(住宅は実装済み、Minecraft未確認。快適性は相談中) |
| [plans/city-projects.md](plans/city-projects.md) | 計画: Botの破産を防ぎ、空いた都市の使い道を選べるようにする(破産のほうは実装済み、Minecraft未確認。使い道は相談中) |

## 仕様書

**章番号(§)は変えない。** コードのコメント約100か所が `§13` のような番号で参照している。
新しい仕組みを足すときは、26番から順に使う。

スクリプトの場所はすべて `testapia/scripts/`。

| § | 仕様 | 主なコード | コードとの照合 |
|---|---|---|---|
| 1 | [全体の流れ](spec/01-game-flow.md) | `commands.js` `turns.js` | 照合済み(2026-12-24) |
| 2 | [マップとマス](spec/02-map-and-tiles.md) | `mapGen.js` `state.js` | 照合済み(2026-12-24) |
| 3 | [国家(civ)とソロテスト、Bot](spec/03-civs-and-bots.md) | `civs.js` `bots.js` | 照合済み(2026-12-24) |
| 4 | [ターン制](spec/04-turns.md) | `turns.js` | 照合済み(2026-12-24) |
| 5 | [領有・都市](spec/05-territory-and-cities.md) | `commands.js` | 照合済み(2026-12-24) |
| 6 | [人口・住宅・食料・成長・飢餓](spec/06-population-and-food.md) | `turns.js` | 照合済み(2026-12-24) |
| 7 | [労働者と行動回数](spec/07-workers.md) | `commands.js` `facilities.js` | 照合済み(2026-12-24) |
| 8 | [生産(建造物・ユニット)](spec/08-production.md) | `production.js` | 照合済み(2026-12-24) |
| 9 | [施設](spec/09-facilities.md) | `facilities.js` | 照合済み(2026-12-24) |
| 10 | [区域](spec/10-districts.md) | `districts.js` | 照合済み(2026-12-24) |
| 11 | [宗教](spec/11-religion.md) | `religion.js` | 照合済み(2026-12-24) |
| 12 | [隣接ボーナス](spec/12-adjacency.md) | `adjacency.js` | 照合済み(2026-12-24) |
| 13 | [戦闘](spec/13-combat.md) | `combat.js` | 照合済み(2026-12-24) |
| 14 | [科学・文化ツリー](spec/14-tech-and-civics.md) | `progression.js` | 照合済み(2026-12-24) |
| 15 | [外交](spec/15-diplomacy.md) | `diplomacy.js` | 照合済み(2026-12-24) |
| 16 | [勝利条件と勝利ポイント](spec/16-victory.md) | `turns.js` | 照合済み(2026-12-24) |
| 17 | [ミサイル](spec/17-missiles.md) | `turns.js` `commands.js` | 照合済み(2026-12-24) |
| 18 | [UIメニュー構成](spec/18-ui.md) | `ui.js` `homeMenu.js` `cityView.js` `battleView.js` `raceView.js` `mapMonitor.js` `progressTree.js` | チェストUIの見た目・デバッグの編集画面の細部以外(2026-12-24) |
| 19 | [スラッシュコマンド](spec/19-commands.md) | `commands.js` | 照合済み(2026-12-24) |
| 20 | [ファイル構成](spec/20-file-structure.md) | (全体) | 照合済み(2026-12-24) |
| 21 | [既知の制約・設計メモ](spec/21-known-constraints.md) | (全体) | ベータ機能の一覧以外(2026-12-24) |
| 22 | [最近の実装改善](spec/22-recent-improvements.md) | `state.js` | 照合済み(2026-12-24) |
| 23 | [ゴールド](spec/23-gold.md) | `turns.js` `commands.js` | 照合済み(2026-12-24) |
| 24 | [工業地帯の電力インフラ](spec/24-power-infrastructure.md) | `turns.js` `districts.js` | 照合済み(2026-12-24) |
| 25 | [航空戦](spec/25-air-combat.md) | `airbase.js` | 照合済み(2026-12-24) |

### 「コードとの照合」の見方

この仕様書は、コードを後から説明していた旧READMEを章ごとに分けたもの。古い記述が残っている
可能性があるので、どこまで確かめたかを書いておく。

- **未照合**: まだ確かめていない。食い違いがあれば、今の動きを表しているのはコードのほう。
- **〜のみ**: 書いてある範囲だけ確かめた。それ以外は未照合と同じ扱い。
- **〜以外(日付)**: 書いてある所のほかは確かめた。
- **照合済み(日付)**: 章全体を確かめた。食い違いがあれば、コードのバグとして直す。

章を触るときに、その章全体をコードと見比べて「照合済み(日付)」に変えていく。
