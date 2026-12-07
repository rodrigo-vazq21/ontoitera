@echo off
rem Levanta una API de enriquecimiento FALSA para probar la pestana sin la real
rem (ni esperar 12 minutos). Ver django-app\enrichment\dev\mock_pipeline.py.
rem
rem Uso:  start-mock-api.bat                    jobs de 20 segundos
rem       start-mock-api.bat --duration 5       jobs de 5 segundos
rem       start-mock-api.bat --fail             los jobs terminan fallando
rem
rem Despues, en django-app\.env:
rem   ONTO_PIPELINE_URL=http://127.0.0.1:9000
rem   ONTO_PIPELINE_KEY=clave-simulada
rem y reiniciar Django. Para volver a la API real, restaurar esos dos valores.
setlocal

set "ROOT=%~dp0"
cd /d "%ROOT%django-app"

if exist .venv\Scripts\activate.bat call .venv\Scripts\activate.bat

python enrichment\dev\mock_pipeline.py %*

pause
endlocal
