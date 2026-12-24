# 25. 航空戦

[← 仕様書の目次](../README.md)

航空ユニット(支援偵察機・支援防御機・戦闘機・戦略爆撃機、§8)は、陸軍/海軍ユニットと違って
**マス上を移動しない**。都市の**航空基地**に配置され、そこから直接出撃・略奪する
(Civilization VIの航空基地の考え方を踏襲。管理は `airbase.js` が一手に担う)。

> 飛行船(`airship`)は `domain: "air"` だがこの節の対象外。航空基地の枠を使わずマス上に
> 配置され、通常の戦闘ユニットと同じように移動・攻撃する(§8)。この節が扱うのは
> `unitClass: "air"` かつ `requiresAirbaseCapacity` を持つ4種のみ。

## データの持ち方

- `city.airbase.units = []` … その都市の航空基地に配置中の航空ユニットの配列
  (`tile.combatUnit` のような単一スロットではなく、複数機を1つの都市にまとめて置ける)。
- 個々のユニットは `{ id, label, hp, maxHp, unitClass: "air", airRole, rangedCombatStrength,
  meleeCombatStrength, interceptCombatStrength?, movement, attackRange, domain: "air",
  ownerId, ownerName, patrol, actedThisTurn, interceptedThisTurn }` の形を持つ。
  `airRole` は `"recon"|"defense"|"fighter"|"bomber"`。`interceptCombatStrength` は
  支援偵察機と戦略爆撃機が持たない(哨戒不可の目印)。
- `movement` は出撃距離ではなく**移設(rebase)時の航続距離**、`attackRange` は拠点から出撃
  できる**攻撃射程**として使われる(既存の `getAttackRange` をそのまま流用)。

## 航空基地の空き枠

| 供給源 | 空き枠 | 備考 |
|---|---|---|
| 都心 | +1 | 都市が存在する限り常に付与される基礎枠 |
| 飛行場(区域専用建造物、§10) | +8 | 工業地帯限定、前提技術「航空力学」 |
| 滑走路(施設、§9) | +3(1つにつき) | 帰属都市(`belongsToCityKey`)が一致する滑走路の数だけ加算 |

合計枠は `airbase.js` の `getAirbaseCapacity(city, cityKey, tiles)` がその場で算出する
(専用のキャッシュ値は持たず、必要な箇所で毎回計算する軽量な処理)。空き枠が無い状態で
航空ユニットの生産が完了すると、他の配置失敗(陸軍の「周囲に空きマスが無い」等)と同様に
生産が中止され、進行度は保持される(`cancelReason: "noAirbaseCapacity"`)。

## 出撃(攻撃)

`cmdAirStrike`(`commands.js`)。拠点(baseTx, baseTz)から攻撃距離内にある、戦争中の相手のユニット/都市を
直接攻撃する(既存の `getAttackableTargets`/`getAttackableCityTargets` を拠点座標基準で
そのまま再利用)。通常の戦闘解決は陸海軍と全く同じ計算式(`resolveCombat`/`resolveCityAttack`、
§13)を使う。1ユニット1ターン1回まで(`actedThisTurn`)。

## 迎撃(2段構え)

出撃(攻撃・略奪)は、通常の戦闘解決の前に以下の順で迎撃判定を受ける
(`commands.js` の `tryInterceptAirStrike`):

1. **対空砲(`antiAir`、§17)**: 既存の `findInterceptingAntiAirCity` を共用。範囲内に未使用の
   対空砲があれば**確実に撃墜**され、出撃自体が不発になる(反撃・ダメージ計算は一切発生しない)。
2. **哨戒中の空軍ユニット**: 対空砲が見つからなかった場合のみ、`airbase.js` の
   `findInterceptingPatrolUnit` が、目標マスから拠点までの距離が `AIR_PATROL_INTERCEPT_RADIUS`
   (1マス)以内で、かつ哨戒状態(`patrol: true`)かつ今ターン未使用(`interceptedThisTurn: false`)
   の迎撃ユニットを、`interceptCombatStrength` が最も高いもの1体だけ選ぶ。見つかれば
   `resolveAirPatrolInterception`(`combat.js`)が、対空砲とは違い**迎撃側の戦闘力で
   一方的にダメージを与えるだけ**(迎撃側はダメージを受けない)。撃墜できれば出撃は不発、
   撃墜できなければダメージを負ったまま出撃(攻撃/略奪)が続行される。
   支援偵察機(`airRole: "recon"`)は自身は哨戒できないが、同じ拠点に配置されているだけで
   迎撃ユニットの `interceptCombatStrength` に `RECON_INTERCEPT_SUPPORT_BONUS`(+10)を与える。

迎撃するのは、対空砲も哨戒中のユニットも、**出撃した国と戦争中の国のものだけ**。

## 哨戒の切り替え

`cmdSetAirPatrol`。戦略爆撃機・支援偵察機以外は、いつでも哨戒のON/OFFを切り替えられる
(`actedThisTurn` を消費しない)。

## 略奪(戦略爆撃機のみ)

