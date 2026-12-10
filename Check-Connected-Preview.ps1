$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath (Join-Path $PSScriptRoot 'crm')
try {
  & node node_modules/typescript/bin/tsc -p scripts/connected-commissions-preview/tsconfig.json --noEmit
  if ($LASTEXITCODE -ne 0) { throw 'Type check failed' }
  & node node_modules/vitest/vitest.mjs run src/features/commissions/connected --reporter=verbose
  if ($LASTEXITCODE -ne 0) { throw 'Focused checks failed' }
  & node node_modules/vite/bin/vite.js build --config scripts/connected-commissions-preview/vite.config.ts --configLoader runner
  if ($LASTEXITCODE -ne 0) { throw 'Preview build failed' }
} finally { Pop-Location }
