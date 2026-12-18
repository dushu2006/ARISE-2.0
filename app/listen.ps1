[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$locale=$env:ARISE_LOCALE
$available=[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$chosen=$available|Where-Object {$_.Culture.Name -eq $locale}|Select-Object -First 1
if(!$chosen){$chosen=$available|Where-Object {$_.Culture.Name -like 'en-*'}|Select-Object -First 1}
if(!$chosen){throw 'Install Windows English speech recognition in Language settings.'}
$engine=New-Object System.Speech.Recognition.SpeechRecognitionEngine($chosen)
try {
 if ($env:ARISE_LISTEN -eq 'wake'){
  $choices=New-Object System.Speech.Recognition.Choices
  $choices.Add([string[]]@('arise','hey arise'))
  $builder=New-Object System.Speech.Recognition.GrammarBuilder
  $builder.Culture=$chosen.Culture
  $builder.Append($choices)
  $engine.LoadGrammar((New-Object System.Speech.Recognition.Grammar($builder)))
 }else{
  $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $engine.EndSilenceTimeout=[TimeSpan]::FromMilliseconds(690)
  $engine.EndSilenceTimeoutAmbiguous=[TimeSpan]::FromMilliseconds(1100)
 }
 $engine.SetInputToDefaultAudioDevice()
 [Console]::WriteLine('READY')
 while ($true){
   $r=$engine.Recognize([TimeSpan]::FromSeconds(12))
   if($env:ARISE_LISTEN -eq 'wake'){
    if($r -and $r.Confidence -ge 0.76){[Console]::WriteLine('AWAKE');break}
   }else{
    if($r -and $r.Confidence -ge 0.48){[Console]::WriteLine('TEXT '+$r.Text)}
    else{[Console]::WriteLine('MISSED')}
    break
   }
 }
}finally{$engine.Dispose()}
