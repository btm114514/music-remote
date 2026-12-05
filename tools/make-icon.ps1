# Build high-resolution icon assets and promo covers from the launcher icon.
# Master art: android\res\mipmap-xxxhdpi\ic_launcher.png (192x192, transparent corners).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\make-icon.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$docs = Join-Path $root 'docs'
if (-not (Test-Path $docs)) { New-Item -ItemType Directory -Path $docs | Out-Null }
$masterPath = Join-Path $root 'android\res\mipmap-xxxhdpi\ic_launcher.png'

$uiFont = 'Microsoft YaHei'
if (-not ((New-Object System.Drawing.Text.InstalledFontCollection).Families.Name -contains $uiFont)) { $uiFont = 'SimHei' }

function Resize-Icon([System.Drawing.Image]$src, [int]$size) {
    # draw at 4x then downsample: keeps edges smooth without a custom filter
    $midSize = [int]($size * 4)
    $mid = New-Object System.Drawing.Bitmap $midSize, $midSize
    $g = [System.Drawing.Graphics]::FromImage($mid)
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $midSize, $midSize), 0, 0, $src.Width, $src.Height, [System.Drawing.GraphicsUnit]::Pixel)
    $g.Dispose()

    $dst = New-Object System.Drawing.Bitmap $size, $size
    $g2 = [System.Drawing.Graphics]::FromImage($dst)
    $g2.Clear([System.Drawing.Color]::Transparent)
    $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g2.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g2.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g2.DrawImage($mid, (New-Object System.Drawing.Rectangle 0, 0, $size, $size), 0, 0, $midSize, $midSize, [System.Drawing.GraphicsUnit]::Pixel)
    $g2.Dispose()
    $mid.Dispose()
    return $dst
}

$master = [System.Drawing.Image]::FromFile($masterPath)
"icons (source: $masterPath)"
foreach ($size in 1024, 512) {
    $img = Resize-Icon $master $size
    $out = Join-Path $docs "icon-$size.png"
    $img.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $img.Dispose()
    $fi = Get-Item $out
    "  {0}  {1}x{1}  {2} KB" -f $fi.Name, $size, [math]::Round($fi.Length / 1KB, 1)
}

function Add-Glow([System.Drawing.Graphics]$g, [int]$x, [int]$y, [int]$w, [int]$h) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $path.AddEllipse($x, $y, $w, $h)
    $glow = New-Object System.Drawing.Drawing2D.PathGradientBrush $path
    $glow.CenterColor = [System.Drawing.Color]::FromArgb(78, 120, 110, 255)
    $glow.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 120, 110, 255))
    $g.FillPath($glow, $path)
    $glow.Dispose(); $path.Dispose()
}

# ---------- 16:9 cover ----------
$CW = 1920; $CH = 1080
$cover = New-Object System.Drawing.Bitmap $CW, $CH
$g = [System.Drawing.Graphics]::FromImage($cover)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  (New-Object System.Drawing.Rectangle 0, 0, $CW, $CH),
  [System.Drawing.Color]::FromArgb(255, 12, 16, 34),
  [System.Drawing.Color]::FromArgb(255, 28, 21, 56),
  [single]28)
$g.FillRectangle($bg, 0, 0, $CW, $CH)
$bg.Dispose()
Add-Glow $g 40 170 920 920
$g.DrawImage($master, (New-Object System.Drawing.Rectangle 168, 322, 440, 440))

$textX = 720
$white  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 246, 247, 253))
$accent = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 155, 141, 255))
$dim    = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 152, 158, 190))
$line   = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 143, 126, 255))
$fmt = New-Object System.Drawing.StringFormat

$fLabel = New-Object System.Drawing.Font $uiFont, 23, ([System.Drawing.FontStyle]::Bold)
$fTitle = New-Object System.Drawing.Font $uiFont, 62, ([System.Drawing.FontStyle]::Bold)
$fSub   = New-Object System.Drawing.Font $uiFont, 29
$fFoot  = New-Object System.Drawing.Font $uiFont, 20

