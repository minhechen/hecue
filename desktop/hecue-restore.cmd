@echo off
setlocal DisableDelayedExpansion
set "ELECTRON_NO_ATTACH_CONSOLE=1"
set "fixture="
if "%~2"=="--hecue-smoke" set "fixture=--hecue-smoke"
if "%~1"=="claude" "%~dp0Hecue.exe" --hecue-restore=claude %fixture%
if "%~1"=="cursor" "%~dp0Hecue.exe" --hecue-restore=cursor %fixture%
