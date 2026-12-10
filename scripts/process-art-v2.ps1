#Requires -Version 5.1
<#
.SYNOPSIS
  Automated art-v2 processor for The Third Star (WeChat Mini Game).
  - Compresses 3 mode wallpapers to 750x1334 JPEG (60-95 KB each) -> wx-minigame/assets/wallpapers/
  - Slices 4x3 hand-drawn watercolor icon sheet into 12 transparent 128x128 PNGs (< 90 KB total) -> wx-minigame/assets/icons/
  - Auto-locates source files in docs/art-v2/ (falls back to docs/)
  - Prints full size budget verification (< 380 KB new art, <= 2.2 MB total main package)
#>
[CmdletBinding()]
param(
  [string]$ProjectRoot = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not $ProjectRoot) {
  $scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
  $ProjectRoot = Split-Path -Parent $scriptDir
}

Add-Type -AssemblyName System.Drawing

$csharpCode = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class ArtV2Processor
{
    private static ImageCodecInfo GetJpegCodec()
    {
        foreach (var codec in ImageCodecInfo.GetImageDecoders())
        {
            if (codec.FormatID == ImageFormat.Jpeg.Guid) return codec;
        }
        throw new InvalidOperationException("JPEG codec not found.");
    }

    public static long ProcessWallpaper(string srcPath, string dstPath, int targetW, int targetH, long minBytes, long maxBytes)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(dstPath));
        using (var src = new Bitmap(srcPath))
        using (var dst = new Bitmap(targetW, targetH, PixelFormat.Format24bppRgb))
        {
            double srcAspect = (double)src.Width / src.Height;
            double dstAspect = (double)targetW / targetH;
            int cropW = src.Width;
            int cropH = src.Height;
            int cropX = 0;
            int cropY = 0;
            if (srcAspect > dstAspect)
            {
                cropW = (int)Math.Round(src.Height * dstAspect);
                cropX = (src.Width - cropW) / 2;
            }
            else if (srcAspect < dstAspect)
            {
                cropH = (int)Math.Round(src.Width / dstAspect);
                cropY = (src.Height - cropH) / 2;
            }

            using (var g = Graphics.FromImage(dst))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingQuality = CompositingQuality.HighQuality;
                g.DrawImage(src, new Rectangle(0, 0, targetW, targetH), new Rectangle(cropX, cropY, cropW, cropH), GraphicsUnit.Pixel);
            }

            var codec = GetJpegCodec();
            int bestQ = 80;
            byte[] bestBytes = null;

            // Try preferred range 78-82 first, then expand if needed to satisfy 60-95KB target
            int[] candidates = new int[] { 80, 79, 81, 78, 82, 76, 84, 74, 72, 70, 86, 68, 65 };
            foreach (int q in candidates)
            {
                byte[] buf = EncodeJpeg(dst, codec, q);
                if (bestBytes == null)
                {
                    bestBytes = buf;
                    bestQ = q;
                }
                if (buf.Length <= maxBytes && buf.Length >= minBytes)
                {
                    bestBytes = buf;
                    bestQ = q;
                    break;
                }
                if (buf.Length <= maxBytes && bestBytes.Length > maxBytes)
                {
                    bestBytes = buf;
                    bestQ = q;
                }
            }

            File.WriteAllBytes(dstPath, bestBytes);
            Console.WriteLine(string.Format("  [wallpaper] {0} -> {1}x{2} Q={3} ({4:F1} KB)",
                Path.GetFileName(dstPath), targetW, targetH, bestQ, bestBytes.Length / 1024.0));
            return bestBytes.Length;
        }
    }

    private static byte[] EncodeJpeg(Bitmap bmp, ImageCodecInfo codec, long quality)
    {
        using (var ms = new MemoryStream())
        using (var ep = new EncoderParameters(1))
        {
            ep.Param[0] = new EncoderParameter(Encoder.Quality, quality);
            bmp.Save(ms, codec, ep);
            return ms.ToArray();
        }
    }

    public static long[] SliceIconSheet(string srcPath, string outDir, string[] iconNames, int cols, int rows, int outSize)
    {
        Directory.CreateDirectory(outDir);
        long[] sizes = new long[iconNames.Length];

        using (var sheet = new Bitmap(srcPath))
        {
            double cellW = (double)sheet.Width / cols;
            double cellH = (double)sheet.Height / rows;

            for (int r = 0; r < rows; r++)
            {
                for (int c = 0; c < cols; c++)
                {
                    int idx = r * cols + c;
                    if (idx >= iconNames.Length) break;

                    // Slightly inset 2% from grid edges to avoid neighboring cell bleed
                    int x0 = Math.Max(0, (int)Math.Round(c * cellW + cellW * 0.02));
                    int y0 = Math.Max(0, (int)Math.Round(r * cellH + cellH * 0.02));
                    int x1 = Math.Min(sheet.Width, (int)Math.Round((c + 1) * cellW - cellW * 0.02));
                    int y1 = Math.Min(sheet.Height, (int)Math.Round((r + 1) * cellH - cellH * 0.02));
                    int cw = Math.Max(8, x1 - x0);
                    int ch = Math.Max(8, y1 - y0);

                    using (var cell = new Bitmap(cw, ch, PixelFormat.Format32bppArgb))
                    {
                        using (var g = Graphics.FromImage(cell))
                        {
                            g.DrawImage(sheet, new Rectangle(0, 0, cw, ch), new Rectangle(x0, y0, cw, ch), GraphicsUnit.Pixel);
                        }

                        var outPath = Path.Combine(outDir, iconNames[idx]);
                        sizes[idx] = RemoveWhiteBgAndCenter(cell, outPath, outSize);
                    }
                }
            }
        }
        return sizes;
    }

    private static long RemoveWhiteBgAndCenter(Bitmap cell, string outPath, int outSize)
    {
        int w = cell.Width;
        int h = cell.Height;
        var rect = new Rectangle(0, 0, w, h);
        var data = cell.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
        int byteCount = Math.Abs(data.Stride) * h;
        byte[] px = new byte[byteCount];
        Marshal.Copy(data.Scan0, px, 0, byteCount);
        int stride = data.Stride;

        // 1. Estimate background color from outer border pixels (top/bottom/left/right 3px ring)
        double bgR = 0, bgG = 0, bgB = 0;
        int bgSamples = 0;
        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                if (x < 3 || x >= w - 3 || y < 3 || y >= h - 3)
                {
                    int o = y * stride + x * 4;
                    byte b = px[o], g = px[o + 1], r = px[o + 2];
                    if (r > 215 && g > 215 && b > 210)
                    {
                        bgR += r; bgG += g; bgB += b; bgSamples++;
                    }
                }
            }
        }
        if (bgSamples > 0) { bgR /= bgSamples; bgG /= bgSamples; bgB /= bgSamples; }
        else { bgR = 250; bgG = 249; bgB = 246; }

        // 2. Flood-fill from border to mark exterior background (preserves interior white highlights)
        bool[] isExtBg = new bool[w * h];
        var q = new Queue<int>();
        const double floodDistThresh = 42.0;

        Func<int, int, double> bgDist = (x, y) =>
        {
            int o = y * stride + x * 4;
            double dr = px[o + 2] - bgR;
            double dg = px[o + 1] - bgG;
            double db = px[o] - bgB;
            return Math.Sqrt(dr * dr + dg * dg + db * db);
        };

        for (int x = 0; x < w; x++)
        {
            if (bgDist(x, 0) < floodDistThresh) { isExtBg[x] = true; q.Enqueue(x); }
            int bot = (h - 1) * w + x;
            if (bgDist(x, h - 1) < floodDistThresh) { isExtBg[bot] = true; q.Enqueue(bot); }
        }
        for (int y = 1; y < h - 1; y++)
        {
            int left = y * w;
            if (bgDist(0, y) < floodDistThresh) { isExtBg[left] = true; q.Enqueue(left); }
            int right = y * w + (w - 1);
            if (bgDist(w - 1, y) < floodDistThresh) { isExtBg[right] = true; q.Enqueue(right); }
        }

        int[] dx4 = { 1, -1, 0, 0 };
        int[] dy4 = { 0, 0, 1, -1 };
        while (q.Count > 0)
        {
            int cur = q.Dequeue();
            int cx = cur % w;
            int cy = cur / w;
            for (int d = 0; d < 4; d++)
            {
                int nx = cx + dx4[d];
                int ny = cy + dy4[d];
                if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                int ni = ny * w + nx;
                if (isExtBg[ni]) continue;
                if (bgDist(nx, ny) < floodDistThresh)
                {
                    isExtBg[ni] = true;
                    q.Enqueue(ni);
                }
            }
        }

        // 3. Soft anti-aliased alpha matting & white-halo de-fringing
        const double softLow = 16.0;
        const double softHigh = 58.0;
        byte[] alphaMap = new byte[w * h];

        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                int idx = y * w + x;
                int o = y * stride + x * 4;
                double dist = bgDist(x, y);

                // Check if adjacent to exterior background for soft edge feathering
                bool nearBg = isExtBg[idx];
                if (!nearBg)
                {
                    for (int dy = -2; dy <= 2 && !nearBg; dy++)
                    {
                        int ny = y + dy;
                        if (ny < 0 || ny >= h) continue;
                        for (int dx = -2; dx <= 2; dx++)
                        {
                            int nx = x + dx;
                            if (nx < 0 || nx >= w) continue;
                            if (isExtBg[ny * w + nx]) { nearBg = true; break; }
                        }
                    }
                }

                double a;
                if (isExtBg[idx] && dist <= softLow)
                {
                    a = 0.0;
                }
                else if (nearBg && dist < softHigh)
                {
                    double t = (dist - softLow) / (softHigh - softLow);
                    a = Math.Max(0.0, Math.Min(1.0, t));
                    // Smoothstep for gentle watercolor edge
                    a = a * a * (3.0 - 2.0 * a);
                }
                else
                {
                    a = 1.0;
                }

                // De-fringe white background contamination on semi-transparent boundary pixels
                if (a > 0.02 && a < 0.98)
                {
                    double r = (px[o + 2] - (1.0 - a) * bgR) / a;
                    double g = (px[o + 1] - (1.0 - a) * bgG) / a;
                    double b = (px[o] - (1.0 - a) * bgB) / a;
                    px[o + 2] = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(r)));
                    px[o + 1] = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(g)));
                    px[o] = (byte)Math.Max(0, Math.Min(255, (int)Math.Round(b)));
                }
                else if (a <= 0.02)
                {
                    px[o] = px[o + 1] = px[o + 2] = 0;
                    a = 0.0;
                }

                byte ab = (byte)Math.Round(a * 255.0);
                px[o + 3] = ab;
                alphaMap[idx] = ab;
            }
        }

        Marshal.Copy(px, 0, data.Scan0, byteCount);
        cell.UnlockBits(data);

        // 4. Connected-component content bounding box (ignore tiny specks < 12px)
        int minX = w, minY = h, maxX = -1, maxY = -1;
        bool[] visited = new bool[w * h];
        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                int i = y * w + x;
                if (visited[i] || alphaMap[i] < 24) continue;
                var comp = new List<int>();
                var cq = new Queue<int>();
                visited[i] = true;
                cq.Enqueue(i);
                int cMinX = x, cMaxX = x, cMinY = y, cMaxY = y;
                while (cq.Count > 0)
                {
                    int cur = cq.Dequeue();
                    comp.Add(cur);
                    int cx = cur % w, cy = cur / w;
                    if (cx < cMinX) cMinX = cx;
                    if (cx > cMaxX) cMaxX = cx;
                    if (cy < cMinY) cMinY = cy;
                    if (cy > cMaxY) cMaxY = cy;
                    for (int d = 0; d < 4; d++)
                    {
                        int nx = cx + dx4[d], ny = cy + dy4[d];
                        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                        int ni = ny * w + nx;
                        if (!visited[ni] && alphaMap[ni] >= 24)
                        {
                            visited[ni] = true;
                            cq.Enqueue(ni);
                        }
                    }
                }
                if (comp.Count >= 12)
                {
                    if (cMinX < minX) minX = cMinX;
                    if (cMaxX > maxX) maxX = cMaxX;
                    if (cMinY < minY) minY = cMinY;
                    if (cMaxY > maxY) maxY = cMaxY;
                }
            }
        }

        if (maxX < minX || maxY < minY)
        {
            minX = 0; minY = 0; maxX = w - 1; maxY = h - 1;
        }

        int bw = Math.Max(1, maxX - minX + 1);
        int bh = Math.Max(1, maxY - minY + 1);

        // 5. Center into outSize x outSize with clean padding (82% content span)
        using (var finalBmp = new Bitmap(outSize, outSize, PixelFormat.Format32bppArgb))
        {
            using (var g = Graphics.FromImage(finalBmp))
            {
                g.Clear(Color.Transparent);
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = SmoothingMode.HighQuality;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.CompositingQuality = CompositingQuality.HighQuality;

                double maxSpan = outSize * 0.82;
                double scale = Math.Min(maxSpan / bw, maxSpan / bh);
                float dw = (float)(bw * scale);
                float dh = (float)(bh * scale);
                float dx = (outSize - dw) * 0.5f;
                float dy = (outSize - dh) * 0.5f;

                g.DrawImage(cell,
                    new RectangleF(dx, dy, dw, dh),
                    new RectangleF(minX, minY, bw, bh),
                    GraphicsUnit.Pixel);
            }
            finalBmp.Save(outPath, ImageFormat.Png);
        }

        var fi = new FileInfo(outPath);
        Console.WriteLine(string.Format("  [icon] {0} -> {1}x{1} RGBA PNG ({2:F1} KB)",
            Path.GetFileName(outPath), outSize, fi.Length / 1024.0));
        return fi.Length;
    }
}
'@

