import os
import re
from io import BytesIO
from typing import Any
from urllib.parse import quote

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, Field

DEEPSEEK_API_KEY = os.getenv("DEEPSEEK_API_KEY", "")
DEEPSEEK_BASE_URL = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com").rstrip("/")
DEEPSEEK_MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
DIFY_BASE_URL = os.getenv("DIFY_BASE_URL", "https://cloud.dify.ai").rstrip("/")
DIFY_TOKEN = os.getenv("DIFY_PERSONAL_ACCESS_TOKEN", "")

app = FastAPI(title="AI Workflow Architect", version="0.2.0")
app.mount("/static", StaticFiles(directory="static"), name="static")

SYSTEM_PROMPT = """你是 AI Workflow Architect，专门帮助用户用自然语言检查、设计和管理 Dify Cloud 工作流。
当前版本必须遵守：
1. 先检查和解释，不得声称已经修改 Dify，除非真实管理工具调用成功并验证。
2. 不得猜测 Dify 未公开的管理 API、MCP endpoint 或权限。
3. 生产发布、覆盖、删除等重要操作必须先展示变更摘要并获得用户明确确认。
4. 绝不要求用户把 API Key 或 Personal Access Token 发在聊天里。
5. 当 Dify 管理连接尚未验证时，说明当前可做规划和模型对话，不能执行真实工作流写操作。
6. 当结果适合表格展示时，优先输出标准 Markdown 表格，方便用户导出 Excel。
用简洁中文回答，尽量减少用户需要操作的步骤。"""

class ChatRequest(BaseModel):
    messages: list[dict[str, Any]] = Field(default_factory=list)

class ExcelExportRequest(BaseModel):
    content: str = Field(min_length=1, max_length=200000)
    filename: str = Field(default="AI_Workflow_Architect_Result", max_length=80)

def split_markdown(content: str) -> tuple[list[tuple[list[str], list[list[str]]]], list[str]]:
    """Return the Markdown tables, and the text lines with a placeholder where each table was."""
    def cells(row: str) -> list[str]:
        row = re.sub(r"^\||(?<!\\)\|$", "", row.strip())
        return [part.strip().replace("\\|", "|") for part in re.split(r"(?<!\\)\|", row)]

    lines = content.splitlines()
    tables, text = [], []
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        next_line = lines[i + 1].strip() if i + 1 < len(lines) else ""
        if "|" not in line or not re.fullmatch(r"(?=.*\|)\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?", next_line):
            text.append(lines[i])
            i += 1
            continue
        headers = cells(line)
        rows = []
        i += 2
        while i < len(lines) and "|" in lines[i]:
            rows.append(cells(lines[i]))
            i += 1
        # Keep uneven rows: pad short ones and widen the header for long ones.
        width = max(len(row) for row in [headers, *rows])
        tables.append(([*headers, *[""] * (width - len(headers))], [[*row, *[""] * (width - len(row))] for row in rows]))
        text.append(f"（表格见工作表“结果{len(tables)}”）")
    return tables, text

def plain_text(value: str) -> str:
    value = ILLEGAL_CHARACTERS_RE.sub("", value)
    value = re.sub(r"<br\s*/?>", "\n", value)
    return re.sub(r"\*\*(.+?)\*\*", r"\1", value)

MARKDOWN_LINK = re.compile(r"\[([^\]]*)\]\((https?://[^\s)]+)\)")

def write_row(sheet, values: list[str]) -> None:
    values = [plain_text(value) for value in values]
    # A cell can hold one hyperlink: link it when it has exactly one URL, and keep every URL readable otherwise.
    links = []
    for i, value in enumerate(values):
        found = MARKDOWN_LINK.findall(value) or re.findall(r"()(https?://[A-Za-z0-9\-._~:/?#@!$&*+=%]+)", value)
        values[i] = MARKDOWN_LINK.sub(r"\1 \2", value)
        links.append(found[0][1] if len(found) == 1 else None)
    sheet.append(values)
    for cell, link in zip(sheet[sheet.max_row], links):
        if link:
            cell.hyperlink = link
            cell.style = "Hyperlink"
        # Model output is data: a leading "=" must never become a live formula.
        if cell.data_type == "f":
            cell.data_type = "s"

