@echo off
setlocal
cd /d "%~dp0.."
if not "%ARK_TRIAL%"=="trial" set "ARK_TRIAL=native"
if not exist out\%ARK_TRIAL% mkdir out\%ARK_TRIAL%
set "TEMP=%CD%\out"
set "TMP=%TEMP%"
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VS=%%i"
if not defined VS exit /b 1
call "%VS%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 -no_logo || exit /b
node native\bundle.cjs || exit /b
for %%s in (poseVS outputVS) do fxc /nologo /T vs_5_0 /E %%s /Fo out\%%s.bin native\pet.hlsl || exit /b
fxc /nologo /T ps_5_0 /E samplePS /Fo out\samplePS.bin native\pet.hlsl || exit /b
rc /nologo /fo out\native.res native\app.rc || exit /b
cl /nologo /EHsc /std:c++20 /W4 /O2 /MT /utf-8 /DUNICODE /D_UNICODE /Foout\main.obj native\main.cpp out\native.res /Feout\%ARK_TRIAL%\ArkMatesNative.exe /link /subsystem:windows chakrart.lib user32.lib gdi32.lib comdlg32.lib shell32.lib ole32.lib windowscodecs.lib d3d11.lib dxgi.lib dcomp.lib dwmapi.lib psapi.lib
