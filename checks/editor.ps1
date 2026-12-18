# Synthetic conversation with WPF automation peers, never a live account.
Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
$form=New-Object System.Windows.Window
$form.Title='ARISE synthetic response'
$form.Width=820
$form.Height=610
$form.WindowStartupLocation='CenterScreen'
$form.Topmost=$true
$panel=New-Object System.Windows.Controls.StackPanel
$panel.Margin=25
$caption=New-Object System.Windows.Controls.TextBlock
$caption.Text='Test response'
$button=New-Object System.Windows.Controls.Button
$button.Content='Stop generating'
$button.Width=180
$button.Height=42
$null=$panel.Children.Add($button)
$null=$panel.Children.Add($caption)
$form.Content=$panel
$timer=New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval=[TimeSpan]::FromMilliseconds(150)
$timer.Add_Tick({
 if((Test-Path -LiteralPath $env:ARISE_FIXTURE_DONE) -and $button.Content -ne 'Send'){
   $button.Content='Send'
   $caption.Text='Test complete'
 }
 if([DateTime]::UtcNow -gt $expiry){$form.Close()}
})
$expiry=[DateTime]::UtcNow.AddSeconds(40)
$form.Add_ContentRendered({
 if(!$timer.IsEnabled){
   $interop=New-Object System.Windows.Interop.WindowInteropHelper($form)
   [Console]::WriteLine([string]$interop.Handle.ToInt64())
   $timer.Start()
 }
})
$null=$form.ShowDialog()
$timer.Stop()