if (-not ([System.Management.Automation.PSTypeName]'ArtV2Processor').Type) {
    Add-Type -TypeDefinition $csharpCode -ReferencedAssemblies System.Drawing
}

function Resolve-ArtSource {
    param([string]$FileName)
    $candidates = @(
        (Join-Path $ProjectRoot "docs\art-v3\$FileName"),
        (Join-Path $ProjectRoot "docs\art-v2\$FileName"),
        (Join-Path $ProjectRoot "docs\$FileName")
    )
    foreach ($p in $candidates) {
        if (Test-Path -LiteralPath $p) { return $p }
    }
    return $null
}

$wallpapers = @(
    @{ Src = '壁纸-01-单人模式-晨曦暖纸.jpg'; Dst = 'bg_solo.jpg' },
    @{ Src = '壁纸-02-双人对战-深靛星夜.jpg'; Dst = 'bg_versus.jpg' },
    @{ Src = '壁纸-03-恋人模式-落日暮粉.jpg'; Dst = 'bg_couple.jpg' }
)

$iconSheetName = '图标集-极简手绘水彩-12枚.jpg'
$iconNames = @(
    'icon_mode_solo.png', 'icon_mode_versus.png', 'icon_mode_couple.png', 'icon_dice.png',
    'icon_rank.png', 'icon_journal.png', 'icon_sound_on.png', 'icon_sound_off.png',
    'icon_back.png', 'icon_pause.png', 'icon_share.png', 'icon_save.png'
)

