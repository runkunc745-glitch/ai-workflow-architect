@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title AI Workflow Architect - Local Launcher

echo ==========================================
echo       AI Workflow Architect 启动程序
echo ==========================================
echo.

where docker >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Docker。
  echo 请先安装并启动 Docker Desktop。
  echo.
  pause
  exit /b 1
)

docker info >nul 2>nul
if errorlevel 1 (
  echo [错误] Docker Desktop 尚未启动或仍在加载。
  echo 请打开 Docker Desktop，等待显示 Engine running 后重试。
  echo.
  pause
  exit /b 1
)

if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo 已创建 .env 配置文件。
  echo 请先用记事本打开 .env，填入 DeepSeek API Key。
  echo 保存后重新双击本启动文件。
  echo.
  notepad ".env"
  pause
  exit /b 0
)

echo 正在构建并启动平台，请稍候...
docker compose up -d --build
if errorlevel 1 (
  echo.
  echo [错误] 启动失败。请把此窗口截图发给助手。
  pause
  exit /b 1
)

echo.
echo 平台启动完成。正在打开浏览器...
start "" "http://localhost:8000"
echo.
echo 本机访问地址：http://localhost:8000
echo 停止平台请双击：停止AI平台.bat
echo.
pause
