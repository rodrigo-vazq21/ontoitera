@echo off
rem Carga los datos de prueba en la base actual. No borra nada: los comandos de
rem siembra son idempotentes, asi que se puede correr las veces que haga falta.
rem
rem Para agregar un comando nuevo, sumarlo a SEED_COMMANDS en
rem django-app/core/management/commands/seed_test_data.py. Este script no cambia.
rem
rem Uso:  seed-test-data.bat                       corre todos
rem       seed-test-data.bat --only create_test_users   corre uno solo
setlocal

set "ROOT=%~dp0"
cd /d "%ROOT%django-app"

if exist .venv\Scripts\activate.bat call .venv\Scripts\activate.bat

python manage.py seed_test_data %*

echo.
pause
endlocal
