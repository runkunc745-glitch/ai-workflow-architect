@echo off
chcp 65001 >nul
cd /d "%~dp0"
title AI Workflow Architect - Stop
docker compose stop
echo.
echo AI Workflow Architect 已停止。数据和配置文件仍保留。
pause
