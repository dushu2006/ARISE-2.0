$b=Get-CimInstance Win32_Battery | Select-Object -First 1
if($b){$status="Battery $($b.EstimatedChargeRemaining)%"}else{$status='No battery detected.'}
@{status=$status}|ConvertTo-Json -Compress
