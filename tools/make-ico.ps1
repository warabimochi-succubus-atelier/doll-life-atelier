# アプリのファイル（exe）のアイコン icons/app.ico を作る。小さい大きさは、つぶれないように顔に寄せて切り出す。
# 使い方（Windows の PowerShell）：./tools/make-ico.ps1
param([string]$Source = "$PSScriptRoot/../icons/icon-512.png", [string]$Out = "$PSScriptRoot/../icons/app.ico")
Add-Type -AssemblyName System.Drawing
$face = @(95, 45, 335); $bust = @(65, 20, 420); $all = @(0, 0, 512) # 切り出す所（元の絵 512 での左・上・一辺）
$sizes = @(@(16, $face), @(20, $face), @(24, $face), @(32, $face), @(40, $face), @(48, $bust), @(64, $bust), @(96, $all), @(128, $all), @(256, $all))
$image = [Drawing.Bitmap]::new((Resolve-Path $Source).Path)
$pngs = foreach ($s in $sizes) {
  $n = $s[0]; $x, $y, $w = $s[1]
  # 4倍で描いて角を丸く抜いてから縮める（縁をなめらかにするため）
  $m = $n * 4; $big = [Drawing.Bitmap]::new($m, $m); $g = [Drawing.Graphics]::FromImage($big)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'; $g.SmoothingMode = 'AntiAlias'
  $tile = [Drawing.Bitmap]::new($m, $m); $t = [Drawing.Graphics]::FromImage($tile)
  $t.InterpolationMode = 'HighQualityBicubic'; $t.PixelOffsetMode = 'HighQuality'
  $edge = [Drawing.Imaging.ImageAttributes]::new(); $edge.SetWrapMode('TileFlipXY')
  $t.DrawImage($image, [Drawing.Rectangle]::new(0, 0, $m, $m), $x, $y, $w, $w, 'Pixel', $edge)
  $r = [Math]::Round($m * 0.36); $path = [Drawing.Drawing2D.GraphicsPath]::new() # 角の丸みの直径（一辺の 36%）
  $path.AddArc(0, 0, $r, $r, 180, 90); $path.AddArc($m - $r, 0, $r, $r, 270, 90); $path.AddArc($m - $r, $m - $r, $r, $r, 0, 90); $path.AddArc(0, $m - $r, $r, $r, 90, 90); $path.CloseFigure()
  $g.FillPath([Drawing.TextureBrush]::new($tile), $path)
  $small = [Drawing.Bitmap]::new($n, $n); $h = [Drawing.Graphics]::FromImage($small)
  $h.InterpolationMode = 'HighQualityBicubic'; $h.PixelOffsetMode = 'HighQuality'
  $h.DrawImage($big, [Drawing.Rectangle]::new(0, 0, $n, $n), 0, 0, $m, $m, 'Pixel', $edge)
  $stream = [IO.MemoryStream]::new(); $small.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
  foreach ($d in $t, $g, $h, $tile, $big, $small) { $d.Dispose() }
  , $stream.ToArray()
}
$image.Dispose()
# ICO：見出し（6バイト）、大きさごとの項目（16バイトずつ）、PNG の並び
$file = [IO.MemoryStream]::new(); $w = [IO.BinaryWriter]::new($file)
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$at = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $n = $sizes[$i][0] % 256 # 256 は 0 と書く決まり
  $w.Write([byte]$n); $w.Write([byte]$n); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$at)
  $at += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write([byte[]]$p) }
[IO.File]::WriteAllBytes($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Out), $file.ToArray())
"$($sizes.Count) 種類の大きさ、$($file.Length) バイト"
