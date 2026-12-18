@echo off
cd /d "%~dp0"
where py >nul 2>&1
if errorlevel 1 goto python
start "" "http://127.0.0.1:8765"
py -3 app.py
goto end
:python
start "" "http://127.0.0.1:8765"
python app.py
:end
if errorlevel 1 pause
