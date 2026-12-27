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
if ($q.op -eq 'click'){
  # Local fast path for one click: resolve the control, re-resolve it by
  # identity, verify the target window is still foreground, then invoke
  # through accessibility when a pattern exists. Everything happens in
  # this one process invocation so no second lookup (or fixed pause) can
  # make the target stale between resolution and dispatch.
  $code=@'
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
'@
  Add-Type -MemberDefinition $code -Name WinApi -Namespace AriseUiaClick -ErrorAction SilentlyContinue
  try { if (![AriseUiaClick.WinApi]::SetProcessDpiAwarenessContext([IntPtr](-4))) { [void][AriseUiaClick.WinApi]::SetProcessDPIAware() } } catch { try { [void][AriseUiaClick.WinApi]::SetProcessDPIAware() } catch {} }
  function Norm([string]$s){
   if(!$s){return ''}
   (($s -replace '&(?=[A-Za-z0-9])','') -replace "[\u2018\u2019]","'" -replace "[\u201C\u201D]",'"' -replace '\s+',' ').Trim()
  }
  function Is-Interactive($el){
   $el.Current.ControlType.ProgrammaticName -match 'Button|MenuItem|ListItem|TabItem|Hyperlink|CheckBox|RadioButton|ComboBox|TreeItem|SplitButton|Edit'
  }
  function Is-Clickable($el){
   $el.Current.ControlType.ProgrammaticName -match 'Button|MenuItem|ListItem|TabItem|Hyperlink|CheckBox|RadioButton|SplitButton'
  }
  function Get-Center($el){
   try {
     $pt=$el.GetClickablePoint()
     if ($pt.X -ne 0 -or $pt.Y -ne 0){return $pt}
   } catch {}
   $r=$el.Current.BoundingRectangle
   if ([double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Y) -or $r.Width -lt 2 -or $r.Height -lt 2){return $null}
   [System.Windows.Point]::new($r.X + ($r.Width / 2.0), $r.Y + ($r.Height / 2.0))
  }
  function Describe-Target($el,$pt){
   $rect=$el.Current.BoundingRectangle
   $rid=@()
   try { $rid=@($el.GetRuntimeId() | ForEach-Object {[long]$_}) } catch {}
   [pscustomobject]@{
     name=[string]$el.Current.Name
     normalizedName=(Norm $el.Current.Name)
     controlType=$el.Current.ControlType.ProgrammaticName
     runtimeId=$rid
     rect=@{x=[double]$rect.X;y=[double]$rect.Y;width=[double]$rect.Width;height=[double]$rect.Height}
     center=@{x=[double]$pt.X;y=[double]$pt.Y}
     processId=[int]$el.Current.ProcessId
     nativeHandle=[long]$el.Current.NativeWindowHandle
     enabled=[bool]$el.Current.IsEnabled
     offscreen=[bool]$el.Current.IsOffscreen
   }
  }
  function Same-RuntimeId($a,$b){
   if(!$a -or !$b -or @($a).Count -eq 0 -or @($b).Count -eq 0){return $false}
   return ((@($a) -join ',') -eq (@($b) -join ','))
  }
  function Dedupe-Candidates($pool){
   $dedup=New-Object 'System.Collections.Generic.List[object]'
   foreach($item in @($pool)){
    $pt=Get-Center $item
    if(!$pt){continue}
    $dup=$false
    for($i=0;$i -lt $dedup.Count;$i++){
     if([Math]::Abs($dedup[$i].pt.X - $pt.X) -le 12 -and [Math]::Abs($dedup[$i].pt.Y - $pt.Y) -le 12){
      $dup=$true
      if((Is-Interactive $item) -and !(Is-Interactive $dedup[$i].el)){$dedup[$i]=[pscustomobject]@{el=$item;pt=$pt}}
      break
     }
    }
    if(!$dup){$dedup.Add([pscustomobject]@{el=$item;pt=$pt})}
   }
   return $dedup.ToArray()
  }
  function Visible-Controls($root){
   @(Snapshot $root | Where-Object {
    !$_.Current.IsOffscreen -and $_.Current.IsEnabled -and !$_.Current.IsPassword -and $_.Current.Name -and
    $_.Current.BoundingRectangle.Width -ge 2 -and $_.Current.BoundingRectangle.Height -ge 2
   })
  }
  function Find-ByLabel($root,$label){
   $visible=Visible-Controls $root
   $target=Norm ([string]$label)
   $exactClick=@($visible|Where-Object {(Norm $_.Current.Name) -eq $target -and (Is-Clickable $_)})
   $exactInt=@($visible|Where-Object {(Norm $_.Current.Name) -eq $target -and (Is-Interactive $_)})
   $exactAny=@($visible|Where-Object {(Norm $_.Current.Name) -eq $target})
   $esc=[regex]::Escape($target)
   $prefixClick=@($visible|Where-Object {(Is-Clickable $_) -and ((Norm $_.Current.Name) -match ('^' + $esc + '(?:\s|$|[·,:\(\-])') -or (@($_.Current.Name -split "[\r\n]+"|ForEach-Object{Norm $_}) -contains $target))})
   $prefixInt=@($visible|Where-Object {(Is-Interactive $_) -and ((Norm $_.Current.Name) -match ('^' + $esc + '(?:\s|$|[·,:\(\-])') -or (@($_.Current.Name -split "[\r\n]+"|ForEach-Object{Norm $_}) -contains $target))})
   $wordClick=@($visible|Where-Object {(Is-Clickable $_) -and (Norm $_.Current.Name) -match ('\b' + $esc + '\b')})
   $wordInt=@($visible|Where-Object {(Is-Interactive $_) -and (Norm $_.Current.Name) -match ('\b' + $esc + '\b')})
   $wordAny=@($visible|Where-Object {(Norm $_.Current.Name) -match ('\b' + $esc + '\b')})
   $pool=@()
   foreach($tier in @($exactClick,$exactInt,$exactAny,$prefixClick,$prefixInt,$wordClick,$wordInt,$wordAny)){
    if(@($tier).Count -gt 0){$pool=$tier;break}
   }
   $dedup=@(Dedupe-Candidates $pool)
   if($dedup.Count -eq 0){throw 'No visible control with that label.'}
   if($dedup.Count -gt 1){throw 'Multiple visible controls match that label. Be more specific.'}
   return [pscustomobject]@{el=$dedup[0].el;pt=$dedup[0].pt;count=1}
  }
  function Find-ByOrdinal($root,$ordinal,$noun){
   $visible=Visible-Controls $root
   $typePattern=switch ([string]$noun) {
    'button' { 'Button|SplitButton' }
    'tab' { 'TabItem' }
    'link' { 'Hyperlink' }
    default { 'Hyperlink|ListItem|TreeItem|MenuItem|TabItem' }
   }
   $pool=@($visible|Where-Object {(Is-Clickable $_) -and $_.Current.ControlType.ProgrammaticName -match $typePattern})
   if($pool.Count -eq 0 -and @('result','item','entry','option','control','element') -contains ([string]$noun)){
    $pool=@($visible|Where-Object {(Is-Interactive $_) -and $_.Current.Name -notin @('Minimize','Maximize','Close')})
   }
   $items=@(Dedupe-Candidates $pool) | Sort-Object @{Expression={$_.pt.Y}}, @{Expression={$_.pt.X}}
   if($items.Count -eq 0){throw 'No visible controls to choose from. Nothing was clicked.'}
   $index=if($ordinal -lt 0){$items.Count - 1}else{[int]$ordinal - 1}
   if($index -lt 0 -or $index -ge $items.Count){throw ('Fewer than ' + [Math]::Abs($ordinal) + ' matching controls are visible. Nothing was clicked.')}
   return [pscustomobject]@{el=$items[$index].el;pt=$items[$index].pt;count=$items.Count}
  }
  $root=$null
  $candidate=$null
  $pt=$null
  $candidateCount=1
  $rootRect=$null
  if($q.handle){
   try { $root=$AE::FromHandle([IntPtr]([long]$q.handle)) } catch {}
   if(!$root -or ($q.pid -and $root.Current.ProcessId -ne $q.pid)){throw 'Target window changed.'}
   $rr=$root.Current.BoundingRectangle
   $rootRect=@{x=[double]$rr.X;y=[double]$rr.Y;width=[double]$rr.Width;height=[double]$rr.Height}
  }
  if($q.mode -eq 'point'){
   $pt=[System.Windows.Point]::new([double]$q.x,[double]$q.y)
   $hit=$null
   try { $hit=$AE::FromPoint($pt) } catch {}
   if($q.pid -and $hit -and $hit.Current.ProcessId -ne $q.pid){
    $hitRoot=[IntPtr]::Zero
    $targetRoot=[IntPtr]::Zero
    try { $hitRoot=[AriseUiaClick.WinApi]::GetAncestor([IntPtr]([long]$hit.Current.NativeWindowHandle),2) } catch {}
    try { $targetRoot=[AriseUiaClick.WinApi]::GetAncestor([IntPtr]([long]$q.handle),2) } catch {}
    if($hitRoot -ne $targetRoot){throw 'The pointer is over a different window. Nothing was clicked.'}
   }
   $cur=$hit
   while($cur){
    if(Is-Interactive $cur){$candidate=$cur;break}
    if($root -and $cur.Current.NativeWindowHandle -eq $root.Current.NativeWindowHandle){break}
    try { $cur=$cur.GetParent() } catch { break }
   }
   if(!$candidate){$candidate=$hit}
   if(!$candidate){throw 'No accessibility element is under the pointer.'}
  } elseif($q.ordinal){
   $resolved=Find-ByOrdinal $root ([int]$q.ordinal) ([string]$q.noun)
   $candidate=$resolved.el;$candidateCount=$resolved.count
   # Re-resolve the same element by runtime id in a fresh snapshot before
   # dispatching: a moved control is clicked at its new centre, a rebuilt
   # or vanished one stops the click instead of using stale coordinates.
   $before=Describe-Target $candidate (Get-Center $candidate)
   $fresh=$null
   foreach($el in @(Snapshot $root)){
    try {
      $rid=@($el.GetRuntimeId())
      if(Same-RuntimeId $rid $before.runtimeId){$fresh=$el;break}
    } catch {}
   }
   if(!$fresh){throw 'The target changed before the click, so nothing was clicked.'}
   $freshPt=Get-Center $fresh
   if(!$freshPt){throw 'The target changed before the click, so nothing was clicked.'}
   $after=Describe-Target $fresh $freshPt
   if($after.normalizedName -ne $before.normalizedName -or $after.controlType -ne $before.controlType){throw 'The target changed before the click, so nothing was clicked.'}
   $candidate=$fresh;$pt=$freshPt
  } else {
   $resolved=Find-ByLabel $root ([string]$q.label)
   $candidate=$resolved.el;$candidateCount=$resolved.count
   $before=Describe-Target $candidate (Get-Center $candidate)
   $fresh=$null
   foreach($el in @(Snapshot $root)){
    try {
      $rid=@($el.GetRuntimeId())
      if(Same-RuntimeId $rid $before.runtimeId){$fresh=$el;break}
    } catch {}
   }
   if(!$fresh){throw 'The target changed before the click, so nothing was clicked.'}
   $freshPt=Get-Center $fresh
   if(!$freshPt){throw 'The target changed before the click, so nothing was clicked.'}
   $after=Describe-Target $fresh $freshPt
   if($after.normalizedName -ne $before.normalizedName -or $after.controlType -ne $before.controlType){throw 'The target changed before the click, so nothing was clicked.'}
   $candidate=$fresh;$pt=$freshPt
  }
  if(!$pt){$pt=Get-Center $candidate}
  if(!$pt){throw 'The target has no clickable point.'}
  $control=$null
  try { $control=Describe-Target $candidate $pt } catch {}
  if($q.invoke){
   $fg=[IntPtr]::Zero
   try { $fg=[AriseUiaClick.WinApi]::GetForegroundWindow() } catch {}
   $fgRoot=[IntPtr]::Zero
   $targetRoot=[IntPtr]::Zero
   try { $fgRoot=[AriseUiaClick.WinApi]::GetAncestor($fg,2) } catch {}
   try { $targetRoot=[AriseUiaClick.WinApi]::GetAncestor([IntPtr]([long]$q.handle),2) } catch {}
   if($fg -ne [IntPtr]([long]$q.handle) -and $fgRoot -ne $targetRoot){throw 'Target window is no longer foreground. Nothing was clicked.'}
  }
  $invoked=$false
  $method='mouse'
  $uncertain=$null
  if($q.invoke){
   $pattern=$null
   $ok=$false
   try { $ok=$candidate.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$pattern) } catch { $ok=$false }
   if($ok -and $pattern){
    [Console]::Error.WriteLine('ARISE_UIA_INVOKING')
    try { $pattern.Invoke(); $invoked=$true; $method='uia-invoke' } catch { $uncertain=$_.Exception.Message }
   }
   if(!$invoked -and !$uncertain){
    $pattern=$null;$ok=$false
    try { $ok=$candidate.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$pattern) } catch { $ok=$false }
    if($ok -and $pattern){
     [Console]::Error.WriteLine('ARISE_UIA_INVOKING')
     try { $pattern.Select(); $invoked=$true; $method='uia-select' } catch { $uncertain=$_.Exception.Message }
    }
   }
   if(!$invoked -and !$uncertain){
    $pattern=$null;$ok=$false
    try { $ok=$candidate.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern,[ref]$pattern) } catch { $ok=$false }
    if($ok -and $pattern){
     [Console]::Error.WriteLine('ARISE_UIA_INVOKING')
     try { $pattern.Toggle(); $invoked=$true; $method='uia-toggle' } catch { $uncertain=$_.Exception.Message }
    }
   }
  }
  $windowClosed=$false
  if($invoked){
   try {
     $nowRoot=$AE::FromHandle([IntPtr]([long]$q.handle))
     if(!$nowRoot -or ($q.pid -and $nowRoot.Current.ProcessId -ne $q.pid)){$windowClosed=$true}
   } catch { $windowClosed=$true }
  }
  @{
    invoked=$invoked
    uncertain=[bool]$uncertain
    error=$uncertain
    method=$method
    point=@{x=[double]$pt.X;y=[double]$pt.Y}
    control=$control
    window=@{handle=[long]$q.handle;pid=[int]$q.pid;rect=$rootRect}
    windowClosed=$windowClosed
    candidateCount=$candidateCount
  }|ConvertTo-Json -Compress -Depth 6
  return
}
if ($q.op -eq 'whatsapp'){
 $running=@(Get-Process -Name WhatsApp -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne 0})
 if (!$running.Count) {
   $appID=Match-One (Get-StartApps | Where-Object {$_.Name -eq 'WhatsApp' -and $_.AppID -like '5319275A.WhatsAppDesktop_*!App'}) 'Open WhatsApp Desktop once before using background messages.'
   $null=Start-Process -FilePath "$env:SystemRoot\explorer.exe" -ArgumentList ('shell:AppsFolder\'+$appID.AppID) -WindowStyle Minimized
   for($try=0;$try -lt 16;$try++){
     Start-Sleep -Milliseconds 350
     $running=@(Get-Process -Name WhatsApp -ErrorAction SilentlyContinue | Where-Object {$_.MainWindowHandle -ne 0})
     if ($running.Count){break}
   }
 }
 $app=Match-One $running 'WhatsApp has no accessible window. No keys were sent.'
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
if ($q.op -eq 'find'){
 $code=@'
[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
'@
 Add-Type -MemberDefinition $code -Name WinApi -Namespace AriseUia -ErrorAction SilentlyContinue
 try { if (![AriseUia.WinApi]::SetProcessDpiAwarenessContext([IntPtr](-4))) { [void][AriseUia.WinApi]::SetProcessDPIAware() } } catch { try { [void][AriseUia.WinApi]::SetProcessDPIAware() } catch {} }
 $root=$AE::FromHandle([IntPtr]([long]$q.handle))
 if (!$root -or $root.Current.ProcessId -ne $q.pid){throw 'Target window changed.'}
 $all=Snapshot $root
 function Norm([string]$s){
  if(!$s){return ''}
  (($s -replace '&(?=[A-Za-z0-9])','') -replace "[\u2018\u2019]","'" -replace "[\u201C\u201D]",'"' -replace '\s+',' ').Trim()
 }
 function Is-Interactive($el){
  $el.Current.ControlType.ProgrammaticName -match 'Button|MenuItem|ListItem|TabItem|Hyperlink|CheckBox|RadioButton|ComboBox|TreeItem|SplitButton|Edit'
 }
 function Is-Clickable($el){
  $el.Current.ControlType.ProgrammaticName -match 'Button|MenuItem|ListItem|TabItem|Hyperlink|CheckBox|RadioButton|SplitButton'
 }
 function Get-Center($el){
  try {
    $pt=$el.GetClickablePoint()
    if ($pt.X -ne 0 -or $pt.Y -ne 0){return $pt}
  } catch {}
  $r=$el.Current.BoundingRectangle
  if ([double]::IsInfinity($r.X) -or [double]::IsInfinity($r.Y) -or $r.Width -lt 2 -or $r.Height -lt 2){return $null}
  [System.Windows.Point]::new($r.X + ($r.Width / 2.0), $r.Y + ($r.Height / 2.0))
 }
 $target=Norm ([string]$q.label)
 $visible=@($all|Where-Object {
  !$_.Current.IsOffscreen -and $_.Current.IsEnabled -and !$_.Current.IsPassword -and $_.Current.Name -and
  $_.Current.BoundingRectangle.Width -ge 2 -and $_.Current.BoundingRectangle.Height -ge 2
 })
 $exactClick=@($visible|Where-Object {(Norm $_.Current.Name) -eq $target -and (Is-Clickable $_)})
 $exactInt=@($visible|Where-Object {(Norm $_.Current.Name) -eq $target -and (Is-Interactive $_)})
 $exactAny=@($visible|Where-Object {(Norm $_.Current.Name) -eq $target})
 $esc=[regex]::Escape($target)
 $prefixClick=@($visible|Where-Object {(Is-Clickable $_) -and ((Norm $_.Current.Name) -match ('^' + $esc + '(?:\s|$|[·,:(\-])') -or (@($_.Current.Name -split "[\r\n]+"|ForEach-Object{Norm $_}) -contains $target))})
 $prefixInt=@($visible|Where-Object {(Is-Interactive $_) -and ((Norm $_.Current.Name) -match ('^' + $esc + '(?:\s|$|[·,:(\-])') -or (@($_.Current.Name -split "[\r\n]+"|ForEach-Object{Norm $_}) -contains $target))})
 $wordClick=@($visible|Where-Object {(Is-Clickable $_) -and (Norm $_.Current.Name) -match ('\b' + $esc + '\b')})
 $wordInt=@($visible|Where-Object {(Is-Interactive $_) -and (Norm $_.Current.Name) -match ('\b' + $esc + '\b')})
 $wordAny=@($visible|Where-Object {(Norm $_.Current.Name) -match ('\b' + $esc + '\b')})
 $pool=@()
 foreach($tier in @($exactClick,$exactInt,$exactAny,$prefixClick,$prefixInt,$wordClick,$wordInt,$wordAny)){
  if($tier.Count -gt 0){$pool=$tier;break}
 }
 $dedup=New-Object 'System.Collections.Generic.List[object]'
 foreach($item in $pool){
  $pt=Get-Center $item
  if(!$pt){continue}
  $dup=$false
  for($i=0;$i -lt $dedup.Count;$i++){
   if([Math]::Abs($dedup[$i].pt.X - $pt.X) -le 12 -and [Math]::Abs($dedup[$i].pt.Y - $pt.Y) -le 12){
    $dup=$true
    if((Is-Interactive $item) -and !(Is-Interactive $dedup[$i].el)){$dedup[$i]=@{el=$item;pt=$pt}}
    break
   }
  }
  if(!$dup){$dedup.Add(@{el=$item;pt=$pt})}
 }
 if($dedup.Count -eq 0){throw 'No visible control with that label.'}
 if($dedup.Count -gt 1){throw 'Multiple visible controls match that label. Be more specific.'}
 $p=$dedup[0].pt
 $hit=$AE::FromPoint($p)
 if($hit -and $hit.Current.ProcessId -ne $q.pid){
  $hitRoot=[AriseUia.WinApi]::GetAncestor([IntPtr]([long]$hit.Current.NativeWindowHandle),2)
  $targetRoot=[AriseUia.WinApi]::GetAncestor([IntPtr]([long]$q.handle),2)
  if($hitRoot -ne $targetRoot){throw 'Another window covers the control.'}
 }
 @{x=$p.X;y=$p.Y}|ConvertTo-Json -Compress
 return
}
$root=$null
try { $root=$AE::FromHandle([IntPtr]([long]$q.handle)) } catch {}
if (!$root -or $root.Current.ProcessId -ne $q.pid){throw 'Target window is unavailable or changed. Select it again.'}
$all=Snapshot $root
$buttonCount=0
$visibleButtons=0
$busy=$false
$ready=$false
$lines=New-Object 'System.Collections.Generic.List[string]'
foreach($c in $all){
 if($c.Current.IsPassword){continue}
 $label=$c.Current.Name
 $type=$c.Current.ControlType.ProgrammaticName
 if ($type -match 'Button'){$buttonCount++}
 if ($type -match 'Button' -and !$c.Current.IsOffscreen){
  $visibleButtons++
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
   if (!$complete) {
     # Only scroll a single identified chat document. Never send global wheel or keyboard events.
     try {
       $scroll=$docs[0].GetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern)
       $original=$scroll.Current.VerticalScrollPercent
       if($scroll.Current.VerticallyScrollable -and $original -ge 0){
         $seen=New-Object 'System.Collections.Generic.List[string]'
         $last=-1
         try {
           $scroll.SetScrollPercent(-1,0)
           for($i=0;$i -lt 24;$i++){
             Start-Sleep -Milliseconds 130
             $pos=$scroll.Current.VerticalScrollPercent
             if($pos -le $last -or ($i -eq 0 -and $pos -gt 0.1)){break}
             $last=$pos
             $visible=@((Snapshot $docs[0])|Where-Object {$_.Current.ControlType -eq [Windows.Automation.ControlType]::Text -and !$_.Current.IsPassword -and !$_.Current.IsOffscreen -and $_.Current.Name}|ForEach-Object {$_.Current.Name})
             if (!$visible.Count){break}
             $overlap=[Math]::Min($seen.Count,$visible.Count)
             while($overlap -gt 0){
               $same=$true
               for($k=0;$k -lt $overlap;$k++){if($seen[$seen.Count-$overlap+$k] -cne $visible[$k]){$same=$false;break}}
               if($same){break}
               $overlap--
             }
             if ($i -gt 0 -and !$overlap){break}
             for($k=$overlap;$k -lt $visible.Count;$k++){$seen.Add($visible[$k])}
             if ($pos -ge 99.95){
               if(($seen -join [Environment]::NewLine).Length -le 60000){$lines=$seen;$complete=$true}
               break
             }
             $scroll.Scroll([Windows.Automation.ScrollAmount]::NoAmount,[Windows.Automation.ScrollAmount]::SmallIncrement)
           }
         } finally {$scroll.SetScrollPercent(-1,$original)}
       }
     }catch{$complete=$false}
   }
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
@{controlCount=@($all).Count;buttons=$buttonCount;visibleButtons=$visibleButtons;busy=$busy;ready=$ready;full=$complete;text=$body.Substring(0,[Math]::Min($body.Length,60000))}|ConvertTo-Json -Compress
