@echo off
title Theatre Scripter
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0servidor-windows.ps1"
if errorlevel 1 pause
