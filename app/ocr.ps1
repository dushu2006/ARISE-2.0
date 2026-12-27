# Local OCR using the built-in Windows.Media.Ocr engine (Windows 11).
# Input (via the shared ps() bootstrap in $q):
#   @{ image = "C:\path\to\screenshot.png" }  -> recognize that file
#   @{ probe = $true }                        -> report engine availability
# Output (JSON): @{ text; lines: [{text, x, y, width, height, centerX, centerY}]; width; height }
# Coordinates in lines are normalized to 0..1 across the image.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.FileAccessMode, Windows.Storage.Streams, ContentType = WindowsRuntime]
function Await($operation) { return $operation.GetAwaiter().GetResult() }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($q.probe) {
  if ($null -eq $engine) { @{ available = $false } | ConvertTo-Json -Compress; return }
  @{ available = $true; language = $engine.RecognizerLanguage.LanguageTag } | ConvertTo-Json -Compress; return
}
if ($null -eq $engine) { throw 'Windows OCR engine unavailable. Install a Windows language OCR pack or use vision.' }
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($q.image))
$stream = Await ($file.OpenAsync([Windows.Storage.Streams.FileAccessMode]::Read))
try {
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream))
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync())
  $result = Await ($engine.RecognizeAsync($bitmap))
  $pixelW = [double]$bitmap.PixelWidth
  $pixelH = [double]$bitmap.PixelHeight
  $lines = @()
  foreach ($line in $result.Lines) {
    $minX = [double]::MaxValue; $minY = [double]::MaxValue
    $maxX = [double]::MinValue; $maxY = [double]::MinValue
    foreach ($word in $line.Words) {
      $r = $word.BoundingRect
      if ($r.X -lt $minX) { $minX = $r.X }
      if ($r.Y -lt $minY) { $minY = $r.Y }
      if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
      if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
    }
    if ($minX -eq [double]::MaxValue) { continue }
    $lines += [pscustomobject]@{
      text = $line.Text
      x = $minX / $pixelW; y = $minY / $pixelH
      width = ($maxX - $minX) / $pixelW; height = ($maxY - $minY) / $pixelH
      centerX = (($minX + $maxX) / 2) / $pixelW; centerY = (($minY + $maxY) / 2) / $pixelH
    }
  }
  @{ text = $result.Text; lines = $lines; width = $pixelW; height = $pixelH } | ConvertTo-Json -Compress -Depth 4
} finally {
  $stream.Dispose()
}
