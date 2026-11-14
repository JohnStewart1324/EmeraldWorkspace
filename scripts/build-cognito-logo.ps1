param([Parameter(Mandatory = $true)][string]$OutputPath)

# Render the Emerald mark and wordmark to Cognito's required PNG format.
# The mark matches frontend/src/components/EmeraldMark.tsx and
# frontend/public/emerald-favicon.svg: a faceted shield-gem on a light tile,
# drawn from the same 100-unit geometry.
Add-Type -AssemblyName System.Drawing
$bitmap = New-Object Drawing.Bitmap 420, 270
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$graphics.Clear([Drawing.ColorTranslator]::FromHtml('#f5fffa'))

$scale = 0.96
$originX = 210 - 50 * $scale
$originY = 6
function P([double]$x, [double]$y) {
    New-Object Drawing.PointF ([single]($originX + $x * $scale)), ([single]($originY + $y * $scale))
}
function Color([string]$hex) { [Drawing.ColorTranslator]::FromHtml($hex) }

$disposables = New-Object System.Collections.Generic.List[IDisposable]
function Track($item) { $disposables.Add($item); $item }

$highlight = Track (New-Object Drawing.SolidBrush (Color '#075d3a'))
$muted = Track (New-Object Drawing.SolidBrush (Color '#527261'))
$font = Track (New-Object Drawing.Font 'Georgia', 58, ([Drawing.FontStyle]::Regular), ([Drawing.GraphicsUnit]::Pixel))
$smallFont = Track (New-Object Drawing.Font 'Segoe UI', 14, ([Drawing.FontStyle]::Regular), ([Drawing.GraphicsUnit]::Pixel))
$format = Track (New-Object Drawing.StringFormat)
$format.Alignment = [Drawing.StringAlignment]::Center
try {
    # Rounded light tile (100-unit rect 1.5..98.5, radius 24).
    $tile = Track (New-Object Drawing.Drawing2D.GraphicsPath)
    $r = 48 * $scale
    $left = $originX + 1.5 * $scale; $top = $originY + 1.5 * $scale; $size = 97 * $scale
    $tile.AddArc($left, $top, $r, $r, 180, 90)
    $tile.AddArc($left + $size - $r, $top, $r, $r, 270, 90)
    $tile.AddArc($left + $size - $r, $top + $size - $r, $r, $r, 0, 90)
    $tile.AddArc($left, $top + $size - $r, $r, $r, 90, 90)
    $tile.CloseFigure()
    $graphics.FillPath((Track (New-Object Drawing.SolidBrush (Color '#f3fbf7'))), $tile)
    $graphics.DrawPath((Track (New-Object Drawing.Pen (Color '#cfe9dc'), ([single](1.5 * $scale)))), $tile)

    # Shield outline: straight top edges, curved sides meeting at the point.
    $shield = Track (New-Object Drawing.Drawing2D.GraphicsPath)
    $shield.AddLine((P 50 15.5), (P 78.4 31.3))
    $shield.AddBezier((P 78.4 31.3), (P 77.5 47), (P 76.5 56), (P 74 62))
    $shield.AddBezier((P 74 62), (P 70 71), (P 60 78.5), (P 50 84.4))
    $shield.AddBezier((P 50 84.4), (P 40 78.5), (P 30 71), (P 26 62))
    $shield.AddBezier((P 26 62), (P 23.5 56), (P 22.5 47), (P 21.6 31.3))
    $shield.CloseFigure()

    $graphics.SetClip($shield)
    $graphics.FillPolygon((Track (New-Object Drawing.SolidBrush (Color '#3dbd8a'))), [Drawing.PointF[]]@((P 21.6 31.3), (P 50 46.1), (P 50 90), (P 10 90), (P 10 31.3)))
    $graphics.FillPolygon((Track (New-Object Drawing.SolidBrush (Color '#1fab75'))), [Drawing.PointF[]]@((P 50 46.1), (P 10 82.2), (P 10 95), (P 50 95)))
    $rightBrush = Track (New-Object Drawing.Drawing2D.LinearGradientBrush (P 78 32), (P 52 84), (Color '#1f9f6c'), (Color '#13865a'))
    $graphics.FillPolygon($rightBrush, [Drawing.PointF[]]@((P 50 46.1), (P 78.4 31.3), (P 78.4 95), (P 50 95)))
    $topBrush = Track (New-Object Drawing.Drawing2D.LinearGradientBrush (P 30 20), (P 70 44), (Color '#8fe8bf'), (Color '#4ccb94'))
    $graphics.FillPolygon($topBrush, [Drawing.PointF[]]@((P 50 15.5), (P 78.4 31.3), (P 50 46.1), (P 21.6 31.3)))
    $graphics.ResetClip()
    $outline = Track (New-Object Drawing.Pen ([Drawing.Color]::FromArgb(46, 15, 122, 80)), ([single](0.8 * $scale)))
    $outline.LineJoin = [Drawing.Drawing2D.LineJoin]::Round
    $graphics.DrawPath($outline, $shield)

    $graphics.DrawString('Emerald', $font, $highlight, [Drawing.RectangleF]::new(0, 112, 420, 80), $format)
    $graphics.DrawString('Y O U R   P O R T F O L I O   W O R K S P A C E', $smallFont, $muted, [Drawing.RectangleF]::new(0, 204, 420, 32), $format)
    $bitmap.Save($OutputPath, [Drawing.Imaging.ImageFormat]::Png)
} finally {
    for ($i = $disposables.Count - 1; $i -ge 0; $i--) { $disposables[$i].Dispose() }
    $graphics.Dispose(); $bitmap.Dispose()
}
