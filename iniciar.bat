@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo Instale o Node.js 20 ou mais novo: https://nodejs.org & pause & exit /b 1)
rem Instala as dependencias na primeira vez e sempre que o package.json mudar (funcao nova).
node -e "const f=require('fs');const t=p=>{try{return f.statSync(p).mtimeMs}catch{return 0}};process.exit(t('package.json')>t('node_modules/.package-lock.json')?1:0)" || (
  echo Instalando dependencias, so quando mudam...
  call npm install --no-audit --no-fund || (pause & exit /b 1)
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
