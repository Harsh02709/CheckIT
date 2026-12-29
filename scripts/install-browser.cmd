@echo off
setlocal DisableDelayedExpansion
echo Downloading Chromium for CheckIT. An internet connection is required.
"%~dp0node.exe" "%~dp0runners\node_modules\playwright\cli.js" install chromium
if errorlevel 1 (
  echo Installation failed. Check the error above and try again.
  pause
  exit /b 1
)
echo Chromium is ready. Open checkit.exe to compare websites.
pause
exit /b 0
