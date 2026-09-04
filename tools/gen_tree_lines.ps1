# gen_tree_lines.ps1
# 研究/社会制度ツリー画面(ui/tree_server_form.json)で使う接続線テクスチャを生成する。
#
# セル1マスぶん(52×32px)にちょうど収まる線の画像を、上下左右の組み合わせ(4bit = 15通り)
# ×2色(通常 / 前提取得済みの点灯色)ぶん書き出す。ビットは behavior pack 側の
# scripts/progressTree.js の DIR_UP=1 / DIR_DOWN=2 / DIR_LEFT=4 / DIR_RIGHT=8 と対応し、
# ファイル名は line_<mask>.png(通常)・line_<mask>_on.png(点灯)。
#
# 画像はセルと同じサイズで作ってあり、UI側では拡大縮小せずそのまま描く(拡大すると線が
# にじむため)。セルの大きさを変えるときは、tree_server_form.json の cell_panel / この
# スクリプトの $cellW/$cellH / scripts/treeForm.js の TREE_CELL_W/H をすべて揃えること。
#
# 使い方(Windows PowerShell): powershell -ExecutionPolicy Bypass -File tools/gen_tree_lines.ps1

Add-Type -AssemblyName System.Drawing

$cellW = 52
$cellH = 32
$thickness = 2
$outDir = Join-Path $PSScriptRoot "..\textures\ui\tree"
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Force $outDir | Out-Null }

$centerX = [int]($cellW / 2)
$centerY = [int]($cellH / 2)
$lineX = $centerX - 1   # 縦線の左端
$lineY = $centerY - 1   # 横線の上端

$variants = @(
    @{ Suffix = "";    Color = [System.Drawing.Color]::FromArgb(255, 138, 144, 162) },  # 通常(灰)
    @{ Suffix = "_on"; Color = [System.Drawing.Color]::FromArgb(255, 126, 206, 132) }   # 前提取得済み(緑)
)

foreach ($variant in $variants) {
    $brush = New-Object System.Drawing.SolidBrush($variant.Color)
    for ($mask = 1; $mask -le 15; $mask++) {
        $bitmap = New-Object System.Drawing.Bitmap $cellW, $cellH, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $graphics.Clear([System.Drawing.Color]::Transparent)

        if ($mask -band 1) { $graphics.FillRectangle($brush, $lineX, 0, $thickness, $centerY) }                      # 上
        if ($mask -band 2) { $graphics.FillRectangle($brush, $lineX, $centerY, $thickness, $cellH - $centerY) }      # 下
        if ($mask -band 4) { $graphics.FillRectangle($brush, 0, $lineY, $centerX, $thickness) }                      # 左
        if ($mask -band 8) { $graphics.FillRectangle($brush, $centerX, $lineY, $cellW - $centerX, $thickness) }      # 右
        # 中心の欠け(縦線と横線が交わらない組み合わせ)を埋める
        $graphics.FillRectangle($brush, $lineX, $lineY, $thickness, $thickness)

        $path = Join-Path $outDir ("line_" + $mask + $variant.Suffix + ".png")
        $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
        $graphics.Dispose()
        $bitmap.Dispose()
    }
    $brush.Dispose()
}

Write-Output ("generated " + (Get-ChildItem $outDir -Filter *.png).Count + " textures in " + (Resolve-Path $outDir))
