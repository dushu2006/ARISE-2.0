if ($q.op -eq 'brightness') {
 $monitors = @(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -Filter 'Active = TRUE')
 if($monitors.Count -ne 1){throw 'No unique supported laptop brightness controller.'}
 $n=[int]$q.value
 if($null -ne $q.delta){
   $delta=[int]$q.delta
   if(!$delta -or [Math]::Abs($delta) -gt 100){throw 'Choose an adjustment from 1 to 100.'}
   $before=@(Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -Filter 'Active = TRUE')
   if($before.Count -ne 1 -or $before[0].InstanceName -ne $monitors[0].InstanceName){throw 'Could not identify the active laptop panel.'}
   $n=[Math]::Max(1,[Math]::Min(100,([int]$before[0].CurrentBrightness+$delta)))
 }
 if($n -lt 1 -or $n -gt 100){throw 'Choose a percentage from 1 to 100.'}
 $null=Invoke-CimMethod -InputObject $monitors[0] -MethodName WmiSetBrightness -Arguments @{Timeout=[uint32]1;Brightness=[byte]$n}
 for($i=0;$i -lt 5;$i++){
   Start-Sleep -Milliseconds 80
   $state=Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -Filter 'Active = TRUE'
   if($state.CurrentBrightness -eq $n){break}
 }
 if($null -eq $state.CurrentBrightness){throw 'Could not verify the brightness.'}
 @{result="Reported brightness: $($state.CurrentBrightness)%."}|ConvertTo-Json -Compress
} elseif ($q.op -eq 'theme') {
 $path='HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
 if($q.value -notin @('light','dark')){throw 'Unsupported color mode.'}
 $n=[int]($q.value -eq 'light')
 $null=New-ItemProperty -Path $path -Name AppsUseLightTheme -Value $n -PropertyType DWord -Force
 if((Get-ItemPropertyValue $path AppsUseLightTheme) -ne $n){throw 'Could not verify Windows app mode.'}
 @{result="Windows app color preference is $($q.value). Some apps need reopening."}|ConvertTo-Json -Compress
} elseif ($q.op -eq 'network'){
 $net=@(Get-NetConnectionProfile | ForEach-Object {$_.InterfaceAlias + ' - ' + $_.IPv4Connectivity})
 @{result=($net -join ', ')}|ConvertTo-Json -Compress
} elseif ($q.op -eq 'storage'){
 $drives=@(Get-PSDrive -PSProvider FileSystem | Where-Object {$null -ne $_.Free} | ForEach-Object {$_.Name+' has '+[math]::Round($_.Free / 1GB,1)+' GB free'})
 @{result=($drives -join ', ')}|ConvertTo-Json -Compress
} else {throw 'Unsupported system operation.'}
