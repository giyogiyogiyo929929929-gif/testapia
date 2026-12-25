# 20. ファイル構成(開発者向け)

[← 仕様書の目次](../README.md)

| ファイル | 役割 |
|---|---|
| `main.js` | エントリポイント。イベント登録、アクションバーHUD表示 |
| `state.js` | world dynamic property を使ったマップ設定・タイル・ターン状態の永続化。タイル行のメモリキャッシュも管理 |
| `mapGen.js` | マップ生成(地形・資源配置)、tickingarea管理 |
| `civs.js` | 実プレイヤー/テスト国家の身元管理、操作中国家の切り替え |
| `turns.js` | ターン処理、都市産出計算、勝利条件判定、ミサイル着弾処理 |
| `production.js` | 生産キュー式の建造物/ユニット定義と進行管理 |
| `facilities.js` | 施設(即時設置型の建造物)の定義と設置処理 |
| `districts.js` | 区域(都市の生産力で複数ターンかけて建設する構造物)の定義と進行管理 |
| `religion.js` | 宗教(創始・宗教的圧力・信仰者・主流宗教・宗教勝利判定)と宗教ユニットの定義 |
| `adjacency.js` | 隣接マスボーナスの汎用計算エンジン |
| `combat.js` | 戦闘力選択・ダメージ計算・反撃判定・地形進入可否判定 |
| `diplomacy.js` | 外交関係(不可侵条約・同盟)の管理 |
| `progression.js` | 技術/社会制度ツリーの進行管理 |
| `homeMenu.js` | 新しいメニュー(スクロールしないメインメニューと一覧)、短いアクションバー、メニューの見た目の設定(§18) |
| `cityView.js` | 都市の地図。施設・区域を置けるマスと増える量を見て、離れた所から置いたり領有したりする画面(§18。要: 補助リソースパック) |
| `battleView.js` | 戦闘の予測。攻撃した場合のHP・倒せる見込み・反撃を見てから攻撃する画面(§18。要: 補助リソースパック) |
| `raceView.js` | 勝利レース。どの国がどの勝ち方に近いかを1国1行で見せる画面(§18。要: 補助リソースパック) |
| `tileShape.js` | マップ生成で1マス分のブロックを置く。地面・山・木・草花・砂浜などの見た目(§2) |
| `unitBaton.js` | 部隊の指揮棒。押している間、動けるマスを光らせ、放したマスへ戦闘ユニットを動かす(§18。アイテムは `items/baton.json`、光は補助リソースパックの `particles/tile_glow.json`) |
| `progressTree.js` | 研究/社会制度ツリーのツリー状UI(前提条件からの配置計算・接続線の描画・項目の詳細画面)。§18参照 |
| `treeForm.js` | ツリー画面を描くための `TreeFormData`(`gridFormData.js` の薄いラッパー。要: 補助リソースパック) |
| `commands.js` | スラッシュコマンド(カスタムコマンド/`scriptevent`)・各種アクションの実処理 |
| `ui.js` | ActionFormData ベースのメニューUI(§18のチェストUI切り替えも含む) |
| `chestForms.js` | メインメニューをチェストUI風に表示するための `ChestFormData`(§18参照。要: 補助リソースパック `development_resource_packs/testapia_ui`) |
| `gridFormData.js` | `ChestFormData`・`MonitorFormData`・`TreeFormData` の共通実装(タイトルのマーカー文字列でリソースパック側の専用レイアウトに切り替える仕組み) |
| `mapMonitor.js` | マップモニター画面(所有者・都市・地形の全体一覧)。§18参照 |
| `monitorForm.js` | マップモニター画面を描くための `MonitorFormData`(`gridFormData.js` の薄いラッパー。要: 補助リソースパック) |
| `typeIds.js` | `chestForms.js` がアイテムアイコンを描画するための、バニラtypeId→内部数値IDの対応表(データのみ) |
| `unitLabels.js` | `TextPrimitive` によるマス上の戦闘/宗教ユニット常時表示(実験的API、無効時は自動で機能停止) |
| `unitModels.js` | 見た目モデルが用意されているユニット(現状は戦車・戦士・飛行船・戦艦・大砲・近代砲兵・機関銃兵)を実際のエンティティとしてマス上に配置・同期し、人間プレイヤーの移動を直進アニメーションさせる(要: 補助リソースパック `development_resource_packs/testapia_models`)。航空基地に配置される航空ユニットはマス上に存在しないため対象外(飛行船は例外的にマス上に居るので対象。巡航高度で浮かせる) |
| `citySpacing.js` | 都市の間隔の決まり(§5)。都市の建設・メニュー・Botで共通の判定 |
| `airbase.js` | 航空戦(§25)。航空基地の空き枠計算、配置中の航空ユニットの管理、哨戒中ユニットによる迎撃判定、ターン終了時の回復・状態リセット |
| `bots.js` | Bot(自動操作国家)の毎ターンの行動決定と、Botの手番を自動で進める仕組み |
| `i18n.js` | プレイヤーごとの表示言語(日本語/英語)。`tr(ja, en)` によるペア文字列と、送信・フォーム表示時の言語解決(§19「表示言語」参照) |

