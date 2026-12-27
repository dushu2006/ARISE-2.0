# ARISE complete safe Windows verification — single command:
#
#   powershell -ExecutionPolicy Bypass -File checks\verify-windows.ps1
#
# Runs, in order: versions, unit tests, Windows integration checks,
# PowerShell parse checks, headless diagnostic, benchmark. Writes a
# readable report to %TEMP%\arise-verify-<timestamp>.txt and prints the
# path. Safe by design: no messages sent, no personal files touched,
# no destructive operations (integration checks use temp dirs and
# read-only probes; Electron smoke only boots and quits the app).
# Optional harmless-window replay check (temp Notepad windows only):
#   $env:ARISE_WINDOWS_REPLAY_CHECK='1'; powershell -ExecutionPolicy Bypass -File checks\verify-windows.ps1
# Optional pass-6 checks (same single command, extra env flags):
#   $env:ARISE_WINDOWS_CLICK_CHECK='1'   harmless Settings UIA click + measured ms
#   $env:ARISE_INTERACTIVE_WAKE_CHECK='1' speak "ARISE" within 60s when prompted
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$report = Join-Path $env:TEMP "arise-verify-$stamp.txt"
$failures = 0

function Step($name, $script) {
  "`n===== $name =====" | Tee-Object -FilePath $report -Append
  try {
    Invoke-Expression $script 2>&1 | Tee-Object -FilePath $report -Append
    if ($LASTEXITCODE -ne 0) { $script:failures++; "[$name] FAILED (exit $LASTEXITCODE)" | Tee-Object -FilePath $report -Append }
    else { "[$name] OK" | Tee-Object -FilePath $report -Append }
  } catch {
    $script:failures++
    "[$name] ERROR: $_" | Tee-Object -FilePath $report -Append
  }
}

"ARISE Windows verification — $stamp" | Out-File $report -Encoding utf8
"Machine: $env:COMPUTERNAME  User: $env:USERNAME" | Tee-Object -FilePath $report -Append

Step 'versions' 'node --version; npm --version'
Step 'unit tests' 'node --test'
Step 'windows integration' 'node tools/test-windows.cjs'
Step 'powershell parse checks' 'node tools/check-powershell.cjs'
Step 'headless diagnostic' 'node tools/diagnose.cjs'
Step 'benchmark' 'node tools/bench-windows.cjs'

"`n===== SUMMARY =====" | Tee-Object -FilePath $report -Append
if ($failures -gt 0) {
  "$failures step(s) FAILED. See report for details." | Tee-Object -FilePath $report -Append
} else {
  "All executable steps passed. BLOCKED items in the integration section still need the manual/packaged matrix in docs/WINDOWS_SETUP.md." | Tee-Object -FilePath $report -Append
}
"Report written to: $report" | Tee-Object -FilePath $report -Append
exit ([Math]::Min($failures, 1))
