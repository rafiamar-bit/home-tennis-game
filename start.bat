@echo off
REM File: tennis/start.bat - starts a local server and opens the game in Chrome
cd /d "%~dp0"
where python >nul 2>nul && (start "" http://localhost:8000/index.html & python -m http.server 8000 & goto :eof)
where npx >nul 2>nul && (start "" http://localhost:8000/index.html & npx --yes http-server -p 8000 & goto :eof)
echo Python or Node.js not found. Open index.html directly in Chrome.
start "" index.html
pause
