@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1 || (echo Please install Node.js 22.12+ first. & pause & exit /b 1)
if not exist node_modules\.bin\vite.cmd (
  call npm ci
  if errorlevel 1 (pause & exit /b 1)
)
call npm start
if errorlevel 1 pause
