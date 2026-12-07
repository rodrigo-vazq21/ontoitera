@echo off
rem Corre la suite de tests del backend.
rem
rem Django crea una base aparte (test_<DB_NAME>) y la borra al terminar, y la suite
rem corre contra un arbol de ontologias temporal y sin el gateway Java, asi que
rem esto no toca los datos de desarrollo ni los repositorios git de ontologias.
rem No hace falta tener el gateway levantado.
rem
rem El entorno virtual lo crea install-deps.bat.
rem
rem Uso:  run-tests.bat                       corre todo
rem       run-tests.bat versioning            corre una app
rem       run-tests.bat versioning.tests.EditingLockTests   corre una clase
rem       run-tests.bat --verbosity 2         pasa flags al test runner
rem
rem Los caminos de auditoria y calidad loguean sus fallos y siguen; en la suite
rem esos tracebacks se silencian. Para verlos:  set ONTOITERA_TEST_LOGS=1
setlocal

cd /d "%~dp0"

rem PostgreSQL tiene que estar arriba: sin base no hay donde crear la de test, y
rem el error que tira Django varios segundos despues es poco claro.
pg_isready -q
if errorlevel 1 (
	echo.
	echo ERROR: PostgreSQL no responde en localhost:5432.
	echo Revisa que el servicio postgresql este corriendo.
	echo.
	pause
	exit /b 1
)

if exist .venv\Scripts\activate.bat call .venv\Scripts\activate.bat

rem --noinput: si una corrida anterior se corto por la mitad, la base test_<DB_NAME>
rem queda dada y Django pregunta si borrarla. Como este .bat no tiene con quien
rem hablar, sin esto la respuesta seria un EOFError en vez de correr los tests.
rem Solo borra la base de test, nunca la de desarrollo.
python manage.py test --noinput %*
rem Se guarda antes del echo/pause, que pisan el ERRORLEVEL. Propagarlo permite
rem encadenar este .bat desde otro script y que un fallo se note.
set "EXIT_CODE=%ERRORLEVEL%"

echo.
pause
endlocal & exit /b %EXIT_CODE%
