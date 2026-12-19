@echo off
setlocal
cd /d "%~dp0"
python build.py
if errorlevel 1 exit /b %errorlevel%
echo Build finished. See dist\ZoteroPlugin_0122.xpi
endlocal
