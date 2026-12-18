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
  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(1800)
  $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(2100)
  $engine.SetInputToWaveStream($stream)
  # The microphone gate delivers exactly one utterance. Recognize consumes this stream.
  $result = $engine.Recognize()
  if (!$result) {
    @{text='';confidence=0;language=$chosen.Culture.Name;segments=0} | ConvertTo-Json -Compress
    return
  }
  $remaining = ($stream.Length / 32000.0) - $result.Audio.AudioPosition.TotalSeconds - $result.Audio.Duration.TotalSeconds
  $segments = if ($remaining -gt 2.1) {2} else {1}
  @{text=$result.Text;confidence=$result.Confidence;language=$chosen.Culture.Name;segments=$segments} | ConvertTo-Json -Compress
} finally {
  $engine.Dispose()
  $stream.Dispose()
}
