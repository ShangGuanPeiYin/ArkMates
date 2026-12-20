@echo off
setlocal
cd /d "%~dp0.."
if not exist out\metrics mkdir out\metrics
set "TEMP=%CD%\out"
set "TMP=%TEMP%"
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
if not defined VS exit /b 1
call "%VS%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 -no_logo || exit /b
cl /nologo /std:c++20 /W4 /EHsc /O2 /MT /utf-8 /DUNICODE /D_UNICODE /Foout\metrics\pdh.obj native\pdh.cpp /Feout\metrics\ArkProbe.exe /link pdh.lib
