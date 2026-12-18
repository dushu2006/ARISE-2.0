$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$english=@([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | Where-Object {$_.Culture.Name -like 'en-*'})
if (!$english.Count) {
  Write-Output 'No English recognizer installed on runner. Checking the missing-pack response.'
  $q=@{locale='en-US'}
  $response = (& "$PSScriptRoot\..\app\transcribe.ps1") | ConvertFrom-Json
  if (!$response.error) {throw 'Missing speech pack was not reported'}
  return
}
$synth=[System.Speech.Synthesis.SpeechSynthesizer]::new()
$stream=[IO.MemoryStream]::new()
try {
 $synth.SetOutputToWaveStream($stream)
 $synth.Speak('Open Notepad')
 $synth.SetOutputToNull()
 $q=@{locale='en-US';phrases=@('open notepad','open calculator');wav=[Convert]::ToBase64String($stream.ToArray())}
 $response = (& "$PSScriptRoot\..\app\transcribe.ps1") | ConvertFrom-Json
 Write-Output ("Synthetic Windows speech result " + ($response | ConvertTo-Json -Compress))
 if ($response.text -notmatch 'open notepad') {throw 'Synthetic command not recognized'}
}finally{$synth.Dispose();$stream.Dispose()}
