<#
  Render each PDF page to PNG with Windows' built-in PDF engine (Windows.Data.Pdf,
  no extra software), plus sheet.png: all pages side by side for a quick look.
  Prints one JSON line: { pages: [paths], sheet: path }. Used by make-document.mjs.
#>
param([Parameter(Mandatory)][string]$Pdf, [Parameter(Mandatory)][string]$OutDir, [int]$Width = 1000)
$ErrorActionPreference = 'Stop'
$Pdf = (Resolve-Path -LiteralPath $Pdf).Path
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path
Get-ChildItem -LiteralPath $OutDir -Filter 'page-*.png' | Remove-Item -Force

Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
  Select-Object -First 1
$asTaskAction = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } |
  Select-Object -First 1
function Wait-Op($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
function Wait-Action($op) { $t = $asTaskAction.Invoke($null, @($op)); $t.Wait() }

$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Pdf)) ([Windows.Storage.StorageFile])
$doc = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])

$paths = New-Object System.Collections.ArrayList
for ($i = 0; $i -lt $doc.PageCount; $i++) {
  $page = $doc.GetPage($i)
  $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $opts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $opts.DestinationWidth = $Width
  $opts.BackgroundColor = [Windows.UI.Color]::FromArgb(255, 255, 255, 255)
  Wait-Action ($page.RenderToStreamAsync($stream, $opts))   # PNG by default
  $out = Join-Path $OutDir ('page-{0:D2}.png' -f ($i + 1))
  $read = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream.GetInputStreamAt(0))
  $fs = [IO.File]::Create($out)
  $read.CopyTo($fs); $fs.Close(); $read.Dispose(); $stream.Dispose(); $page.Dispose()
  [void]$paths.Add($out)
}

# Contact sheet: every page, small, in rows of up to 4.
$sheet = $null
if ($paths.Count -gt 0) {
  $thumbW = 300; $gap = 16; $cols = [Math]::Min(4, $paths.Count)
  $first = [System.Drawing.Image]::FromFile($paths[0]); $thumbH = [int]($first.Height * $thumbW / $first.Width); $first.Dispose()
  $rows = [Math]::Ceiling($paths.Count / $cols)
  $bmp = New-Object System.Drawing.Bitmap (($thumbW + $gap) * $cols + $gap), (($thumbH + $gap + 18) * $rows + $gap)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.Clear([System.Drawing.Color]::FromArgb(64, 64, 70)); $g.InterpolationMode = 'HighQualityBicubic'
  $font = New-Object System.Drawing.Font('Segoe UI', 9); $brush = [System.Drawing.Brushes]::White
  for ($k = 0; $k -lt $paths.Count; $k++) {
    $img = [System.Drawing.Image]::FromFile($paths[$k])
    $x = $gap + ($k % $cols) * ($thumbW + $gap); $y = $gap + [Math]::Floor($k / $cols) * ($thumbH + $gap + 18)
    $g.DrawImage($img, $x, $y, $thumbW, $thumbH); $img.Dispose()
    $g.DrawString("Page $($k + 1)", $font, $brush, $x, $y + $thumbH + 2)
  }
  $sheet = Join-Path $OutDir 'sheet.png'
  $bmp.Save($sheet, [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
}
[ordered]@{ pages = @($paths); sheet = $sheet } | ConvertTo-Json -Compress
