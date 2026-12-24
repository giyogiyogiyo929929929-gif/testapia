# 19. スラッシュコマンド一覧

[← 仕様書の目次](../README.md)

**2つの入り口がある**(`commands.js`):

1. **本物のカスタムスラッシュコマンド**(`registerCustomCommands()`): `/civ:settle` のように
   コマンドごとに独立して登録され、コマンド名・列挙型の引数(生産物ID・施設IDなど)ともに
   バニラのコマンドUIでタブ補完/候補表示が効く。列挙型は `PRODUCTION_DEFS` などの定義から
   自動生成しているため、新しい生産物・施設・区域を増やしてもここのコードは変更不要。
2. **`/scriptevent` 経由**(`registerScriptCommands()`): `/scriptevent civ:cmd settle` の
   ように、`civ:cmd` というIDのスクリプトイベントへ文字列引数を渡す従来からの入り口。
   入力補完は効かないが、コマンドブロック/ファンクションなど `/scriptevent` を使う場面向けに
   そのまま残している。`buildworker`・`buildmissile`・`buildtp`(交易所)という短い書き方は、こちらだけで使える。
   知らない言葉を渡すとコマンド一覧を表示する。

どちらも同じ `cmd*` 関数(commands.js)を呼び出すので、挙動は完全に同一。カスタムコマンドの
コールバック中はワールドを変更できない(Bedrock側の制約)ため、実際の処理は `system.run()` で遅らせて行う。

> ⚠️ **カスタムコマンドの定義は `/reload` だけでは更新されない**(Bedrock側の既知の制約:
> 登録済みコマンドの引数構成を reload 中に変更しようとすると失敗する)。コマンド定義を
> 変更した場合は、ワールドを一度抜けて入り直す(またはワールドを新規作成する)必要がある。
> 登録は1コマンドずつ try/catch で独立させてあるので、reload時にこの制約に当たっても
> 他のコマンドの登録が巻き添えで失敗することはない。

```
/civ:generate <幅> <高さ>   マップ生成(OPのみ)
/civ:join                  ゲームに参加
/civ:joinall               ワールドにいる全プレイヤーを一括で参加待機状態にする(OPのみ)
/civ:start                 ゲーム開始(OPのみ)
/civ:end                   ゲームをリセット(OPのみ)
/civ:endturn               自分のターンを終了
/civ:forceendturn          (OP専用) 手番を強制的にスキップ(応答不能なプレイヤー対策)
/civ:claim                 周囲の土地を領有(コスト: 人口1)
/civ:buyrights              開拓権を獲得(コスト: 首都人口2)
/civ:settle                都市を建設(コスト: 開拓権x1、初回首都は無料)
/civ:build <worker|warrior|spearman|pikeman|archer|battleship|horseman|knight|tank|swordsman|
            musketman|modernInfantry|catapult|cannon|artillery|crossbowman|machineGunner|
            cruiser|dreadnought|uoooo|airRecon|airDefense|fighter|bomber|missile|
            tradingPost|granary|aqueduct|sewer|obelisk|market|pyramids|greatLighthouse|trainingGround|
            wall|antiAir|capital|
            reactorRestart|satellite|moonLanding|marsShip>
                            生産を開始(生産物IDの全一覧は§8参照。航空ユニットはマスではなく
                            航空基地に配置される、§25)
/civ:cancelbuild             進行中の生産を中止(蓄積分は次に引き継ぎ)
/civ:rushbuy                 進行中の生産をゴールドで即時購入する(§23)
/civ:giftgold <国家ID> <金額>  他国家にゴールドを贈与する(§23)
/civ:chop                   森林を伐採して住宅上限+1
/civ:install <quarry|blacksmith|harbor|pasture|camp|plantation|meteorCraterMine|airstrip>
                            足元の空き領有マスに施設を設置(施設IDの全一覧は§9参照)
/civ:district <sacredSite|industrialZone|campus>  足元の空き領有マスに区域の建設を開始(帰属都市の生産力を使用)
/civ:districtbuilding <shrine|library|cathedral|seminary|pilgrimageRoad|workshop|factory|coalPowerPlant|
                        oilPowerPlant|nuclearPowerPlant|airport>
                            足元の区域に専用の建造物を建設開始(帰属都市の生産力を使用、§10・§25参照)
/civ:foundreligion          宗教を創始する(国家全体の信仰力100以上、かつ聖地が必要)
/civ:renamereligion <名前>  創始した宗教の名前を変更する
/civ:buyreligious <missionary|apostle|inquisitor>
                            都市の信仰力を使って宗教ユニットを購入(条件は§11)
/civ:research <技術ID>      技術の研究を開始する
/civ:civic <社会制度ID>     社会制度の研究を開始する
/civ:launch <x> <z>         指定マスへミサイルを発射
/civ:info                   現在の情報を表示
/civ:menu                   メニューを開く
/civ:help                   コマンド一覧を表示(生産物や施設などのIDは、定義から自動で並べる)
/civ:addciv [名前]          ソロテスト用の国家を追加(OPのみ)
/civ:addbot [名前]          Botを追加し、ゲーム開始前であれば即座に参加させる(OPのみ)
/civ:switchciv [番号]       操作中の国家を切り替える
/civ:civs                   操作できる国家の一覧を表示
/civ:lang [ja|en]           表示言語を切り替える(自分だけに反映。省略時は日本語/英語を交互に切替)
```

(外交、戦闘、占領、宗教ユニットの移動/布教/攻撃/審問の開始/弾圧/異教徒排除、デバッグ機能などはメニュー操作が主。詳細はコード参照)

## 表示言語(日本語/英語)

プレイヤーごとに表示言語を日本語(既定)か英語に切り替えられる。`/civ:lang` のほか、
メインメニュー下部の「[Language] 言語 / Language」ボタンでも切り替えられる。設定は実プレイヤー本人に
保存され(`civ:lang`)、操作中の仮想国家には関係しない。

- チャット・アクションバー・メニューは、受け取るプレイヤーの言語で表示される(全体チャットも受け手ごとに別々の言語で届く)。
- マス上のユニットラベル(`unitLabels.js`)は全員が同じものを見るため、オンラインの全員が英語のときだけ英語、それ以外は日本語。
- カスタムコマンドの説明文は登録時に1つに決まるため、「日本語 / English」の併記。
- 保存済みの名前(自動命名の都市名・宗教名など)は作成時に両言語を持つ。プレイヤーが入力した名前はそのまま表示される。
