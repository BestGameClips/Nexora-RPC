@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title NEXORA RPC - Build

echo.
echo  ===============================================
echo   NEXORA RPC - Compilation de NexoraRPC.exe
echo  ===============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERREUR] Node.js est introuvable.
  echo Installez Node.js 22 LTS x64 : https://nodejs.org
  goto :fail
)

for /f "delims=" %%v in ('node -p "process.versions.node"') do set NODE_VER=%%v
for /f "delims=" %%a in ('node -p "process.arch"') do set NODE_ARCH=%%a
echo Node.js %NODE_VER% (%NODE_ARCH%)
if /i not "%NODE_ARCH%"=="x64" (
  echo [ERREUR] Node.js x64 requis pour produire un .exe Windows x64.
  goto :fail
)

echo.
echo [1/3] Installation des dependances...
call npm install --no-audit --no-fund
if errorlevel 1 goto :fail

echo.
echo [2/3] Tests unitaires...
call npm test
if errorlevel 1 goto :fail

echo.
echo [3/3] Compilation...
call node scripts\build.js
if errorlevel 1 goto :fail

echo.
echo  Termine : dist\NexoraRPC.exe
echo  (config.yml est cree au premier lancement par l'assistant)
echo.
pause
exit /b 0

:fail
echo.
echo  La compilation a echoue. Lisez le message ci-dessus.
echo.
pause
exit /b 1
