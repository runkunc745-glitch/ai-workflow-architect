# AI Workflow Architect

A small cloud-hosted conversational workspace for managing Dify Cloud workflows.

## Current MVP scope
- Chat UI served by FastAPI.
- DeepSeek-compatible chat endpoint.
- Explicit configuration status for Dify credentials and model credentials.
- Safe-by-default workflow operations: inspection/planning first; production publishing is gated behind an explicit approval step.
- No secrets are committed to Git.

## Required Railway variables
- `DEEPSEEK_API_KEY`: DeepSeek API key.
- `DEEPSEEK_BASE_URL`: optional, defaults to `https://api.deepseek.com`.
- `DEEPSEEK_MODEL`: optional, defaults to `deepseek-chat`.
- `DIFY_BASE_URL`: optional, defaults to `https://cloud.dify.ai`.
- `DIFY_PERSONAL_ACCESS_TOKEN`: Dify Personal Access Token. Store only in Railway Variables, never in Git or chat.
- `APP_SECRET`: long random value used to protect app-side sessions.

## Important
The Dify Personal Access Token shown in the user's screenshot was masked and is not available to this application. The Dify management API/MCP surface must be verified against the user's Dify Cloud workspace and token permissions before enabling write operations. This MVP deliberately does not guess undocumented endpoints or modify/publish existing apps.

## Run locally
```bash
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000
```