$g.DrawString('ANDROID APP  ·  局域网遥控', $fLabel, $accent, $textX, 300, $fmt)
$g.DrawString('手机连接电脑', $fTitle, $white, $textX, 352, $fmt)
$g.DrawString('切换音乐遥控器', $fTitle, $white, $textX, 436, $fmt)
$g.FillRectangle($line, $textX + 2, 552, 132, 7)
$g.DrawString('同一个 Wi-Fi，用手机控制电脑播放', $fSub, $dim, $textX, 600, $fmt)
$g.DrawString('网易云音乐 5 种播放模式 · 进度拖动 · 安卓 App', $fSub, $dim, $textX, 656, $fmt)
$g.DrawString('github.com/btm114514/phone-to-pc-music-remote', $fFoot, $dim, $textX, 748, $fmt)

$fLabel.Dispose(); $fTitle.Dispose(); $fSub.Dispose(); $fFoot.Dispose()
$white.Dispose(); $accent.Dispose(); $dim.Dispose(); $line.Dispose(); $fmt.Dispose()
$g.Dispose()
$coverOut = Join-Path $docs 'cover-1920x1080.png'
$cover.Save($coverOut, [System.Drawing.Imaging.ImageFormat]::Png)
$cover.Dispose()
$fi = Get-Item $coverOut
"cover: {0}  {1}x{2}  {3} KB" -f $fi.Name, $CW, $CH, [math]::Round($fi.Length / 1KB, 1)

# ---------- 9:16 vertical cover ----------
$VW = 1080; $VH = 1920
$vert = New-Object System.Drawing.Bitmap $VW, $VH
$g = [System.Drawing.Graphics]::FromImage($vert)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$bgV = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  (New-Object System.Drawing.Rectangle 0, 0, $VW, $VH),
  [System.Drawing.Color]::FromArgb(255, 12, 16, 34),
  [System.Drawing.Color]::FromArgb(255, 30, 22, 58),
  [single]90)
$g.FillRectangle($bgV, 0, 0, $VW, $VH)
$bgV.Dispose()
Add-Glow $g -140 200 1360 1360
$g.DrawImage($master, (New-Object System.Drawing.Rectangle 340, 250, 400, 400))

$wv  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 246, 247, 253))
$av  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 155, 141, 255))
$dv  = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 152, 158, 190))
$fv1 = New-Object System.Drawing.Font $uiFont, 28, ([System.Drawing.FontStyle]::Bold)
$fv2 = New-Object System.Drawing.Font $uiFont, 74, ([System.Drawing.FontStyle]::Bold)
$fv3 = New-Object System.Drawing.Font $uiFont, 34
$fv4 = New-Object System.Drawing.Font $uiFont, 20
$fmtv = New-Object System.Drawing.StringFormat

$g.DrawString('ANDROID APP · 局域网遥控', $fv1, $av, 120, 720, $fmtv)
$g.DrawString('手机连接电脑', $fv2, $wv, 116, 786, $fmtv)
$g.DrawString('切换音乐遥控器', $fv2, $wv, 116, 886, $fmtv)
$g.DrawString('同一个 Wi-Fi，用手机控制电脑播放', $fv3, $dv, 120, 1040, $fmtv)
$g.DrawString('网易云音乐 5 种播放模式 · 进度拖动', $fv3, $dv, 120, 1104, $fmtv)
$g.DrawString('零依赖 Node.js + PowerShell', $fv3, $dv, 120, 1168, $fmtv)
$g.DrawString('github.com/btm114514/phone-to-pc-music-remote', $fv4, $dv, 120, 1730, $fmtv)

$fv1.Dispose(); $fv2.Dispose(); $fv3.Dispose(); $fv4.Dispose()
$wv.Dispose(); $av.Dispose(); $dv.Dispose(); $fmtv.Dispose()
$g.Dispose()
$vertOut = Join-Path $docs 'cover-1080x1920.png'
$vert.Save($vertOut, [System.Drawing.Imaging.ImageFormat]::Png)
$vert.Dispose()
$fi = Get-Item $vertOut
"cover: {0}  {1}x{2}  {3} KB" -f $fi.Name, $VW, $VH, [math]::Round($fi.Length / 1KB, 1)

$master.Dispose()
"done -> $docs"
