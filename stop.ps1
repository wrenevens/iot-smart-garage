# Dừng đúng tiến trình chạy flow của repo. start.ps1 sẽ dọn FastAPI ở finally.
$ErrorActionPreference = 'Stop'
$flow = Join-Path $PSScriptRoot 'node-red\flows.json'
$port = Get-NetTCPConnection -LocalPort 1880 -State Listen -ErrorAction SilentlyContinue
if (!$port) { Write-Host 'Node-RED is not running.'; return }
$proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($port.OwningProcess)"
$garageEnv = $proc.CommandLine.Contains('--env-file=.env') -or $proc.CommandLine.Contains('--env-file=node-red/.env')
if ($proc.Name -ne 'node.exe' -or !$proc.CommandLine.Contains($flow) -or !$garageEnv) {
    throw 'Port 1880 belongs to another program. No action taken.'
}
Stop-Process -Id $proc.ProcessId
