@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Instale o Node.js 20 ou mais novo: https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Instalando dependencias, so na primeira vez...
  call npm install || (pause & exit /b 1)
)
:loop
node src\index.js
if errorlevel 1 (
  echo.
  echo O bot parou. Feche esta janela ou aperte uma tecla para reiniciar.
  pause >nul
  goto loop
)
pause
