@echo off
cd /d "%~dp0"

py -3 -c "import tkinter; from PIL import ImageGrab, Image" >nul 2>&1
if errorlevel 1 (
  echo Installing the screen widget's Python packages...
  py -3 -m pip install -r requirements.txt
  if errorlevel 1 (
    echo.
    echo Setup failed. Install Python 3 and try again.
    pause
    exit /b 1
  )
)

echo Starting the background screen companion helper...
start "" /B pyw -3 "%~dp0screen_widget.py"
echo The helper is running without a separate widget window.
echo Use Ctrl+O on the Mono Chat page to open or close the in-page panel.
