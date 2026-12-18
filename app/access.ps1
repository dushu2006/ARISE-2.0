Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
$AE=[Windows.Automation.AutomationElement]
$desc=[Windows.Automation.TreeScope]::Descendants
function Snapshot($root){
 $root.FindAll($desc,[Windows.Automation.Condition]::TrueCondition)
}
function Match-One($candidates,$msg){
 $a=@($candidates)
 if ($a.Count -ne 1){throw $msg}
 return $a[0]
}
function Set-Text($control,$value){
 if ($control.Current.IsPassword -or !$control.Current.IsEnabled) {throw 'Protected input.'}
 $p=$control.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
 if ($p.Current.IsReadOnly){throw 'Read-only input.'}
 $p.SetValue([string]$value)
 if ($p.Current.Value -ne $value){throw 'Could not verify text.'}
}
function Invoke-One($control){
 if (!$control.Current.IsEnabled){throw 'The control is disabled.'}
 $control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
}
if ($q.op -eq 'whatsapp'){
 $app=Match-One (Get-Process -Name WhatsApp -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne 0}) 'Open WhatsApp Desktop and leave its window available. No keys were sent.'
 $root=$AE::FromHandle($app.MainWindowHandle)
 $all=Snapshot $root
 $contact=[string]$q.contact
 $chat=@($all|Where-Object {$_.Current.Name -eq $contact -and $_.Current.ControlType.ProgrammaticName -match 'ListItem|Button'})
 if (!$chat.Count){
  $search=Match-One ($all|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.Name -match '^Search'}) 'WhatsApp did not expose a unique search field.'
  Set-Text $search $contact
  Start-Sleep -Milliseconds 650
  $chat=@((Snapshot $root)|Where-Object {$_.Current.Name -eq $contact -and $_.Current.ControlType.ProgrammaticName -match 'ListItem|Button'})
 }
 $chosen=Match-One $chat 'No unique exact WhatsApp contact. Check the saved name.'
 try {$chosen.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()} catch { Invoke-One $chosen }
 Start-Sleep -Milliseconds 500
 function Check-Chat {
   $rows=Snapshot $root
   $header=Match-One ($rows|Where-Object {$_.Current.Name -eq $contact -and $_.Current.ControlType.ProgrammaticName -match 'Text|Header' -and $_.Current.BoundingRectangle.Top -lt ($root.Current.BoundingRectangle.Top + 135) -and $_.Current.BoundingRectangle.Left -gt ($root.Current.BoundingRectangle.Left + 245)}) 'Could not verify the conversation header. No send attempted.'
   $rows
 }
 $rows=Check-Chat
 $edit=Match-One ($rows|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.Name -match 'Type a message|Message input|^Message$'}) 'No writable WhatsApp composer.'
 $value=$edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
 if ($value.Current.Value){throw 'WhatsApp has an existing draft. It was preserved.'}
 Set-Text $edit $q.text
 Start-Sleep -Milliseconds 250
 $send=Match-One ((Check-Chat)|Where-Object {$_.Current.Name -eq 'Send' -and $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button}) 'Draft prepared. Send control unavailable.'
 if ($value.Current.Value -cne $q.text){throw 'The draft changed. No send attempted.'}
 Invoke-One $send
 Start-Sleep -Milliseconds 900
 $out=@((Check-Chat)|Where-Object {$_.Current.Name -and $_.Current.Name.Contains($q.text) -and $_.Current.ControlType -ne [Windows.Automation.ControlType]::Edit})
 @{seen=($out.Count -gt 0 -and !$value.Current.Value)}|ConvertTo-Json -Compress
 return
}
$root=$AE::FromHandle([IntPtr]([long]$q.handle))
if (!$root -or $root.Current.ProcessId -ne $q.pid){throw 'Target window changed.'}
$all=Snapshot $root
if ($q.op -eq 'find'){
 $c=Match-One ($all|Where-Object {$_.Current.Name -eq $q.label -and !$_.Current.IsOffscreen -and $_.Current.IsEnabled -and !$_.Current.IsPassword}) 'No unique visible control with that label.'
 $p=$c.GetClickablePoint()
 $hit=$AE::FromPoint($p)
 if ($hit.Current.ProcessId -ne $q.pid){throw 'Another window covers the control.'}
 @{x=$p.X;y=$p.Y}|ConvertTo-Json -Compress
 return
}
$busy=$false
$ready=$false
$lines=New-Object 'System.Collections.Generic.List[string]'
foreach($c in $all){
 if($c.Current.IsPassword){continue}
 $label=$c.Current.Name
 $type=$c.Current.ControlType.ProgrammaticName
 if ($type -match 'Button' -and !$c.Current.IsOffscreen){
  if ($label -match '^(Stop generating|Stop response|Cancel generation|Stop request|Cancel response|Stop)$'){$busy=$true}
  if ($label -match '^(Send|Send message|Submit|Send request|Retry|Regenerate)$'){$ready=$true}
 }
 if ($type -match 'Text|ListItem|Heading' -and $label -and $lines.Count -lt 2500){$lines.Add($label)}
}
$complete=$false
if ($q.op -eq 'read'){
 $docs=@($all|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Document -and !$_.Current.IsPassword -and $_.Current.Name -match 'Chat|Assistant|Agent|Response|Conversation|Cascade'})
 if($docs.Count -eq 1){
   try {
     $body=$docs[0].GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1)
     if ($body -and $body.Length -le 60000) {$lines.Clear();$lines.Add($body);$complete=$true}
   } catch {}
 }
}
if ($q.op -eq 'followup'){
 if ($busy -or !$ready){throw 'Response is not ready for follow-up.'}
 $edit=Match-One ($all|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Edit -and $_.Current.Name -match 'Chat|Ask|Prompt|Message' -and !$_.Current.IsPassword}) 'Could not uniquely identify a chat input.'
 if($edit.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value){throw 'The chat has a draft.'}
 Set-Text $edit $q.text
 $btn=Match-One ((Snapshot $root)|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and $_.Current.Name -match '^(Send|Send message|Submit|Send request)$'}) 'Review prepared, but no unique Send button.'
 Invoke-One $btn
}
$body=$lines -join [Environment]::NewLine
@{busy=$busy;ready=$ready;full=$complete;text=$body.Substring(0,[Math]::Min($body.Length,60000))}|ConvertTo-Json -Compress
