@echo off
rem Double-click entry point: connects the local Napier sandbox to the
rem deployed Worker (server check/start, tunnel, secrets, live verify).
rem Set the secret once if prompted: it is stored only as Worker secrets.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0connect-local-sandbox.ps1" %*
pause
