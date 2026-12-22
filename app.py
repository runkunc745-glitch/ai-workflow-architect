import os
import secrets
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

APP_SECRET = os.getenv("APP_SECRET", "")
DEEPSEEK_API_KEY = os.getenv("DEEPSEEK_API_KEY", "")
DEEPSEEK_BASE_URL = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com").rstrip("/")
DEEPSEEK_MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
DIFY_BASE_URL = os.getenv("DIFY_BASE_URL", "https://cloud.dify.ai").rstrip("/")
DIFY_TOKEN = os.getenv("DIFY_PERSONAL_ACCESS_TOKEN", "")

app = FastAPI(title="AI Workflow Architect", version="0.1.0")
app.mount("/static", StaticFiles(directory="static"), name="static")

SYSTEM_PROMPT = """你是 AI Workflow Architect，专门帮助用户用自然语言检查、设计和管理 Dify Cloud 工作流。
当前版本必须遵守：
1. 先检查和解释，不得声称已经修改 Dify，除非真实管理工具调用成功并验证。
2. 不得猜测 Dify 未公开的管理 API、MCP endpoint 或权限。
3. 生产发布、覆盖、删除等重要操作必须先展示变更摘要并获得用户明确确认。
4. 绝不要求用户把 API Key 或 Personal Access Token 发在聊天里。
5. 当 Dify 管理连接尚未验证时，说明当前可做规划和模型对话，不能执行真实工作流写操作。
用简洁中文回答，尽量减少用户需要操作的步骤。"""

class ChatRequest(BaseModel):
    messages: list[dict[str, Any]] = Field(default_factory=list)

@app.get("/")
async def home():
    return FileResponse("static/index.html")

@app.get("/health")
async def health():
    return {"status": "ok", "service": "ai-workflow-architect", "version": "0.1.0"}

@app.get("/api/status")
async def status():
    return {
        "service": "online",
        "deepseek_configured": bool(DEEPSEEK_API_KEY),
        "dify_token_configured": bool(DIFY_TOKEN),
        "dify_base_url": DIFY_BASE_URL,
        "dify_management_verified": False,
        "write_operations_enabled": False,
        "note": "Dify management API/MCP has not yet been verified for this workspace."
    }

@app.post("/api/chat")
async def chat(body: ChatRequest, request: Request):
    if not DEEPSEEK_API_KEY:
        raise HTTPException(status_code=503, detail="DeepSeek 尚未配置。请在 Railway 服务变量中设置 DEEPSEEK_API_KEY。")
    safe_messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    for item in body.messages[-30:]:
        role = item.get("role")
        content = item.get("content")
        if role in ("user", "assistant") and isinstance(content, str):
            safe_messages.append({"role": role, "content": content[:12000]})
    try:
        async with httpx.AsyncClient(timeout=90) as client:
            response = await client.post(
                f"{DEEPSEEK_BASE_URL}/chat/completions",
                headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}", "Content-Type": "application/json"},
                json={"model": DEEPSEEK_MODEL, "messages": safe_messages, "temperature": 0.2, "stream": False},
            )
            response.raise_for_status()
            data = response.json()
            answer = data["choices"][0]["message"]["content"]
            return {"reply": answer, "model": DEEPSEEK_MODEL}
    except httpx.HTTPStatusError as exc:
        detail = "DeepSeek API 请求失败，请检查 API Key、模型名称和额度。"
        raise HTTPException(status_code=502, detail=detail) from exc
    except (httpx.RequestError, KeyError, IndexError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="模型服务暂时不可用，请稍后重试。") from exc

@app.get("/api/dify/connection")
async def dify_connection():
    if not DIFY_TOKEN:
        return JSONResponse(status_code=200, content={"connected": False, "message": "Dify Token 尚未配置到安全的 Railway 环境变量。"})
    return {
        "connected": False,
        "message": "Token 已配置，但工作流管理接口尚未完成真实权限验证；为保护现有应用，写操作仍关闭。"
    }
