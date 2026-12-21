@echo off
setlocal
pushd "%~dp0..\.." || exit /b 1
echo Checking the local duplicate review server...
node -e "fetch('http://127.0.0.1:8796/').then(async r => process.exit(r.ok && (await r.text()).includes('Duplicate review') ? 0 : 1)).catch(() => process.exit(1))"
if not errorlevel 1 (
  echo Already running at http://127.0.0.1:8796/
  pause
  popd
  exit /b 0
)
echo Use fictional test data only. Leave this window open while testing.
call npm.cmd run duplicates:local
if errorlevel 1 pause
popd