def add_text_sheet(workbook: Workbook, lines: list[str]) -> None:
    sheet = workbook.create_sheet(title="全文")
    sheet.column_dimensions["A"].width = 110
    for line in lines:
        if not line.strip() or re.fullmatch(r"\s*-{3,}\s*", line):
            continue
        heading = re.match(r"\s*#{1,6}\s+(.*)", line)
        value = heading.group(1) if heading else re.sub(r"^\s*>\s?", "", line)
        # Excel cells hold at most 32767 characters.
        for start in range(0, len(value), 32000):
            write_row(sheet, [value[start:start + 32000]])
            cell = sheet.cell(sheet.max_row, 1)
            cell.alignment = Alignment(vertical="top", wrap_text=True)
            if heading:
                cell.font = Font(bold=True, size=13)

@app.get("/")
async def home():
    return FileResponse("static/index.html")

@app.get("/health")
async def health():
    return {"status": "ok", "service": "ai-workflow-architect", "version": "0.2.0"}

@app.get("/api/status")
async def status():
    return {
        "service": "online",
        "deepseek_configured": bool(DEEPSEEK_API_KEY),
        "dify_token_configured": bool(DIFY_TOKEN),
        "dify_base_url": DIFY_BASE_URL,
        "dify_management_verified": False,
        "write_operations_enabled": False,
        "excel_export_enabled": True,
        "note": "Dify management API/MCP has not yet been verified for this workspace."
    }

@app.post("/api/chat")
async def chat(body: ChatRequest, request: Request):
    if not DEEPSEEK_API_KEY:
        raise HTTPException(status_code=503, detail="DeepSeek 尚未配置。请在 Railway 正式服务变量中设置 DEEPSEEK_API_KEY。")
    safe_messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    # Only plain text user/assistant turns are forwarded. Provider-specific hidden
    # thinking/signature blocks are never replayed across conversations.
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
        # Surface only the provider's status and sanitized error text; never log or return credentials.
        provider_message = ""
        try:
            payload = exc.response.json()
            error_obj = payload.get("error", payload)
            if isinstance(error_obj, dict):
                provider_message = str(error_obj.get("message", error_obj.get("msg", "")))[:400]
            else:
                provider_message = str(error_obj)[:400]
        except Exception:
            provider_message = exc.response.text[:400]
        detail = f"DeepSeek 返回 HTTP {exc.response.status_code}"
        if provider_message:
            detail += f"：{provider_message}"
        raise HTTPException(status_code=502, detail=detail) from exc
    except (httpx.RequestError, KeyError, IndexError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="模型服务暂时不可用，请稍后重试。") from exc

@app.post("/api/export/excel")
async def export_excel(body: ExcelExportRequest):
    tables, text_lines = split_markdown(body.content)
    if not body.content.strip():
        raise HTTPException(status_code=422, detail="没有可导出的内容。")

    workbook = Workbook()
    workbook.remove(workbook.active)
    for index, (headers, rows) in enumerate(tables, start=1):
        title = f"结果{index}"
        sheet = workbook.create_sheet(title=title[:31])
        write_row(sheet, headers)
        for row in rows:
            write_row(sheet, row)
        sheet.freeze_panes = "A2"
        sheet.auto_filter.ref = sheet.dimensions
        for cell in sheet[1]:
            cell.font = Font(bold=True, color="FFFFFF")
            cell.fill = PatternFill("solid", fgColor="2563EB")
            cell.alignment = Alignment(horizontal="center", vertical="center")
        for column_cells in sheet.columns:
            max_len = max((len(str(cell.value or "")) for cell in column_cells), default=10)
            sheet.column_dimensions[get_column_letter(column_cells[0].column)].width = min(max(max_len + 3, 12), 48)
        for row in sheet.iter_rows(min_row=2):
            for cell in row:
                cell.alignment = Alignment(vertical="top", wrap_text=True)

    add_text_sheet(workbook, text_lines)

    output = BytesIO()
    workbook.save(output)
    output.seek(0)
    filename = re.sub(r"[^A-Za-z0-9_\-\u4e00-\u9fff]", "_", body.filename).strip("_") or "AI_Result"
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        # HTTP headers are latin-1 only, so non-ASCII names go in filename* percent-encoded.
        headers={"Content-Disposition": f'attachment; filename="AI_Result.xlsx"; filename*=UTF-8\'\'{quote(filename)}.xlsx'}
    )

@app.get("/api/dify/connection")
async def dify_connection():
    if not DIFY_TOKEN:
        return JSONResponse(status_code=200, content={"connected": False, "message": "Dify Token 尚未配置到正式 Railway 服务环境变量。"})
    return {
        "connected": False,
        "message": "Token 已配置，但工作流管理接口尚未完成真实权限验证；为保护现有应用，写操作仍关闭。"
    }
