# Outlook Manager

基于 FastAPI、SQLAlchemy、MySQL 和 Microsoft Graph API 的 Outlook 邮件管理系统。项目提供用户端与管理员端 Web 界面，支持多用户、多邮箱账户、邮件查看、附件下载、标签管理、已读状态和后台管理。

## 功能概览

- 用户注册、登录与 JWT 身份认证
- 多个 Outlook 邮箱账户管理
- Microsoft Graph 邮件读取与附件下载
- 收件箱、垃圾邮件和聚合视图
- 邮件搜索、分页、已读状态与缓存
- 邮箱标签和预设标签管理
- 邮箱账户批量导入
- 管理员初始化、登录、用户管理和系统统计
- 自带 Web 前端、管理后台和 Swagger API 文档

## 技术栈

- Python 3.10/3.11
- FastAPI + Uvicorn
- SQLAlchemy + PyMySQL
- MySQL 8.0+
- Microsoft Graph API + OAuth 2.0
- 原生 HTML、CSS 和 JavaScript

## 项目结构

```text
OutlookManager/
├── app/
│   ├── account_service.py   # 邮箱账户服务
│   ├── admin_routes.py      # 管理后台 API
│   ├── admin_service.py     # 管理后台业务逻辑
│   ├── auth.py              # Microsoft OAuth 令牌获取与缓存
│   ├── auth_service.py      # 用户认证与 JWT
│   ├── cache.py             # 邮件缓存
│   ├── config.py            # 环境变量与应用配置
│   ├── database.py          # 数据库连接和初始化
│   ├── email_service.py     # Microsoft Graph 邮件服务
│   ├── email_utils.py       # 邮件解析工具
│   ├── models.py            # SQLAlchemy 与 Pydantic 模型
│   └── routes.py            # 主应用与用户 API
├── static/
│   ├── css/                 # 页面样式
│   ├── js/                  # 前端逻辑
│   ├── admin.html           # 管理后台
│   └── index.html           # 用户端页面
├── .env.example             # 环境变量模板，不含真实凭据
├── .gitignore
├── main.py                  # 应用入口
└── requirements.txt
```

## 为什么仓库中没有 `.env`

`.env` 会保存数据库密码和 JWT 签名密钥，不能提交到公开仓库。仓库只提供不含真实值的 `.env.example`，每个部署者需要在自己的服务器上创建 `.env`。

这是预期行为，不会影响部署。没有 `.env` 时，应用会因为缺少 `JWT_SECRET_KEY` 而拒绝启动；数据库密码为空时通常也无法连接 MySQL。

部署时执行：

```bash
cp .env.example .env
```

Windows PowerShell：

```powershell
Copy-Item .env.example .env
```

然后只修改本地 `.env`，不要把它加入 Git。

## 环境变量

| 变量 | 必需 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `DATABASE_DRIVER` | 否 | `mysql+pymysql` | SQLAlchemy 数据库驱动 |
| `DATABASE_USERNAME` | 是 | `OutlookManager` | MySQL 用户名 |
| `DATABASE_PASSWORD` | 是 | 空 | MySQL 密码 |
| `DATABASE_HOST` | 否 | `localhost` | MySQL 主机名或地址 |
| `DATABASE_PORT` | 否 | `3306` | MySQL 端口 |
| `DATABASE_NAME` | 否 | `OutlookManager` | 数据库名称，建议保持默认值 |
| `JWT_SECRET_KEY` | 是 | 无 | JWT 签名密钥，必须使用随机长字符串 |

推荐的 `.env` 内容：

```dotenv
DATABASE_DRIVER=mysql+pymysql
DATABASE_USERNAME=OutlookManager
DATABASE_PASSWORD=replace_with_a_strong_database_password
DATABASE_HOST=localhost
DATABASE_PORT=3306
DATABASE_NAME=OutlookManager
JWT_SECRET_KEY=replace_with_a_long_random_secret
```

生成随机 JWT 密钥：

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

每个部署环境都应使用不同的密钥。修改 `JWT_SECRET_KEY` 会使已经签发的登录令牌失效。

## 前置条件

部署前需要准备：

1. Python 3.10 或 3.11
2. MySQL 8.0 或兼容版本
3. 可访问 `login.microsoftonline.com` 和 `graph.microsoft.com` 的网络
4. Microsoft OAuth 应用的 Client ID
5. 带有 `Mail.Read offline_access` 授权范围的 Refresh Token

