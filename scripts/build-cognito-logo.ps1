param([Parameter(Mandatory = $true)][string]$OutputPath)

# Render the Emerald crystal wordmark to Cognito's required PNG format.
Add-Type -AssemblyName System.Drawing
$bitmap = New-Object Drawing.Bitmap 420, 270
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$graphics.Clear([Drawing.Color]::FromArgb(7, 23, 18))
$graphics.TranslateTransform(-140, 0)
$emerald = New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml('#70e1aa'))
$highlight = New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml('#d8ffea'))
$muted = New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml('#9bc3ad'))
$pen = New-Object Drawing.Pen ([Drawing.ColorTranslator]::FromHtml('#3cae79')), 2
$facetPen = New-Object Drawing.Pen ([Drawing.ColorTranslator]::FromHtml('#70e1aa')), 3
$font = New-Object Drawing.Font 'Georgia', 58, ([Drawing.FontStyle]::Regular), ([Drawing.GraphicsUnit]::Pixel)
$smallFont = New-Object Drawing.Font 'Segoe UI', 14, ([Drawing.FontStyle]::Regular), ([Drawing.GraphicsUnit]::Pixel)
$format = New-Object Drawing.StringFormat
$format.Alignment = [Drawing.StringAlignment]::Center
try {
    $graphics.DrawEllipse($pen, 301, 10, 98, 98)
    $graphics.DrawEllipse($pen, 308, 17, 84, 84)
    $points = [Drawing.PointF[]]@(
        (New-Object Drawing.PointF 350, 28), (New-Object Drawing.PointF 380, 49),
        (New-Object Drawing.PointF 371, 78), (New-Object Drawing.PointF 350, 101),
        (New-Object Drawing.PointF 329, 78), (New-Object Drawing.PointF 320, 49)
    )
    $graphics.DrawPolygon($facetPen, $points)
    $graphics.DrawLine($facetPen, 320, 49, 371, 78)
    $graphics.DrawLine($facetPen, 380, 49, 329, 78)
    $graphics.DrawLine($facetPen, 350, 28, 350, 101)
    $graphics.DrawArc($pen, 306, 10, 88, 98, 105, 75)
    $graphics.DrawArc($pen, 306, 10, 88, 98, 0, 75)
    foreach ($point in @(@(315, 45), @(319, 60), @(329, 78), @(385, 45), @(381, 60), @(371, 78))) {
        $graphics.FillEllipse($emerald, $point[0] - 2, $point[1] - 3, 5, 8)
    }
    $graphics.DrawString('Emerald', $font, $highlight, [Drawing.RectangleF]::new(0, 112, 700, 80), $format)
    $graphics.DrawString('Y O U R   P O R T F O L I O   W O R K S P A C E', $smallFont, $muted, [Drawing.RectangleF]::new(0, 204, 700, 32), $format)
    $bitmap.Save($OutputPath, [Drawing.Imaging.ImageFormat]::Png)
} finally {
    $format.Dispose(); $font.Dispose(); $smallFont.Dispose(); $emerald.Dispose(); $highlight.Dispose()
    $muted.Dispose(); $pen.Dispose(); $facetPen.Dispose(); $graphics.Dispose(); $bitmap.Dispose()
}
