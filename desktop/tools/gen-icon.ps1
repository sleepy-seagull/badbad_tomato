# 生成 badbad_tomato 图标：build/icon.png (256) + assets/tray.png (32)
Add-Type -AssemblyName System.Drawing

$root = Split-Path $PSScriptRoot -Parent
$buildDir = Join-Path $root 'build'
$assetsDir = Join-Path $root 'assets'
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null
New-Item -ItemType Directory -Force -Path $assetsDir | Out-Null

$red   = [System.Drawing.Color]::FromArgb(230,57,70)
$redHi = [System.Drawing.Color]::FromArgb(80,255,107,107)
$dark  = [System.Drawing.Color]::FromArgb(26,26,46)
$green = [System.Drawing.Color]::FromArgb(6,214,160)
$white = [System.Drawing.Color]::White

function New-TomatoIcon([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $k = $size / 256.0

    $body = New-Object System.Drawing.RectangleF((36*$k), (60*$k), (184*$k), (184*$k))
    $g.FillEllipse((New-Object System.Drawing.SolidBrush($red)), $body)
    $g.FillEllipse((New-Object System.Drawing.SolidBrush($redHi)), (70*$k), (92*$k), (60*$k), (36*$k))
    $pen = New-Object System.Drawing.Pen($dark, (10*$k))
    $g.DrawEllipse($pen, $body)

    $leaf = [System.Drawing.PointF[]]@(
        (New-Object System.Drawing.PointF((96*$k), (74*$k))),
        (New-Object System.Drawing.PointF((108*$k), (26*$k))),
        (New-Object System.Drawing.PointF((128*$k), (48*$k))),
        (New-Object System.Drawing.PointF((148*$k), (22*$k))),
        (New-Object System.Drawing.PointF((162*$k), (72*$k))),
        (New-Object System.Drawing.PointF((128*$k), (86*$k)))
    )
    $g.FillPolygon((New-Object System.Drawing.SolidBrush($green)), $leaf)
    $g.DrawPolygon($pen, $leaf)

    $g.FillEllipse((New-Object System.Drawing.SolidBrush($white)), (92*$k), (120*$k), (30*$k), (30*$k))
    $g.FillEllipse((New-Object System.Drawing.SolidBrush($white)), (134*$k), (120*$k), (30*$k), (30*$k))
    $g.FillEllipse((New-Object System.Drawing.SolidBrush($dark)), (100*$k), (128*$k), (14*$k), (14*$k))
    $g.FillEllipse((New-Object System.Drawing.SolidBrush($dark)), (142*$k), (128*$k), (14*$k), (14*$k))

    $smile = New-Object System.Drawing.RectangleF((88*$k), (140*$k), (80*$k), (56*$k))
    $g.DrawArc((New-Object System.Drawing.Pen($dark, (9*$k))), $smile, 20, 140)

    $g.Dispose()
    return $bmp
}

$icon = New-TomatoIcon 256
$icon.Save((Join-Path $buildDir 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)

# 托盘 32px：从 256 缩放，透明背景
$tray = New-Object System.Drawing.Bitmap(32, 32)
$tg = [System.Drawing.Graphics]::FromImage($tray)
$tg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$tg.DrawImage($icon, 0, 0, 32, 32)
$tg.Dispose()
$tray.Save((Join-Path $assetsDir 'tray.png'), [System.Drawing.Imaging.ImageFormat]::Png)

Write-Host 'icon ok: build/icon.png (256x256), assets/tray.png (32x32)'