$missing = @()
foreach ($w in $wallpapers) {
    if (-not (Resolve-ArtSource $w.Src)) { $missing += $w.Src }
}
if (-not (Resolve-ArtSource $iconSheetName)) { $missing += $iconSheetName }

if ($missing.Count -gt 0) {
    Write-Host "[process-art-v2] Missing source images in docs/art-v2/ (or docs/):" -ForegroundColor Yellow
    foreach ($m in $missing) { Write-Host "  - $m" -ForegroundColor Yellow }
    Write-Host "Place the 4 original images in docs/art-v2/ and re-run this script." -ForegroundColor Cyan
    exit 2
}

$wpOutDir = Join-Path $ProjectRoot 'wx-minigame\assets\wallpapers'
$iconOutDir = Join-Path $ProjectRoot 'wx-minigame\assets\icons'

Write-Host "[process-art-v2] Processing 3 mode wallpapers (750x1334, 60-95 KB each)..." -ForegroundColor Cyan
[long]$wpTotal = 0
foreach ($w in $wallpapers) {
    $src = Resolve-ArtSource $w.Src
    $dst = Join-Path $wpOutDir $w.Dst
    $wpTotal += [ArtV2Processor]::ProcessWallpaper($src, $dst, 750, 1334, 60 * 1024, 95 * 1024)
}

