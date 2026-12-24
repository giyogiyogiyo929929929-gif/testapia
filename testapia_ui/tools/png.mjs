// 絵を作るスクリプトが共通で使う、PNGの書き出し。直接は動かさない。
import zlib from "node:zlib";

/** 左上から順に並べた色([r,g,b,a])を、幅W・高さHのPNGにする。 */
export function png(pixels, W, H) {
    const chunk = (type, data) => {
        const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
        const out = Buffer.alloc(body.length + 8);
        out.writeUInt32BE(data.length, 0);
        body.copy(out, 4);
        out.writeUInt32BE(zlib.crc32(body), body.length + 4);
        return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(W, 0);
    head.writeUInt32BE(H, 4);
    head.set([8, 6, 0, 0, 0], 8);
    const raw = Buffer.alloc(H * (W * 4 + 1));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) raw.set(pixels[y * W + x], y * (W * 4 + 1) + 1 + x * 4);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
