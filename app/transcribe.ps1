# Audio stays in memory. The renderer records while the recognizer is loading.
Add-Type -AssemblyName System.Speech
$available = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$chosen = $available | Where-Object {$_.Culture.Name -eq $q.locale} | Select-Object -First 1
if (!$chosen) { $chosen = $available | Where-Object {$_.Culture.Name -like 'en-*'} | Select-Object -First 1 }
if (!$chosen) {
  @{error='Install an English speech pack in Windows Language settings or connect local Whisper.'} | ConvertTo-Json -Compress
  return
}
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($chosen)
$stream = [IO.MemoryStream]::new([Convert]::FromBase64String($q.wav))
try {
  $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  $choices = [System.Speech.Recognition.Choices]::new([string[]]$q.phrases)
  $builder = [System.Speech.Recognition.GrammarBuilder]::new()
  $builder.Culture = $chosen.Culture
  $builder.Append($choices)
  $engine.LoadGrammar([System.Speech.Recognition.Grammar]::new($builder))
  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(1350)
  $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1650)
  $engine.SetInputToWaveStream($stream)
  $words = @()
  $score = 1.0
  while ($true) {
    $result = $engine.Recognize()
    if (!$result) {break}
    $words += $result.Text
    $score = [Math]::Min([double]$result.Confidence,$score)
  }
  @{text=($words -join ' ');confidence=$score;language=$chosen.Culture.Name;segments=$words.Count} | ConvertTo-Json -Compress
} finally {
  $engine.Dispose()
  $stream.Dispose()
}
