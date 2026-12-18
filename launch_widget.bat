@echo off
cd /d "%~dp0"

where python >nul 2>&1
if errorlevel 1 (
  echo Python was not found on PATH. Install Python and reopen this window.
  pause
  exit /b 1
)

python -c "import tkinter; from PIL import ImageGrab, Image" >nul 2>&1
if errorlevel 1 (
  echo Installing the screen widget's Python packages for:
  python --version
  python -m pip install -r requirements.txt
  if errorlevel 1 (
    echo.
    echo Package installation failed. See the error above.
    pause
    exit /b 1
  )
)

echo Starting the screen companion helper with:
python --version
echo Keep this window open. Press Ctrl+C here to stop the helper.
python "%~dp0screen_widget.py"
if errorlevel 1 (
  echo.
  echo The screen companion helper exited with an error.
  pause
)
