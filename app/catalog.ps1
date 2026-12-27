$items = @()
function Add-Exe($name,$file,$alias='',$known=$false) {
 if ($file -and ($file -match '^[A-Za-z]:\\.*\.exe$') -and (Test-Path -LiteralPath $file -PathType Leaf)) {
   [pscustomobject]@{name=$name;path=$file;alias=$alias;known=$known}
 }
}
if (Get-Command Get-StartApps -ErrorAction SilentlyContinue) {
$items += @(Get-StartApps -ErrorAction SilentlyContinue | ForEach-Object {
 if ($_.Name -and $_.AppID) {[pscustomobject]@{name=$_.Name;id=$_.AppID}}
})
}
foreach ($root in @('HKCU:\Software','HKLM:\Software','HKLM:\Software\WOW6432Node')) {
 $items += @(Get-ChildItem "$root\Microsoft\Windows\CurrentVersion\App Paths" -ErrorAction SilentlyContinue | ForEach-Object {
  try { $file=$_.GetValue('').Trim('"')
    Add-Exe ([IO.Path]::GetFileNameWithoutExtension($_.PSChildName)) $file
  } catch {}
 })
}
foreach($root in @($env:ProgramFiles,${env:ProgramFiles(x86)},$env:LOCALAPPDATA)){
 if (!$root){continue}
 $items += Add-Exe 'Google Chrome' "$root\Google\Chrome\Application\chrome.exe" 'chrome' -known $true
 $items += Add-Exe 'Microsoft Edge' "$root\Microsoft\Edge\Application\msedge.exe" 'edge' -known $true
 $items += Add-Exe 'Visual Studio Code' "$root\Microsoft VS Code\Code.exe" 'code' -known $true
 $items += Add-Exe 'Visual Studio Code' "$root\Programs\Microsoft VS Code\Code.exe" 'vscode' -known $true
 $items += Add-Exe 'Antigravity' "$root\Programs\Antigravity\Antigravity.exe" -known $true
 $items += Add-Exe 'DaVinci Resolve' "$root\Blackmagic Design\DaVinci Resolve\Resolve.exe" -known $true
 foreach($folder in @('Microsoft Office\root\Office16','Microsoft Office\Office16')){
   $items += Add-Exe 'Word' "$root\$folder\WINWORD.EXE" -known $true
   $items += Add-Exe 'Excel' "$root\$folder\EXCEL.EXE" -known $true
   $items += Add-Exe 'PowerPoint' "$root\$folder\POWERPNT.EXE" -known $true
 }
}
$items += Add-Exe 'Explorer' "$env:SystemRoot\explorer.exe" -known $true
$items += Add-Exe 'Calculator' "$env:SystemRoot\System32\calc.exe" -known $true
$items += Add-Exe 'Notepad' "$env:SystemRoot\System32\notepad.exe" -known $true
$items += Add-Exe 'Paint' "$env:SystemRoot\System32\mspaint.exe" -known $true
$items += Add-Exe 'Task Manager' "$env:SystemRoot\System32\Taskmgr.exe"
# Start Menu shortcuts are a launch-recovery mechanism when no executable
# or AppID was discovered (e.g. portable apps linked from the Start Menu).
foreach($menuRoot in @("$env:ProgramData\Microsoft\Windows\Start Menu\Programs","$env:APPDATA\Microsoft\Windows\Start Menu\Programs")){
 if ($menuRoot -and (Test-Path -LiteralPath $menuRoot)){
   $items += @(Get-ChildItem -LiteralPath $menuRoot -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue | ForEach-Object {
     $linkName=[IO.Path]::GetFileNameWithoutExtension($_.Name)
     if($linkName){[pscustomobject]@{name=$linkName;path=$_.FullName}}
   })
 }
}
ConvertTo-Json -InputObject @($items | Where-Object {$_ -and $_.name} | Sort-Object name) -Compress
