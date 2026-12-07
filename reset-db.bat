@echo off
rem Borra la base de datos y los repositorios git de ontologias, y los vuelve a
rem crear vacios. La logica real esta en el management command reset_db, asi
rem las credenciales salen del mismo .env que usa Django y no se duplican aca.
rem
rem Uso:  reset-db.bat          pide confirmacion
rem       reset-db.bat --yes    sin confirmacion
setlocal

set "ROOT=%~dp0"
cd /d "%ROOT%django-app"

if exist .venv\Scripts\activate.bat call .venv\Scripts\activate.bat

python manage.py reset_db --with-test-data %*

echo.
pause
endlocal
