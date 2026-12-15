# Windows, Node.js 24, Node-RED 5 và Python 3.12
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$red = Join-Path $env:APPDATA 'npm\node_modules\node-red\red.js'
$flow = Join-Path $PSScriptRoot 'node-red\flows.json'
foreach ($file in @($python,$red,$flow,'node-red\.env')) {
    if (!(Test-Path -LiteralPath $file)) { throw "Missing $file" }
}
if (Get-NetTCPConnection -State Listen -LocalPort 1880,8000 -ErrorAction SilentlyContinue) {
    throw 'Port 1880 or 8000 is busy. Stop the previous instance first.'
}
if (!(Test-Path 'node-red/node_modules/nodemailer/package.json')) {
    npm ci --prefix node-red --ignore-scripts --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Cannot install Node-RED dependencies.' }
}
$logs = Join-Path $env:LOCALAPPDATA 'Garage19'
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$api = Start-Process -FilePath $python -ArgumentList '-m uvicorn ai.main:app --host 127.0.0.1 --port 8000' -WindowStyle Hidden -PassThru -RedirectStandardError "$logs\api.log"
try {
    Write-Host 'Dashboard: http://127.0.0.1:1880/ui/garage'
    node --env-file=node-red/.env $red --settings "$PSScriptRoot\node-red\settings.cjs" -D uiHost=127.0.0.1 $flow
} finally {
    if (!$api.HasExited) { Stop-Process -Id $api.Id }
}
