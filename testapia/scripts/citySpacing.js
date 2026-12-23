// citySpacing.js
// 都市どうしの間隔の決まり(§5)。都市の建設(commands.js)、メニュー(ui.js)、Bot(bots.js)で同じ判定を使う。

import { tileDistance } from "./combat.js";

/** 新しい都市は、どの国の都市からもこのマス数以上離れている必要がある(縦・横・斜めを1と数える)。 */
export const MIN_CITY_SPACING = 4;

/** 全ての国の都市の座標一覧。 */
export function listCityPositions(tiles) {
    const positions = [];
    for (const key in tiles) {
        if (!tiles[key].city) continue;
        const [tx, tz] = key.split(",").map(Number);
        positions.push({ tx, tz });
    }
    return positions;
}

/**
 * (tx, tz) が、すべての都市からMIN_CITY_SPACING以上離れているかどうか。
 * @param {{ tx: number, tz: number }[]} cityPositions listCityPositionsの結果(多くのマスを調べるときは使い回す)
 */
export function isFarEnoughFromCities(tx, tz, cityPositions) {
    return cityPositions.every((c) => tileDistance(tx, tz, c.tx, c.tz) >= MIN_CITY_SPACING);
}
