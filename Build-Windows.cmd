@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul || (
  echo Install Node.js 24 x64 from https://nodejs.org/ before building ARISE.
  pause
  exit /b 1
)
node -e "if(process.platform!=='win32'||process.arch!=='x64'||parseInt(process.versions.node)<24) process.exit(1)" || goto :fail
call npm ci --no-fund --no-audit || goto :fail
call npm test || goto :fail
call npm run smoke || goto :fail
call npm run dist || goto :fail
start "" explorer "%CD%\dist"
exit /b 0
:fail
echo ARISE build stopped. See the error above. Check Windows x64, Node.js 24 and network access.
pause
exit /b 1
