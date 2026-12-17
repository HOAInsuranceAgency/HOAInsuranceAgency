param(
  [switch]$NoBrowser,
  [ValidateSet('december','reference','late','eligibility','matching','followup','linking','processing','checks','months','historical')]
  [string]$Scenario
)
$ErrorActionPreference = 'Stop'
$previewRoot = $PSScriptRoot
$crmPath = Join-Path $previewRoot 'crm'
$vitePath = Join-Path $crmPath 'node_modules/vite/bin/vite.js'
if (-not (Test-Path -LiteralPath $vitePath)) { throw 'The local CRM dependencies are missing.' }
$previewUrl = 'http://127.0.0.1:8925/'
try { $response = Invoke-WebRequest -Uri $previewUrl -UseBasicParsing -TimeoutSec 2 } catch { $response = $null }
if ($response) {
  if (-not $response.Content.Contains('HOA · Connected commission preview')) { throw 'Port 8925 belongs to another application. Nothing was stopped.' }
} else {
  $configPath = 'scripts/connected-commissions-preview/vite.config.ts'
  Push-Location -LiteralPath $crmPath
  try {
    & node $vitePath build --config $configPath --configLoader runner
    if ($LASTEXITCODE -ne 0) { throw 'Local preview build failed.' }
    $logDir = Join-Path $previewRoot 'evidence'
    if (-not (Test-Path -LiteralPath $logDir -PathType Container)) {
      New-Item -ItemType Directory -Path $logDir | Out-Null
    }
    $nodePath = (Get-Command node).Source
    $quotedVitePath = '"' + $vitePath + '"'
    Start-Process -FilePath $nodePath -ArgumentList @($quotedVitePath,'preview','--config',$configPath,'--configLoader','runner','--host','127.0.0.1','--port','8925','--strictPort') -WorkingDirectory $crmPath -WindowStyle Hidden -RedirectStandardOutput (Join-Path $previewRoot 'evidence/preview-server.log') -RedirectStandardError (Join-Path $previewRoot 'evidence/preview-server-error.log') | Out-Null
  } finally { Pop-Location }
}
if ($Scenario) { $previewUrl += 'api.html?scenario=' + $Scenario }
Write-Output $previewUrl
if (-not $NoBrowser) { Start-Process $previewUrl }
