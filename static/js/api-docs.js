/**
 * api-docs.js - API 文档页面
 *
 * 重构修复：原版 tryApi 用裸 fetch 不带 Authorization，
 * 测试 /accounts 等需登录接口必然 401 —— 改为统一走 apiRequest。
 */

function initApiDocs() {
    const baseUrl = window.location.origin;
    const el = $('baseUrlExample');
    if (el) el.textContent = baseUrl;
}

function copyApiBaseUrl() {
    copyTextToClipboard(window.location.origin, 'Base URL已复制到剪贴板');
}

function downloadApiDocs() {
    const apiDocs = generateApiDocsMarkdown();
    const blob = new Blob([apiDocs], { type: 'text/markdown;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = 'outlook-email-api-docs.md';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showNotification('API文档已下载', 'success');
}

function generateApiDocsMarkdown() {
    const baseUrl = window.location.origin;
    return `# Outlook邮件管理系统 API文档

## 基础信息

- **Base URL**: ${baseUrl}
- **认证方式**: Bearer Token（登录后获取，请求头 Authorization: Bearer <token>）
- **响应格式**: JSON

## 接口列表

### 1. 用户登录

**请求**
\`\`\`
POST /auth/login
Content-Type: application/json

{"username": "your_name", "password": "your_password"}
\`\`\`

**响应示例**
\`\`\`json
{"access_token": "eyJhbGciOi...", "token_type": "bearer", "username": "your_name"}
\`\`\`

### 2. 获取邮箱列表

**请求**
\`\`\`
GET /accounts?page=1&page_size=10&email_search=&tag_include=&tag_exclude=
\`\`\`

**响应示例**
\`\`\`json
{
  "total_accounts": 1,
  "page": 1,
  "page_size": 10,
  "total_pages": 1,
  "accounts": [
    {"email_id": "example@outlook.com", "client_id": "...", "status": "active", "tags": []}
  ]
}
\`\`\`

### 3. 获取邮件列表

**请求**
\`\`\`
GET /emails/{email_id}?folder=inbox&page=1&page_size=100&refresh=false
\`\`\`

**参数说明**
- \`email_id\`: 邮箱地址（URL编码）
- \`folder\`: 文件夹 (all, inbox, junk)
- \`page\`: 页码
- \`page_size\`: 每页数量（1-500）
- \`refresh\`: 是否强制刷新缓存

**响应示例**
\`\`\`json
{
  "email_id": "example@outlook.com",
  "folder_view": "inbox",
  "page": 1,
  "page_size": 100,
  "total_emails": 150,
  "emails": [...]
}
\`\`\`

### 4. 获取邮件详情

**请求**
\`\`\`
GET /emails/{email_id}/{message_id}
\`\`\`

**响应示例**
\`\`\`json
{
  "message_id": "INBOX-1",
  "subject": "邮件主题",
  "from_email": "sender@example.com",
  "to_email": "example@outlook.com",
  "date": "2024-01-01T12:00:00",
  "body_plain": "纯文本内容",
  "body_html": "HTML内容",
  "attachments": [{"index": 0, "filename": "a.pdf", "content_type": "application/pdf", "size": 1024}]
}
\`\`\`

### 5. 下载附件

**请求**
\`\`\`
GET /emails/{email_id}/{message_id}/attachments/{attachment_index}
\`\`\`

### 6. 清除缓存

**请求**
\`\`\`
DELETE /cache/{email_id}   # 清除指定邮箱缓存
DELETE /cache              # 清除全部缓存
\`\`\`

---
生成时间: ${new Date().toLocaleString('zh-CN')}
`;
}

async function tryApi(apiType) {
    let url;

    switch (apiType) {
        case 'status':
            url = `/api`;
            break;
        case 'accounts':
            url = `/accounts`;
            break;
        case 'emails':
            try {
                const accountsData = await apiRequest('/accounts');
                if (accountsData.accounts && accountsData.accounts.length > 0) {
                    const emailId = encodeURIComponent(accountsData.accounts[0].email_id);
                    url = `/emails/${emailId}?folder=inbox&page=1&page_size=5`;
                } else {
                    showNotification('没有可用的邮箱账户，请先添加账户', 'warning');
                    return;
                }
            } catch (error) {
                showNotification('获取邮箱账户失败: ' + error.message, 'error');
                return;
            }
            break;
        case 'emailDetail':
            try {
                const accountsData2 = await apiRequest('/accounts');
                if (accountsData2.accounts && accountsData2.accounts.length > 0) {
                    const emailId = encodeURIComponent(accountsData2.accounts[0].email_id);
                    const emailsData = await apiRequest(`/emails/${emailId}?folder=all&page=1&page_size=1`);
                    if (emailsData.emails && emailsData.emails.length > 0) {
                        url = `/emails/${emailId}/${encodeURIComponent(emailsData.emails[0].message_id)}`;
                    } else {
                        showNotification('该邮箱没有邮件', 'warning');
                        return;
                    }
                } else {
                    showNotification('没有可用的邮箱账户，请先添加账户', 'warning');
                    return;
                }
            } catch (error) {
                showNotification('获取邮件数据失败: ' + error.message, 'error');
                return;
            }
            break;
        default:
            return;
    }

    try {
        showNotification('正在调用API...', 'info', '', 1500);
        // 统一走 apiRequest：自动附带 Authorization（修复原版裸 fetch 401）
        const data = await apiRequest(url);

        const responseDataElement = $(apiType + 'ResponseData');
        if (responseDataElement) {
            responseDataElement.textContent = JSON.stringify(data, null, 2);
            responseDataElement.classList.remove('hidden');
        }

        showNotification('API调用成功！', 'success');
    } catch (error) {
        const responseDataElement = $(apiType + 'ResponseData');
        if (responseDataElement) {
            responseDataElement.textContent = '请求失败: ' + error.message;
            responseDataElement.classList.remove('hidden');
        }
        showNotification('API调用失败: ' + error.message, 'error');
    }
}
