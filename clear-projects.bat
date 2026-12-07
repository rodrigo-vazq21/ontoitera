@echo off
rem Borra todos los proyectos, sus ontologias y todo lo que cuelga de ellos,
rem conservando los usuarios y el catalogo de roles. La logica real esta en el
rem management command clear_projects, asi las rutas y las credenciales salen
rem del mismo .env que usa Django y no se duplican aca.
rem
rem A diferencia de reset-db.bat, la base no se borra: los usuarios registrados
rem siguen pudiendo entrar.
rem
rem Uso:  clear-projects.bat          pide confirmacion
rem       clear-projects.bat --yes    sin confirmacion
setlocal

set "ROOT=%~dp0"
cd /d "%ROOT%django-app"

if exist .venv\Scripts\activate.bat call .venv\Scripts\activate.bat

python manage.py clear_projects %*

echo.
pause
endlocal