補助リソースパック `development_resource_packs/testapia_ui`(behavior packとは別ディレクトリ。
ワールド側で個別に有効化する必要がある)には、`ui/server_form.json`(既存の`long_form`
フォーム画面に、チェスト風パネル・マップモニター・ツリー画面への分岐を追加するオーバーライド)・
`ui/chest_server_form.json`(チェスト風パネル本体)・`ui/monitor_server_form.json`
(マップモニター)・`ui/tree_server_form.json`(研究/社会制度ツリー、§18)・`ui/home_server_form.json`(新しいメニュー、§18)・
`ui/city_server_form.json`(都市の地図、§18)・`ui/battle_server_form.json`(戦闘の予測、§18)・`ui/race_server_form.json`(勝利レース、§18)などが入っている。
都市の地図・戦闘の予測・勝利レースの、画面の定義と絵は、同パックの `tools/gen_city_ui.mjs`・`tools/gen_battle_ui.mjs`・`tools/gen_race_ui.mjs`・
`tools/gen_city_tiles.mjs` が書き出すので、直すときはスクリプトのほうを直す。
接続線テクスチャの生成スクリプトは同パックの `tools/gen_tree_lines.ps1`。詳細は§18、および
同パック内の`CREDITS.md`(出典・ライセンス表記)を参照。

もう1つの補助リソースパック `development_resource_packs/testapia_models`(こちらも
behavior packとは別ディレクトリで、ワールド側で個別に有効化する必要がある)には、
各ユニットのエンティティ用モデル(`models/entity/*.geo.json`)・テクスチャ
(`textures/entity/*.png`)・クライアント側エンティティ定義とレンダーコントローラーが
入っている。対応するサーバー側エンティティ定義は behavior pack 側の
`entities/*.entity.json`(`identifier: "civ:tank"` など、スクリプトからの`spawnEntity`
専用で自然発生はしない、押せない/攻撃で消えない完全な置物として定義)。詳細は上記の
「マス上のユニットの3Dモデル表示」および`unitModels.js`を参照。

