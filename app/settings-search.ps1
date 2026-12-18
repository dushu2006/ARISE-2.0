Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type 'using System; using System.Runtime.InteropServices; public static class AriseFocus { [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); }'
$handle=[IntPtr]([long]$q.handle)
$root=[Windows.Automation.AutomationElement]::FromHandle($handle)
if($root.Current.ProcessId -ne $q.pid){throw 'Settings window changed.'}
$condition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)
for($i=0;$i -lt 15;$i++){
 if([AriseFocus]::GetForegroundWindow() -ne $handle){throw 'Settings lost focus.'}
 $edits=$root.FindAll([Windows.Automation.TreeScope]::Descendants,$condition)
 $matchesFound=@($edits | Where-Object {
   !$_.Current.IsOffscreen -and $_.Current.IsEnabled -and !$_.Current.IsPassword -and
   ($_.Current.Name -match '^(Find a setting|Search settings|Search)$' -or $_.Current.AutomationId -match 'SettingsSearch|SearchBox')
 })
 if($matchesFound.Count -eq 1){
   $field=$matchesFound[0]
   $pattern=$field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
   if([AriseFocus]::GetForegroundWindow() -ne $handle){throw 'Settings lost focus.'}
   $field.SetFocus()
   $pattern.SetValue([string]$q.text)
   if($pattern.Current.Value -ne $q.text){throw 'Settings search text was not confirmed.'}
   @{result='Entered the search in Windows Settings.'}|ConvertTo-Json -Compress
   return
 }
 Start-Sleep -Milliseconds 120
}
throw 'No unique Windows Settings search box was visible. No text was sent.'
