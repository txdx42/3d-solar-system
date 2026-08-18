@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 三维太阳系 · Solar System
echo.
echo  正在启动本地服务器并打开浏览器...
echo.

where py >nul 2>&1 && (
  py -3 server.py
  goto :after
)
where python >nul 2>&1 && (
  python server.py
  goto :after
)
where python3 >nul 2>&1 && (
  python3 server.py
  goto :after
)

echo  [提示] 未找到 Python，改为直接打开网页文件...
start "" "%~dp0index.html"
pause
exit /b 0

:after
if errorlevel 1 (
  echo.
  echo  [错误] 服务器启动失败。
  echo  备用：双击 index.html 直接打开。
  pause
)
