@echo off
setlocal
pushd "%~dp0..\.." || exit /b 1
if not exist "..\..\private-crm.local\accounts.dpapi" (
  echo The protected CRM snapshot was not found.
  pause
  popd
  exit /b 1
)
node -e "fetch('http://127.0.0.1:8816/').then(async r => process.exit(r.ok && (await r.text()).includes('private-crm') ? 0 : 1)).catch(() => process.exit(1))"
if errorlevel 1 (
  echo Starting the private local CRM. This can take a minute.
  pwsh.exe -NoProfile -NonInteractive -Command "Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @('--import','tsx','scripts/duplicate-preview/server.ts','--snapshot') -WindowStyle Hidden -WorkingDirectory (Get-Location).Path"
)
node -e "const fs=require('node:fs'); (async()=>{for(let i=0;i<90;i++){try{const r=await fetch('http://127.0.0.1:8816/'); if(r.ok && (await r.text()).includes('private-crm') && fs.existsSync('../../private-crm.local/Open CRM.html'))return;}catch{} await new Promise(resolve=>setTimeout(resolve,1000));} process.exitCode=1})()"
if errorlevel 1 (
  echo Could not open the local server. Check Node, Windows user and dependency availability.
  pause
  popd
  exit /b 1
)
pwsh.exe -NoProfile -NonInteractive -Command "Invoke-Item -LiteralPath '..\..\private-crm.local\Open CRM.html'"
popd
