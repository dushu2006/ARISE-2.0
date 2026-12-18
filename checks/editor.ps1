# A local-only Windows fixture. It never opens an editor or sends external messages.
Add-Type -AssemblyName System.Windows.Forms
$form=New-Object System.Windows.Forms.Form
$form.Text='ARISE synthetic response'
$form.Width=820
$form.Height=610
$form.StartPosition='CenterScreen'
$form.TopMost=$true
$caption=New-Object System.Windows.Forms.Label
$caption.Text='Test response'
$caption.AutoSize=$true
$caption.Left=25
$caption.Top=80
$button=New-Object System.Windows.Forms.Button
$button.Text='Stop generating'
$button.AccessibleName=$button.Text
$button.Width=180
$button.Top=25
$button.Left=25
$form.Controls.Add($button)
$form.Controls.Add($caption)
$timer=New-Object System.Windows.Forms.Timer
$timer.Interval=150
$timer.Add_Tick({
 if((Test-Path -LiteralPath $env:ARISE_FIXTURE_DONE) -and $button.Text -ne 'Send'){
   $button.Text='Send'
   $button.AccessibleName=$button.Text
   $caption.Text='Test complete'
 }
 if([DateTime]::UtcNow -gt $expiry){$form.Close()}
})
$expiry=[DateTime]::UtcNow.AddSeconds(40)
$form.Add_Shown({
 $form.Show()
 $form.Activate()
 [Console]::WriteLine([string]$form.Handle.ToInt64())
 $timer.Start()
})
[System.Windows.Forms.Application]::Run($form)
$timer.Dispose()
$form.Dispose()
