param([switch]$WaitForExit)
$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
if (!(Test-Path -LiteralPath (Join-Path $projectDirectory '.env.print-bridge'))) {
  throw 'Missing .env.print-bridge. Configure the Railway URL and printer token first.'
}
$existing = Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object {
  $_.CommandLine -match 'scripts[/\\]print-bridge\.mjs' -and $_.CommandLine -match '\.env\.print-bridge'
}
if ($existing) { Write-Output 'The printer helper is already running.'; exit 0 }
$nodePath = (Get-Command node.exe).Source
Start-Process -FilePath $nodePath -ArgumentList '--env-file=.env.print-bridge','scripts/print-bridge.mjs' -WorkingDirectory $projectDirectory -WindowStyle Hidden -Wait:$WaitForExit -RedirectStandardOutput (Join-Path $env:TEMP 'rairock-print-bridge.log') -RedirectStandardError (Join-Path $env:TEMP 'rairock-print-bridge-error.log')
Write-Output 'Printer helper started in the background.'
