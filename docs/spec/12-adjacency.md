# 12. 隣接ボーナスシステム

[← 仕様書の目次](../README.md)

`adjacency.js` が提供する汎用エンジン。**建造物・施設・区域ともに、ルールを1つ追加するだけで
隣接マスに応じたボーナスを持たせられる**(反映側のコードは変更不要)。

```js
adjacencyBonuses: [
    { id: "quarryMountain", label: "山・山脈からの採石恩恵",
      match: matchesTerrainWeighted({ mountain: 1, mountainRange: 2 }), yieldPerMatch: { production: 1 } },
],
```

- `match`: 隣接マス1つがルールに合致するかを判定する関数。ヘルパーが用意されている:
  - `matchesTerrain(...types)` — 指定した地形のいずれか(すべて重み1)
  - `matchesTerrainWeighted({ mountain: 1, mountainRange: 2 })` — 地形タイプごとに異なる重み
    (倍率)を設定できる版。`match` は真偽値の代わりに数値(重み)を返せるようになっており、
    「山脈は山の2倍の恩恵」のような表現に使う(採石場・聖地・工業地帯の山ボーナスで使用)。
  - `matchesResource(...resources)` — 指定した資源のいずれか
  - `matchesBuilding(buildingId)` — 隣が指定の建造物(`city[buildingId]`)を持つ都市マスか
  - `matchesFacility(facilityId)` — 隣が指定の施設(省略時は施設なら何でも)を持つマスか
  - `matchesDistrict(districtId)` — 隣が指定の区域(省略時は区域なら何でも)を持つマスか
  - `matchesAnyCity()` — 隣に何らかの都市があるか
  - 上記で表現できない条件は `match` に直接カスタム関数を書ける。
- `yieldPerMatch`: 条件を満たす隣接マス1つ(重み1)につき加算する量(`food`/`production`/
  `oil`/`faith`/`iron` など任意のキーを使える)。
- `maxMatches`(加算対象にする重みの合計値の上限)、`oncePerTile`(1つでも合致すれば固定量を
  1回だけ加算)もオプションで指定可能。
- 建造物側は `getBuildingAdjacencyYields()`、施設側は `getFacilityAdjacencyYields()`、
  区域側は `getDistrictAdjacencyYields()` が `turns.js` の産出計算(`getCityCurrentYields`)
  から自動的に呼ばれ、都市の産出量に合算される(§6の産出倍率の対象にも含まれる)。建造物と区域のボーナスは
  人口に関係なく入る。施設のボーナスは、人口が働いているマス(§6)の分だけ入る。
- `getAdjacentTiles`/`getAdjacencyBonus` は任意のマス座標に対して使える汎用関数なので、
  区域(都市とは別のマス)のボーナス計算にもそのまま使われている。
