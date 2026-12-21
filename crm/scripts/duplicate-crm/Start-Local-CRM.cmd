@echo off
setlocal
pushd "%~dp0..\.." || exit /b 1
node -e "fetch('http://127.0.0.1:8806/leads').then(async r => process.exit(r.ok && (await r.text()).includes('Local CRM') ? 0 : 1)).catch(() => process.exit(1))"
if not errorlevel 1 (
  echo The local CRM is already running at http://127.0.0.1:8806/leads
  pause
  popd
  exit /b 0
)
echo Use fictional data only. Leave this window open while testing.
echo When the CRM is ready, open http://127.0.0.1:8806/leads
call npm.cmd run duplicates:crm
if errorlevel 1 pause
popd