Microsoft OAuth 应用需要支持个人 Microsoft 账户。邮箱凭据通过用户端或管理员端录入，不应写入源码、`.env.example`、Issue 或日志。

## 本地快速启动

### 1. 克隆项目

```bash
git clone https://github.com/ZhangQi0405/OutlookManager.git
cd OutlookManager
```

### 2. 创建 Python 虚拟环境

Windows PowerShell：

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
```

Linux/macOS：

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
```

### 3. 初始化 MySQL

使用 MySQL 管理员账户执行以下 SQL，并替换示例密码：

```sql
CREATE DATABASE IF NOT EXISTS `OutlookManager`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'OutlookManager'@'localhost'
  IDENTIFIED BY 'replace_with_a_strong_database_password';

GRANT ALL PRIVILEGES ON `OutlookManager`.*
  TO 'OutlookManager'@'localhost';

FLUSH PRIVILEGES;
```

如果数据库位于另一台服务器，请将 MySQL 用户允许登录的主机配置为应用服务器的固定地址，不建议直接使用 `%`。不要将 MySQL 的 `3306` 端口暴露到公网。

应用启动时会尝试确保 `OutlookManager` 数据库存在并自动创建数据表，因此数据库用户需要对该数据库拥有建表和修改表结构的权限。

### 4. 创建本地配置

Windows PowerShell：

```powershell
Copy-Item .env.example .env
notepad .env
```

Linux/macOS：

```bash
cp .env.example .env
nano .env
```

填写 MySQL 密码和随机生成的 `JWT_SECRET_KEY`。

### 5. 启动应用

```bash
python main.py
```

也可以直接使用 Uvicorn：

```bash
uvicorn main:app --host 0.0.0.0 --port 8000
```

### 6. 访问页面

| 地址 | 用途 |
| --- | --- |
| `http://127.0.0.1:8000/` | 用户端 |
| `http://127.0.0.1:8000/admin` | 管理后台 |
| `http://127.0.0.1:8000/docs` | Swagger API 文档 |
| `http://127.0.0.1:8000/redoc` | ReDoc API 文档 |
| `http://127.0.0.1:8000/api` | API 状态 |

## 首次使用

1. 确认应用日志中数据库初始化成功。
2. 打开 `/admin`，首次访问时为内置管理员 `admin` 设置强密码。
3. 打开 `/` 注册普通用户并登录。
4. 添加 Outlook 邮箱地址、Microsoft OAuth Client ID 和 Refresh Token。
5. 先使用“测试连接”确认凭据有效，再保存邮箱账户。

管理员密码只能在首次初始化时直接设置。普通用户密码和管理员密码会使用 bcrypt 哈希后存入 MySQL。

## 邮箱账户批量导入

批量导入每行使用以下格式：

```text
邮箱地址----占位密码----Client ID----Refresh Token
```

示例：

```text
example@outlook.com----unused----your_client_id----your_refresh_token
```

当前版本不会使用第二列邮箱密码，但为兼容导入格式仍要求保留该字段。不要把真实邮箱密码填入第二列。

## API 概览

主要接口包括：

| 方法与路径 | 说明 |
| --- | --- |
| `POST /auth/register` | 注册用户 |
| `POST /auth/login` | 用户登录 |
| `GET /auth/me` | 获取当前用户 |
| `GET /accounts` | 获取邮箱账户列表 |
| `POST /accounts` | 添加邮箱账户 |
| `POST /accounts/test` | 测试 Microsoft OAuth 凭据 |
| `PUT /accounts/{email_id}/tags` | 更新邮箱标签 |
| `GET /emails/{email_id}` | 获取邮件列表 |
| `GET /emails/{email_id}/{message_id}` | 获取邮件详情 |
| `GET /emails/{email_id}/{message_id}/attachments/{index}` | 下载附件 |
| `DELETE /cache/{email_id}` | 清理指定邮箱缓存 |
| `GET /admin/api/stats` | 管理后台统计 |

除注册、登录和公开页面外，大部分用户接口需要 `Authorization: Bearer <token>`。管理后台使用单独的管理员 Token。完整请求模型和响应结构以 `/docs` 为准。

## Linux 生产部署

下面示例假设项目位于 `/opt/outlook-manager`，服务账户为 `outlookmanager`。

