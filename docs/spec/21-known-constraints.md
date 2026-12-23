# 21. 既知の制約・設計メモ

[← 仕様書の目次](../README.md)

- Script APIにはワールドの実際のシミュレーション距離設定を取得する手段が無いため、
  `mapGen.js` の `ASSUMED_SIMULATION_RANGE_BLOCKS` は保守的な仮定値。ワールド設定に応じて
  調整可能。
- オフラインの実プレイヤーの `DynamicProperty` は読み書きできない(Bedrock Script APIの制約)。
  外交・研究などの処理は、対象がオフラインの場合はスキップされる。
- `/civ:start` は研究・文化・外交・首都フラグ・宗教(創始状態/名前/購入回数/審問状態)・
  戦略資源在庫をリセットするが、**勝利ポイントはリセットしない**(意図的な仕様。レート的な値
  として扱うため)。
- 産出量計算(`getCityCurrentYields`)は「人口の数だけ、優秀なマスから自動で働かせる」方式。
  建造物・施設の隣接ボーナスは人口に関係なく常時加算される。
- テスト国家(仮想国家)のデータは `/civ:end` / ゲームリセットでは消えず、ワールドに残り続ける
  (何度でも `/civ:join` し直せる)。**ただしBot(isBot:true)は例外で、`/civ:end`・デバッグ
  即時勝利・通常の勝利(ソロ/宗教/同盟)による自動リセットのいずれでも自動的に削除される**
  (`turns.js` の `resetGameState`、`civs.js` の `removeAllBots`)。対戦のたびにOPがBotを
  手動で片付ける手間を省くための挙動で、手動で追加したテスト国家(isBot:false)は対象外
  (OPが意図的に残している可能性があるため)。国家管理メニューからの手動削除(§18)は、
  ゲーム開始後はできない制約があるのと違い、この自動削除はゲームの終了そのものに伴う処理
  のため常に行われる。
- **ゲーム内表示(チャット・アクションバー・メニューのbody/button/title)に絵文字は使わない**。
  Minecraft Bedrockのデフォルトフォントは大半の絵文字グリフを描画できず豆腐(□)になるため、
  既存の `[Worker]`/`[Food]`/`[Missile]` などと同じ `[英単語]` 形式のブレースタグで代替する
  (`§`カラーコードは絵文字ではないのでそのまま使ってよい)。コード中のコメント(`💡`など)は
  開発者向けで実際には表示されないため対象外。
- カスタムスラッシュコマンド(§19)の定義変更は `/reload` では反映されない。ワールドを
  一度抜けて入り直す必要がある(Bedrock側の既知の制約)。
- ベータ版のScript APIを使うため、ワールドの「ベータAPI」実験的機能が無効だと、スクリプト全体が
  読み込まれない(一部の機能だけが止まるのではない)。ベータ版にしかない機能で使っているのは、
  チャットの検知(`world.beforeEvents.chatSend`、§17の `.missile` / `.nuke`)だけ。
- `testapia/manifest.json` の `@minecraft/server` と `@minecraft/server-ui` は `"beta"` と書き、
  常にゲームに入っている最新のベータ版を使う(Minecraft 1.21.120以降で使える書き方)。
  ゲームの更新でAPIの仕様が変わると、番号を変えていなくても動かなくなることがある。
- `TextPrimitive`(マス上のユニット表示、`unitLabels.js`)の処理で例外が出た場合は、それを捕まえて
  ラベル機能だけを静かに無効化する。他の機能には影響しない。
- 産出量の倍率(§6)は `turns.js` の1箇所(`getCityCurrentYields`)でだけ適用され、実際の値は
  `state.js` の試合の設定(`getMatchSettings().yieldMultiplier`, 既定`2`)から読む。
  §8〜§12 に書かれている各ボーナスの数値は、この倍率を掛ける前の基礎値。
- 国家を操作中の「仮想プレイヤー」(`getActingPlayer()`, civs.js)は、実プレイヤーを `Proxy` で
  ラップして id/name/DynamicProperty だけを差し替えたもの。`location`/`dimension`/
  `sendMessage` などのネイティブなプロパティ・メソッドは、常に実プレイヤー本体に委譲される
  (以前は `Object.create` によるプロトタイプ委譲だったが、ネイティブ側が実体を正しく認識できず
  `sendMessage` やゲッターが失敗する不具合があったため `Proxy` に置き換えた)。
- `bots.js` は `commands.js` の `cmdClaim`/`cmdSettle` などを呼ぶために `commands.js` を
  import し、`commands.js` 側もゲーム開始/ターン終了のたびにBotへ手番を回すため `bots.js` を
  import する(意図的な相互import)。どちらの呼び出しも関数本体の中(全モジュールの読み込みが
  終わった後に実行される)でしか行われないため、ESモジュールの仕様上安全に解決される。
  ゲーム開始・ターン終了・強制ターン終了は、必ず `bots.js` の Auto版(`startGameAuto`/
  `endTurnAuto`/`forceEndTurnAuto`)経由で呼ぶこと。`turns.js` の素の関数を直接呼ぶと、
  手番がBotに回ってきたときにBotが行動せず止まったままになる。