Write-Host "[process-art-v2] Slicing 12 hand-drawn watercolor icons (128x128 RGBA PNG, < 90 KB total)..." -ForegroundColor Cyan
$sheetSrc = Resolve-ArtSource $iconSheetName
$iconSizes = [ArtV2Processor]::SliceIconSheet($sheetSrc, $iconOutDir, $iconNames, 4, 3, 128)
[long]$iconTotal = 0
foreach ($sz in $iconSizes) { $iconTotal += $sz }

[long]$newArtTotal = $wpTotal + $iconTotal
$wxDir = Join-Path $ProjectRoot 'wx-minigame'
$pkgFiles = Get-ChildItem -Path $wxDir -Recurse -File | Where-Object {
    $_.FullName -notmatch '\\cloudfunctions\\' -and $_.Name -ne '.DS_Store'
}
[long]$pkgTotal = ($pkgFiles | Measure-Object -Property Length -Sum).Sum

Write-Host ""
Write-Host "========== Art-v2 Asset Budget Summary ==========" -ForegroundColor Green
Write-Host ("  Wallpapers (3) : {0:F1} KB" -f ($wpTotal / 1KB))
Write-Host ("  Icons     (12) : {0:F1} KB (limit < 90.0 KB)" -f ($iconTotal / 1KB))
Write-Host ("  New Art   (15) : {0:F1} KB (limit < 380.0 KB)" -f ($newArtTotal / 1KB))
Write-Host ("  Main Package   : {0:F1} KB / {1:F3} MB (limit <= 2.200 MB)" -f ($pkgTotal / 1KB), ($pkgTotal / 1MB))
Write-Host "=================================================" -ForegroundColor Green

if ($iconTotal -ge 90 * 1024) {
    Write-Warning "12 icons total ($([math]::Round($iconTotal/1KB,1)) KB) reached >= 90 KB."
}
if ($newArtTotal -ge 380 * 1024) {
    Write-Warning "15 new art assets total ($([math]::Round($newArtTotal/1KB,1)) KB) reached >= 380 KB."
}
if ($pkgTotal -gt [math]::Floor(2.2 * 1024 * 1024)) {
    Write-Error "Main package size exceeded 2.2 MB limit!"
    exit 1
}