### 1. 安装与配置

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin outlookmanager
sudo mkdir -p /opt/outlook-manager
sudo chown outlookmanager:outlookmanager /opt/outlook-manager
```

将仓库克隆到该目录后：

```bash
cd /opt/outlook-manager
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r requirements.txt
cp .env.example .env
chmod 600 .env
```

填写 `.env`，并确保整个项目目录归服务账户所有：

```bash
sudo chown -R outlookmanager:outlookmanager /opt/outlook-manager
```

### 2. 创建 systemd 服务

创建 `/etc/systemd/system/outlook-manager.service`：

```ini
[Unit]
Description=Outlook Manager FastAPI Service
After=network-online.target mysql.service
Wants=network-online.target

[Service]
Type=simple
User=outlookmanager
Group=outlookmanager
WorkingDirectory=/opt/outlook-manager
Environment=PYTHONUNBUFFERED=1
ExecStart=/opt/outlook-manager/.venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

启用并检查服务：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now outlook-manager
sudo systemctl status outlook-manager
sudo journalctl -u outlook-manager -f
```

### 3. 配置 Nginx

创建 `/etc/nginx/sites-available/outlook-manager`：

```nginx
server {
    listen 80;
    server_name mail.example.com;

    client_max_body_size 20m;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

启用站点：

```bash
sudo ln -s /etc/nginx/sites-available/outlook-manager /etc/nginx/sites-enabled/outlook-manager
sudo nginx -t
sudo systemctl reload nginx
```

公网部署必须配置 HTTPS。可以使用 Certbot 或其他证书方案，并只向公网开放 `80/443`，不要直接暴露 Uvicorn 的 `8000` 端口或 MySQL 的 `3306` 端口。

## 更新部署

```bash
cd /opt/outlook-manager
sudo -u outlookmanager git pull --ff-only
sudo -u outlookmanager .venv/bin/pip install -r requirements.txt
sudo systemctl restart outlook-manager
sudo systemctl status outlook-manager
```

更新前建议备份数据库：

```bash
mysqldump -u OutlookManager -p OutlookManager > outlook_manager_backup.sql
```

## 安全注意事项

- 不要提交 `.env`、数据库备份、日志、Refresh Token 或 Access Token。
- OAuth Refresh Token 当前以明文保存在 MySQL 中，必须保护数据库、磁盘和备份文件。
- 公网部署必须启用 HTTPS，否则登录令牌和邮箱凭据可能在传输中泄露。
- 使用随机 JWT 密钥、强数据库密码和强管理员密码。
- 当前用户注册接口默认公开。面向互联网部署前，建议增加邀请机制、关闭公开注册或在反向代理层限制访问。
- 当前 CORS 配置允许所有来源。生产环境建议将其改为实际使用的域名。
- 定期更新依赖并关注 FastAPI、SQLAlchemy、PyMySQL、python-jose 和 cryptography 的安全公告。
- 不要在 Issue、截图或调试输出中公开邮箱凭据。

## 常见问题

### 启动时报 `JWT_SECRET_KEY environment variable is required`

项目目录中没有 `.env`，或 `JWT_SECRET_KEY` 为空。复制 `.env.example` 并填写随机密钥。

### MySQL 报 `Access denied`

检查 `.env` 中的用户名、密码、主机和端口，并确认 MySQL 用户对 `OutlookManager` 数据库拥有权限。

### 应用启动了，但接口返回数据库错误

启动流程会记录数据库初始化异常后继续运行。请查看控制台或 `journalctl` 日志，确认数据库已创建、权限正确且 MySQL 可连接。

### Microsoft Graph 返回 401 或 Refresh Token 失效

重新完成 Microsoft OAuth 授权，确保请求了 `Mail.Read offline_access`，然后更新该邮箱账户的 Refresh Token。

### 页面可以打开，但收不到邮件

检查服务器是否可以访问 Microsoft 登录与 Graph API 域名，确认系统时间准确，并先在账户页面执行连接测试。

## 开源许可

当前仓库尚未包含 `LICENSE` 文件。公开仓库不等于自动授予他人复制、修改或分发代码的权利。正式对外开源前，请根据需要添加 MIT、Apache-2.0、GPL-3.0 等许可证。

## 贡献

欢迎通过 Issue 报告问题，或通过 Pull Request 提交修复。提交前请确保没有包含任何真实账户、数据库密码、OAuth Token 或其他敏感信息。