モデルは**生成スクリプト方式**を採っている(飛行船`airship`・戦車`tank`・戦士`warrior`・
戦闘機`fighter`・戦艦`dreadnought`・対空砲`anti_air`・ミサイル`missile`・空中戦艦`goliath`・
大砲`cannon`・近代砲兵`artillery`・機関銃兵`machine_gunner`・ドラゴン`dragon`)。リソースパック側の
`tools/gen_<名前>.js` が形状定義から `models/entity/<名前>.geo.json`(per-face UV)と
`textures/entity/<名前>.png`(面ごとに1テクセル=1モデル単位で自動配置したアトラス)を
まとめて出力するため、**形を変えたい場合は geo を直接編集せず生成スクリプト側を直して
再生成する**こと(Blockbenchで形だけ動かすとUVが合わなくなる)。
生成スクリプトの中では `east` を x が大きい側の面として扱うが、**Bedrock の geo では `east` は
x が小さい側**で、各面の絵の向きも違う。geo を書き出すとき(`toBedrockUv`)に Bedrock の
決まりへ直しているので、塗りの関数はモデル空間の座標だけを考えればよい。
アニメーションは、`animation_length` を**使っている全ての波の周期の公倍数**にする
(`sin(anim_time * 速さ)` なら 360÷速さの最大公約数 秒)。合っていないと、繰り返すたびに動きが飛ぶ。
`tools/preview_model.js <名前>` はMinecraftを起動せずに4方向のレンダリング画像を
`tools/preview/` に出す確認用ツール(`tools/preview_airship.js` はこれを airship 指定で
呼ぶだけの従来コマンド用ラッパー)。旧モデル一式は `backup/<名前>_v1/` に退避してある。
詳細はリソースパックの `tools/README.md` を参照。

陸軍のモデルは、マスの角寄りに立つ小さいモデル(§13)。中心の旗に当たらないよう、原点から22単位
(約1.4ブロック)より遠くへ出さず、名前の文字に重ならないよう高さは32単位未満にする。

戦士(`warrior`)は青銅器時代の重装歩兵(冠毛付きの兜・鱗の胸甲・赤い上衣・脛当て・右手の槍・左手の円盾)。
頭の大きい3頭身で、高さ約1.9ブロック。円盾にはほかのユニットと同じ赤白の国籍マークが入る。
頭・冠毛・盾腕がわずかに揺れる待機アニメーション(`animation.civ.warrior.idle`)が付いているが、
**胴・右腕・槍はわざと動かしていない** — 槍は石突きを地面に突いて立たせているため、
根元を動かすと穂先が地面から浮いてしまう。

大砲(`cannon`)は前装式の野砲。木の砲架 + 鉄を巻いた輻車輪 + 太い青銅の砲身で、脇に砲弾の山と
弾薬箱を置いてある。前後約2.3ブロック、高さ約1.2ブロック。車輪の轂に赤白の国籍マークが入る。
待機アニメーションは砲架のゆるい旋回と砲身の俯仰(`animation.civ.cannon.aim`)。
**砲身の静止仰角はボーンの rotation で与えている**ので、アニメーションはそこへの加算になる。

近代砲兵(`artillery`)は開脚式(スプリットトレイル)の牽引榴弾砲。ゴムタイヤ + 開いた2本の脚 +
防盾 + 砲口制退器付きの長砲身で、戦車と同じ緑にして大砲との世代差を出してある。前後約2.6ブロック、
高さ約1.4ブロック。防盾の左右に赤白の国籍マークが入る。待機アニメーションは旋回架の緩い旋回と
砲身の俯仰(`animation.civ.artillery.lay`)。**防盾の中央 |x|<4 は砲身の通り道なので塞がない**こと。

機関銃兵(`machineGunner` / エンティティは `civ:machine_gunner`)はつばの広い鉄兜 + 野戦服の歩兵。
二脚で支えた水冷ジャケット付きの重機関銃を両手で抱え、給弾ベルトが銃の右から足元の弾薬箱へ垂れている。
高さ約1.75ブロックで戦士と同じ頭身(並べると青銅の兜 → 鉄兜、槍 → 銃で時代差が分かる)。
胸に赤白の国籍章。待機アニメーションで動かしているのは頭の見回しと給弾ベルトの揺れだけ
(`animation.civ.machine_gunner.idle`)で、**銃は `body` の子・腕は別ボーンなので、腕を動かすなら銃も同じ量だけ回す**必要がある。
