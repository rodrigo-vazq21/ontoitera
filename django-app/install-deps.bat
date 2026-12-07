@echo off
rem Crea el entorno virtual .venv si no existe e instala requirements.txt dentro.
rem Es idempotente: se puede correr cada vez que cambian las dependencias.
rem
rem Uso:  install-deps.bat
setlocal

cd /d "%~dp0"

if not exist .venv\Scripts\activate.bat (
	echo Creando entorno virtual en .venv...
	python -m venv .venv
	if errorlevel 1 (
		echo.
		echo ERROR: no se pudo crear el entorno virtual.
		echo Revisa que python este en el PATH.
		echo.
		pause
		exit /b 1
	)
)

rem Sin activar, pip instalaria en el python del sistema y el venv quedaria vacio.
call .venv\Scripts\activate.bat

echo Instalando dependencias...
pip install -r requirements.txt
if errorlevel 1 (
	echo.
	echo ERROR: fallo la instalacion de dependencias.
	echo.
	pause
	exit /b 1
)

echo.
echo Dependencias instaladas en .venv
echo.
pause
endlocal
