@echo off
setlocal

set "ROOT=%~dp0"
set "JAVA_GATEWAY_DIR=%ROOT%java-gateway"
set "DJANGO_DIR=%ROOT%django-app"
set "FRONTEND_DIR=%ROOT%frontend"

rem PostgreSQL tiene que estar arriba antes que Django, si no el backend
rem muere con un error de conexion poco claro varios segundos despues.
pg_isready -q
if errorlevel 1 (
	echo.
	echo ERROR: PostgreSQL no responde en localhost:5432.
	echo Revisa que el servicio postgresql este corriendo.
	echo.
	pause
	exit /b 1
)

rem Java gateway
rem
rem Antes de arrancar se comprueba que el puerto este libre. En Windows la muerte
rem de un proceso no se propaga a sus hijos, asi que un gateway de una sesion
rem anterior puede haber quedado escuchando. Eso rompe de dos formas distintas, y
rem la segunda es la peliaguda:
rem
rem   1. La JVM nueva muere con BindException y un stack trace de py4j.
rem   2. Si el arranque nuevo no se intenta, Django le habla al gateway viejo,
rem      que tiene las clases de antes de recompilar. El sintoma es un
rem      "Method ... does not exist" que parece un bug del codigo Python.
for /f "tokens=5" %%p in ('netstat -ano -p TCP ^| findstr /c:"LISTENING" ^| findstr /c:":25333"') do set "GATEWAY_PID=%%p"

if defined GATEWAY_PID (
	echo.
	echo AVISO: ya hay un proceso escuchando en el puerto 25333 ^(PID %GATEWAY_PID%^).
	echo.
	echo   Si es un gateway de una sesion anterior, tiene las clases de antes de
	echo   recompilar y Django va a fallar con "Method ... does not exist".
	echo.
	echo   Para bajarlo, desde una consola COMO ADMINISTRADOR:
	echo       taskkill /PID %GATEWAY_PID% /F
	echo.
	echo   El gateway no se inicia. Django y el frontend arrancan igual, por si
	echo   el que esta corriendo es el que queres usar.
	echo.
	pause
) else (
	rem El gateway corre DENTRO de la JVM de Maven (exec:java), no en una forkeada
	rem aparte. Una JVM forkeada es un proceso del que nadie se hace cargo: al
	rem cerrar la consola quedaba viva escuchando en el puerto.
	rem
	rem Como corre ahi, el heap se le fija a esa misma JVM con MAVEN_OPTS:
	rem
	rem   -Xmx4g  Sin esto la JVM usa su default, que es 1/4 de la RAM fisica, y
	rem           el techo termina dependiendo de en que maquina se corra.
	rem           Es un techo, no una reserva.
	rem   ExitOnOutOfMemoryError  Que termine si se queda sin memoria, en vez de
	rem           seguir tirando NullPointerExceptions.
	rem   Los tres de G1  Para que devuelva memoria al sistema. Sin ellos el heap
	rem           crece hasta el techo y no baja: medido con go-basic cargada, el
	rem           proceso ocupaba 2,2 GB con 240 MB realmente retenidos.
	set "MAVEN_OPTS=-Xmx4g -XX:+ExitOnOutOfMemoryError -XX:G1PeriodicGCInterval=300000 -XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=30"
	rem No hace falta repetir el set adentro: la consola nueva hereda el entorno.
	start "java-gateway" cmd /k "cd /d ""%JAVA_GATEWAY_DIR%"" && echo Iniciando Java gateway... && mvnw.cmd clean compile && mvnw.cmd exec:java"
)

rem Django (usar primero el entorno vigente de Python 3.14)
start "django-backend" cmd /k "cd /d ""%DJANGO_DIR%"" && echo Iniciando backend Django... && if exist .venv-py314\Scripts\activate.bat (call .venv-py314\Scripts\activate.bat) else (call .venv\Scripts\activate.bat) && if exist requirements.txt pip install -r requirements.txt && python manage.py migrate && python manage.py runserver"

rem Frontend
start "frontend" cmd /k "cd /d ""%FRONTEND_DIR%"" && echo Iniciando frontend Vite... && (if not exist node_modules call npm install) && call npm run dev"

echo Todos los procesos se han solicitado.
endlocal