`cmdAirPillage`。壊せる施設・建造物が無いマスは選べず、出撃もしない(迎撃を受けない)。HPが最大値の`PILLAGE_MIN_HP_RATIO`(50%)以上残っている場合のみ実行できる。
攻撃距離内にある、戦争中の相手の領有マスを対象に:

- マスに施設(§9)があれば、その施設を破壊する(`tile.facility = null`)。
- マスに完成済みの区域(§10、建設中は対象外)があり、帰属都市がその区域向けの区域専用建造物を
  保有していれば、そのうち1つを無効化する(`city[id] = false`。`exclusiveGroup` を持つ
  発電所の切り替え(§24)と同じ `onReplaced` フックを流用)。

陸軍の略奪と異なり、戦利品・ゴールドは一切得られない(ダメージを与えるだけの妨害目的)。
1ユニット1ターン1回まで(`actedThisTurn`。出撃と共有)。

## 移設(rebase)

`cmdRebaseAirUnit`。航続距離(`movement`)以内にある自国の別の航空基地(空き枠が必要)へ、
ユニットをそのまま移す(マス上の経路探索は行わない、瞬間的な拠点間の付け替え)。1ユニット
1ターン1回まで(`actedThisTurn`。出撃・略奪と共有)。

## ターン終了時の回復

`airbase.js` の `resetAndHealBasedAirUnitsForTurn(playerId, tiles)` を、そのプレイヤーの
手番開始時(`processPlayerTurnStart`)に呼ぶ。**前ターン行動しなかった**(`actedThisTurn`が
`false`のまま、迎撃で使われた場合も「行動」扱いになる)ユニットだけ、`getAirHealAmount(city)`
ぶん回復する(飛行場のある都市は`AIR_HEAL_AIRPORT`=40、無ければ`AIR_HEAL_BASE`=20)。
同じタイミングで `actedThisTurn`/`interceptedThisTurn` を新しいターン向けにリセットする
(`patrol` は持ち越す)。

## 都市の占領・消滅との関係

- 都市が占領される(`cmdCaptureCity`)と、その航空基地に配置中だった旧オーナーの航空ユニットは
  地上で捕捉されたものとして**全機撃墜**扱いになる(マス上に存在しないため、占領側が引き継ぐ・
  逃げる、といった選択肢は実装していない)。滑走路・飛行場そのものは他の施設/区域と同じく
  占領側にそのまま引き継がれるため、次に生産する航空ユニットからは通常通り使える。
- 都市が消滅する(`destroyCity`。食料不足による崩壊)と、その都市オブジェクト
  ごと航空基地も失われる(他の都市データ同様、特別なメッセージは出ない)。

## UI

メインメニューの「航空部隊一覧」(`ui.js` の `openAirbaseUnitsMenu`)から、全都市の
配置中ユニットをまとめて一覧・操作できる(`openMyUnitsMenu`と同じく、その場にいる必要は無い)。
選択すると出撃/略奪/哨戒切り替え/移設のアクションメニュー(`openAirUnitActionMenu`)を開く。
出撃・略奪・移設の対象選択画面は、既存の移動/攻撃メニューと同じ「モニター風グリッド表示」
(§18)にも対応しており、プレイヤー個人の設定(メインメニューの「ユニット操作を〜に切り替える」、
`UNIT_ACTION_UI_STYLE_KEY`)ひとつで戦闘/宗教/航空ユニットすべての文字リスト版/モニター版が
一括で切り替わる。拠点(都心タイル)を中心とした範囲を表示し、出撃・略奪先は赤色の
`attack_target`マーカー、移設先はミント色の`move_reachable`マーカーで強調する(航空ユニット
自体はマス上に存在しないため、マス上に描画されるのはあくまで対象・移設先のマーカーのみ)。

**航空基地の空き枠(容量)を確認できる場所**は次の3箇所:
- 「航空部隊一覧」を開くと、冒頭に自国の全都市ぶんの空き枠(`使用数/容量`)が一覧表示される。
- ユニット生産メニュー(`openProductionCategoryMenu`)で、戦闘機/爆撃機/支援偵察機/支援防御機
  のボタンにその都市の空き枠が併記される。空き枠が無い場合はボタンが出ず、画面の本文に
  「航空基地の空き枠がありません」という理由が出る(`canStartProduction`のメッセージをそのまま表示)。
- 移設(Rebase)メニュー(`openAirRebaseMenu`)では、移設先候補となる自国都市ごとに空き枠を表示する。

## 既知の制約

- 空母(carrier)による洋上基地は未実装(このMODに空母ユニット自体が存在しないため)。
- このアップデート以前に生産されていた戦闘機/爆撃機(`tile.combatUnit`に直接配置される旧方式)
  とのセーブ互換は無い(移行ツールなし。§21と同じ「ワールドをまたぐ互換性は保証しない」方針)。
  導入時は新しいゲームから始めることを推奨する。
- Botも航空ユニットを生産・運用する(§3-1の7.・12.)。ただし空爆・略奪・移設・哨戒までで、
  次の2点は行わない: **哨戒の解除**(損傷して回復に専念する場合を除く)と、**区域専用建造物の
  略奪**(施設のあるマスのみを略奪対象にしている)。
