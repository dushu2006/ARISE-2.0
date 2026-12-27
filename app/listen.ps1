[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$locale=$env:ARISE_LOCALE
$available=[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$chosen=$available|Where-Object {$_.Culture.Name -eq $locale}|Select-Object -First 1
if(!$chosen){$chosen=$available|Where-Object {$_.Culture.Name -like 'en-*'}|Select-Object -First 1}
if(!$chosen){
  [Console]::Error.WriteLine('ARISE_WAKE_ERROR: No English Windows speech recognizer is installed. Install the English speech recognition pack in Windows Settings.')
  throw 'No English Windows speech recognizer is installed.'
}
$engine=New-Object System.Speech.Recognition.SpeechRecognitionEngine($chosen)
try {
  $grammarKinds=@()
  if ($env:ARISE_LISTEN -eq 'wake'){
    # Exact wake-word grammar ("arise" / "hey arise").
    $choices=New-Object System.Speech.Recognition.Choices
    $choices.Add([string[]]@('arise','hey arise'))
    $builder=New-Object System.Speech.Recognition.GrammarBuilder
    $builder.Culture=$chosen.Culture
    $builder.Append($choices)
    $engine.LoadGrammar((New-Object System.Speech.Recognition.Grammar($builder)))
    $grammarKinds+='wake'
    # Wake word followed by free-form speech in the SAME utterance, so
    # "Arise, open Chrome" yields the trailing command instead of dropping
    # everything after the wake word. Optional extras never block the
    # exact grammar above if this platform build rejects them.
    try {
      $seqChoices=New-Object System.Speech.Recognition.Choices
      $seqChoices.Add([string[]]@('arise','hey arise'))
      $seqBuilder=New-Object System.Speech.Recognition.GrammarBuilder
      $seqBuilder.Culture=$chosen.Culture
      $seqBuilder.Append($seqChoices)
      $seqBuilder.AppendWildcard()
      $engine.LoadGrammar((New-Object System.Speech.Recognition.Grammar($seqBuilder)))
      $grammarKinds+='wake+wildcard'
    } catch {
      [Console]::Error.WriteLine('ARISE_WAKE_GRAMMAR_NOTE: wake+wildcard grammar unavailable: ' + $_.Exception.Message)
    }
    try {
      $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar($chosen.Culture)))
      $grammarKinds+='dictation'
    } catch {
      [Console]::Error.WriteLine('ARISE_WAKE_GRAMMAR_NOTE: dictation grammar unavailable: ' + $_.Exception.Message)
    }
  }
  # System.Speech can only attach to the Windows default input device.
  # The selected microphone configured for commands/Live is a separate
  # capture path; Voice reports this distinction in the wake status so a
  # non-default command microphone can never silently break wake.
  $engine.SetInputToDefaultAudioDevice()
  $info=@{
    culture=$chosen.Culture.Name
    recognizer=$chosen.Description
    input='Windows default audio device'
    localeRequested=$locale
    grammars=($grammarKinds -join ',')
    test=($env:ARISE_WAKE_TEST -eq '1')
  }|ConvertTo-Json -Compress
  [Console]::WriteLine("INFO`t$info")
  [Console]::WriteLine('READY')
  [Console]::Out.Flush()
  while ($true){
    try {
      $r=$engine.Recognize([TimeSpan]::FromSeconds(12))
    } catch {
      [Console]::Error.WriteLine('ARISE_WAKE_ERROR: ' + $_.Exception.Message)
      throw
    }
    if(!$r){continue}
    $text=(($r.Text -replace '\s+',' ').Trim())
    if($env:ARISE_WAKE_TEST -eq '1'){
      [Console]::WriteLine("HEARD`t$($r.Confidence)`t$text")
      [Console]::Out.Flush()
    }
    $m=[regex]::Match($text,'^(hey\s+)?arise\b[,:\s]*(.*)$','IgnoreCase')
    if($m.Success){
      $trailing=$m.Groups[3].Value.Trim()
      # A bare wake word needs moderate confidence; a wake word carrying a
      # trailing command is more distinctive, so accept it sooner. The old
      # fixed 0.76 threshold rejected too many accented/quiet "ARISE"s.
      $threshold=if($trailing){0.40}else{0.50}
      if($r.Confidence -ge $threshold){
        [Console]::WriteLine("AWAKE`t$trailing")
        [Console]::Out.Flush()
        break
      }
    }
  }
}finally{$engine.Dispose()}
