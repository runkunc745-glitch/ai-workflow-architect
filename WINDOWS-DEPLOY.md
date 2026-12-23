# Windows 11 本机部署说明

本分支在原项目基础上增加 Windows Docker Compose 启动文件，不修改原有 app.py、Dockerfile、requirements.txt 或前端文件。

## 首次部署
1. 安装 Docker Desktop for Windows，并启动 Docker Desktop。
2. 将本仓库的 windows-local-deploy 分支下载为 ZIP 并解压。
3. 双击“启动AI平台.bat”。
4. 首次运行会自动生成 .env 并用记事本打开。将自己的 DeepSeek API Key 填入 DEEPSEEK_API_KEY= 后面的等号右侧，保存并关闭记事本。
5. 再次双击“启动AI平台.bat”。Docker 会构建镜像并启动服务。
6. 浏览器访问 http://localhost:8000。

## 后续启动与停止
- 启动：双击“启动AI平台.bat”。
- 停止：双击“停止AI平台.bat”。

## 安全
- 真实密钥只保存在本机 .env 文件中，不要上传或发送给任何人。
- .env 已加入 .gitignore，不会作为正常 Git 提交内容。
- Dify Token 可暂时留空；当前版本没有启用未经验证的 Dify 写操作。
- 本地服务默认仅通过本机端口 8000 访问。外网访问需另行配置 Cloudflare Tunnel；请先确认本机功能正常。

## 费用与运行限制
Docker Desktop 个人使用需遵守 Docker 当前许可条款。DeepSeek API 是否产生费用取决于账户和 API 使用额度；本地运行本身不等于模型 API 免费。电脑关机、休眠或断网时，服务不可访问。
