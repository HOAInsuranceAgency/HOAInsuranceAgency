$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Join-Path $PSScriptRoot 'crm')
$createdOutputs = $false
$previousSentryToken = $env:SENTRY_AUTH_TOKEN
try {
  # Compilation only: no endpoints, credentials, deployment or service calls.
  if (!(Test-Path -LiteralPath amplify_outputs.json)) {
    Set-Content -LiteralPath amplify_outputs.json -Value '{}' -Encoding utf8
    $createdOutputs = $true
  }
  $env:SENTRY_AUTH_TOKEN = ''
  & node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit --pretty false
  if ($LASTEXITCODE -ne 0) { throw 'CRM type check failed' }
  & node node_modules/vitest/vitest.mjs run src/lib/commissionWorkspaceApi.test.ts src/components/CommissionMonthlyWorkspace.test.tsx src/test/commissionRun.test.ts src/features/commissions/connected --reporter=dot
  if ($LASTEXITCODE -ne 0) { throw 'Focused integration checks failed' }
  & node node_modules/vite/bin/vite.js build
  if ($LASTEXITCODE -ne 0) { throw 'CRM application build failed' }
  & node node_modules/vite/bin/vite.js build --config scripts/connected-commissions-preview/vite.config.ts
  if ($LASTEXITCODE -ne 0) { throw 'Isolated preview build failed' }
} finally {
  $env:SENTRY_AUTH_TOKEN = $previousSentryToken
  if ($createdOutputs) { Remove-Item -LiteralPath amplify_outputs.json }
  Pop-Location
}
