/**
 * admin.js - 后台管理页面逻辑（自包含，不依赖主站 JS）
 *
 * 重构要点：
 * - 用户邮件正文改为 iframe sandbox 渲染（原版直接 innerHTML 存在 XSS 与样式污染）
 * - 分页改为 data-page 事件委托（原版将回调函数序列化进 onclick 字符串，脆弱且慢）
 * - 全部动态内容 escapeHtml
 */

// ============================================================================
// 基础工具
// ============================================================================

const ADMIN_API = '/admin/api';
let adminToken = localStorage.getItem('admin_token');
let usersCurrentPage = 1;
let currentEmailUserId = null;
let currentEmailUserName = '';
let resetPasswordUserId = null;
let batchImportUserId = null;

function $(id) {
    return document.getElementById(id);
}

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function icon(name, cls) {
    return `<svg class="icon${cls ? ' ' + cls : ''}"><use href="#i-${name}"/></svg>`;
}

// 轻量通知
function showNotification(message, type = 'info', duration = 4000) {
    const container = $('notificationContainer');
    if (!container) return;
    const iconNames = { success: 'check-circle', error: 'x-circle', warning: 'alert', info: 'info' };
    const titles = { success: '成功', error: '错误', warning: '警告', info: '提示' };

    const el = document.createElement('div');
    el.className = `notification ${type}`;
    const iconWrap = document.createElement('div');
    iconWrap.className = 'notification-icon';
    iconWrap.innerHTML = icon(iconNames[type] || 'info');
    const content = document.createElement('div');
    content.className = 'notification-content';
    const titleEl = document.createElement('div');
    titleEl.className = 'notification-title';
    titleEl.textContent = titles[type];
    const msgEl = document.createElement('div');
    msgEl.className = 'notification-message';
    msgEl.textContent = message;
    content.append(titleEl, msgEl);
    const closeBtn = document.createElement('button');
    closeBtn.className = 'notification-close';
    closeBtn.textContent = '×';
    closeBtn.onclick = () => el.remove();
    el.append(iconWrap, content, closeBtn);
    container.appendChild(el);
    if (duration > 0) setTimeout(() => el.remove(), duration);
}

function formatDate(dateStr) {
    if (!dateStr) return '-';
    try {
        const d = new Date(dateStr);
        if (isNaN(d)) return dateStr;
        const now = new Date();
        if (d.toDateString() === now.toDateString()) {
            return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        }
        return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
    } catch (_) {
        return dateStr;
    }
}

// ============================================================================
// Token 工具与请求封装
// ============================================================================

function setAdminToken(token) {
    localStorage.setItem('admin_token', token);
    adminToken = token;
}

function removeAdminToken() {
    localStorage.removeItem('admin_token');
    adminToken = null;
}

function adminHeaders() {
    return {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
    };
}

/** 后台 API 请求封装（401 自动登出） */
async function adminRequest(url, options = {}) {
    const res = await fetch(ADMIN_API + url, {
        ...options,
        headers: { ...adminHeaders(), ...options.headers }
    });
    if (res.status === 401) {
        adminLogout();
        throw new Error('登录已过期，请重新登录');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(typeof data.detail === 'string' ? data.detail : `HTTP ${res.status}`);
    }
    return data;
}

// ============================================================================
// 认证流程
// ============================================================================

async function checkAdminStatus() {
    try {
        const res = await fetch(`${ADMIN_API}/status`);
        const data = await res.json();

        if (!data.initialized) {
            $('setupForm').classList.remove('hidden');
            $('loginForm').classList.add('hidden');
        } else {
            $('setupForm').classList.add('hidden');
            $('loginForm').classList.remove('hidden');

            if (adminToken) {
                try {
                    const statsRes = await fetch(`${ADMIN_API}/stats`, { headers: adminHeaders() });
                    if (statsRes.ok) {
                        showAdminPanel();
                        return;
                    }
                } catch (_) { /* token 无效，显示登录 */ }
                removeAdminToken();
            }
        }

        $('adminAuthPage').style.display = 'flex';
        $('adminPanel').classList.add('hidden');
    } catch (err) {
        console.error('检查管理员状态失败:', err);
        showNotification('无法连接服务器', 'error');
    }
}

async function setupAdminPassword() {
    const password = $('setupPassword').value.trim();
    const confirm = $('setupConfirmPassword').value.trim();
    const errEl = $('setupError');

    if (!password || !confirm) { errEl.textContent = '请填写所有字段'; return; }
    if (password.length < 6) { errEl.textContent = '密码至少需要6个字符'; return; }
    if (password !== confirm) { errEl.textContent = '两次密码输入不一致'; return; }

    const btn = $('setupBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 设置中...';

    try {
        const res = await fetch(`${ADMIN_API}/setup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password })
        });
        const data = await res.json();
        if (!res.ok) { errEl.textContent = data.detail || '设置失败'; return; }

        setAdminToken(data.access_token);
        showAdminPanel();
    } catch (_) {
        errEl.textContent = '网络错误';
    } finally {
        btn.disabled = false;
        btn.innerHTML = `完成设置 ${icon('check')}`;
    }
}

async function adminLogin() {
    const username = $('loginUsername').value.trim();
    const password = $('loginPassword').value.trim();
    const errEl = $('loginError');

    if (!username || !password) { errEl.textContent = '请输入用户名和密码'; return; }

    const btn = $('loginBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 登录中...';

    try {
        const res = await fetch(`${ADMIN_API}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });
        const data = await res.json();
        if (!res.ok) { errEl.textContent = data.detail || '登录失败'; return; }

        setAdminToken(data.access_token);
        showAdminPanel();
    } catch (_) {
        errEl.textContent = '网络错误';
    } finally {
        btn.disabled = false;
        btn.innerHTML = `登录系统 ${icon('arrow-right')}`;
    }
}

function adminLogout() {
    removeAdminToken();
    $('adminPanel').classList.add('hidden');
    $('adminPanel').style.display = '';
    $('adminAuthPage').style.display = 'flex';
    $('loginForm').classList.remove('hidden');
    $('setupForm').classList.add('hidden');
    $('loginPassword').value = '';
    $('loginError').textContent = '';
}

function showAdminPanel() {
    $('adminAuthPage').style.display = 'none';
    $('adminPanel').classList.remove('hidden');
    $('adminPanel').style.display = 'block';
    loadDashboard();
}

// ============================================================================
// 页面导航
// ============================================================================

const adminPageTitles = {
    dashboard: '系统概览',
    users: '用户管理',
    emails: '邮箱管理'
};

function showAdminPage(page, navEl) {
    closeMobileSidebar();

    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.toggle('active', item.dataset.page === page);
    });
    if (navEl) navEl.classList.add('active');

    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    const pageEl = $(page + 'Page');
    if (pageEl) pageEl.classList.add('active');

    $('adminPageTitle').textContent = adminPageTitles[page] || page;

    if (page === 'dashboard') loadDashboard();
    else if (page === 'users') loadUsers();
    else if (page === 'emails') loadEmailsPage();
}

// ============================================================================
// 系统概览
// ============================================================================

async function loadDashboard() {
    try {
        const data = await adminRequest('/stats');
        $('statTotalUsers').textContent = data.total_users;
        $('statActiveUsers').textContent = data.active_users;
        $('statDisabledUsers').textContent = data.disabled_users;
        $('statTotalAccounts').textContent = data.total_accounts;
        $('statActiveAccounts').textContent = data.active_accounts;
    } catch (err) {
        console.error('加载统计失败:', err);
    }
}

// ============================================================================
// 用户管理
// ============================================================================

async function loadUsers(page) {
    if (page) usersCurrentPage = page;
    const search = $('userSearchInput').value.trim();
    const params = new URLSearchParams({ page: usersCurrentPage, page_size: 20 });
    if (search) params.append('search', search);

    const tbody = $('usersTableBody');
    tbody.innerHTML = `<tr><td colspan="6" class="cell-center"><span class="spinner spinner-lg"></span><p style="margin-top:8px">加载中...</p></td></tr>`;

    try {
        const data = await adminRequest(`/users?${params}`);

        if (!data.users.length) {
            tbody.innerHTML = `<tr><td colspan="6" class="cell-center">暂无用户</td></tr>`;
            $('usersPagination').classList.add('hidden');
            return;
        }

        tbody.innerHTML = data.users.map(u => `
            <tr>
                <td class="mono text-muted">#${u.id}</td>
                <td><b>${escapeHtml(u.username)}</b></td>
                <td>
                    <span class="status-badge ${u.is_active ? 'active' : 'disabled'}">
                        ${icon(u.is_active ? 'check-circle' : 'x-circle')}
                        ${u.is_active ? '正常' : '停用'}
                    </span>
                </td>
                <td>${u.account_count}</td>
                <td class="text-muted">${escapeHtml(u.created_at)}</td>
                <td>
                    <div class="cell-actions">
                        <button class="btn btn-sm ${u.is_active ? 'btn-danger-outline' : 'btn-primary'}"
                            data-user-toggle="${u.id}">
                            ${icon(u.is_active ? 'pause' : 'play')} ${u.is_active ? '停用' : '启用'}
                        </button>
                        <button class="btn btn-outline btn-sm" data-user-reset="${u.id}" data-username="${escapeHtml(u.username)}">
                            ${icon('key')} 重置密码
                        </button>
                    </div>
                </td>
            </tr>
        `).join('');

        renderPagination('usersPagination', data.page, data.total_pages);
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="6" class="cell-center" style="color:var(--danger)">${escapeHtml(err.message)}</td></tr>`;
    }
}

// 用户表格事件委托
document.addEventListener('DOMContentLoaded', () => {
    const tbody = $('usersTableBody');
    if (tbody) {
        tbody.addEventListener('click', (e) => {
            const toggleBtn = e.target.closest('[data-user-toggle]');
            if (toggleBtn) {
                toggleUser(parseInt(toggleBtn.dataset.userToggle));
                return;
            }
            const resetBtn = e.target.closest('[data-user-reset]');
            if (resetBtn) {
                openResetPasswordModal(parseInt(resetBtn.dataset.userReset), resetBtn.dataset.username);
            }
        });
    }

    const pagination = $('usersPagination');
    if (pagination) {
        pagination.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-page-num]');
            if (btn && !btn.disabled && !btn.classList.contains('disabled')) {
                loadUsers(parseInt(btn.dataset.pageNum));
            }
        });
    }
});

async function toggleUser(userId) {
    try {
        const data = await adminRequest(`/users/${userId}/toggle`, { method: 'PUT' });
        showNotification(data.message || '操作成功', 'success');
        loadUsers();
    } catch (err) {
        showNotification('操作失败: ' + err.message, 'error');
    }
}

function openResetPasswordModal(userId, username) {
    resetPasswordUserId = userId;
    $('resetUserName').textContent = username;
    $('resetNewPassword').value = '';
    $('resetError').textContent = '';
    $('resetPasswordModal').classList.remove('hidden');
}

function closeResetPasswordModal() {
    $('resetPasswordModal').classList.add('hidden');
    resetPasswordUserId = null;
}

async function confirmResetPassword() {
    const password = $('resetNewPassword').value.trim();
    const errEl = $('resetError');

    if (!password) { errEl.textContent = '请输入新密码'; return; }
    if (password.length < 6) { errEl.textContent = '密码至少6个字符'; return; }

    try {
        const data = await adminRequest(`/users/${resetPasswordUserId}/reset-password`, {
            method: 'PUT',
            body: JSON.stringify({ new_password: password })
        });
        showNotification(data.message || '密码已重置', 'success');
        closeResetPasswordModal();
    } catch (err) {
        errEl.textContent = err.message;
    }
}

// ============================================================================
// 邮箱管理
// ============================================================================

async function loadEmailsPage() {
    $('emailsUserSelect').classList.remove('hidden');
    $('emailsAccountList').classList.add('hidden');
    $('emailsMailView').classList.add('hidden');

    const tbody = $('emailsUserListBody');
    tbody.innerHTML = `<tr><td colspan="3" class="cell-center"><span class="spinner spinner-lg"></span><p style="margin-top:8px">加载中...</p></td></tr>`;

    try {
        const data = await adminRequest('/users?page=1&page_size=100');

        if (!data.users.length) {
            tbody.innerHTML = `<tr><td colspan="3" class="cell-center">暂无用户</td></tr>`;
            return;
        }

        tbody.innerHTML = data.users.map(u => `
            <tr>
                <td><b>${escapeHtml(u.username)}</b></td>
                <td>${u.account_count}</td>
                <td>
                    <button class="btn btn-primary btn-sm" data-view-user="${u.id}" data-username="${escapeHtml(u.username)}">
                        ${icon('mail')} 查看邮箱
                    </button>
                </td>
            </tr>
        `).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="3" class="cell-center" style="color:var(--danger)">${escapeHtml(err.message)}</td></tr>`;
    }
}

// 邮箱管理事件委托
document.addEventListener('DOMContentLoaded', () => {
    const userListBody = $('emailsUserListBody');
    if (userListBody) {
        userListBody.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-view-user]');
            if (btn) viewUserAccounts(parseInt(btn.dataset.viewUser), btn.dataset.username);
        });
    }

    const accountListBody = $('emailsAccountListBody');
    if (accountListBody) {
        accountListBody.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-view-emails]');
            if (btn) viewAccountEmails(currentEmailUserId, btn.dataset.viewEmails);
        });
    }

    const mailList = $('emailsMailList');
    if (mailList) {
        mailList.addEventListener('click', (e) => {
            const item = e.target.closest('[data-mid]');
            if (item) viewEmailDetail(currentEmailUserId, item.dataset.email, item.dataset.mid);
        });
    }

    // 模态框遮罩点击关闭
    ['resetPasswordModal', 'batchImportModal', 'emailDetailModal'].forEach(id => {
        const modal = $(id);
        if (modal) {
            modal.addEventListener('click', function (e) {
                if (e.target === this) this.classList.add('hidden');
            });
        }
    });
});

async function viewUserAccounts(userId, username) {
    currentEmailUserId = userId;
    currentEmailUserName = username;

    $('emailsUserSelect').classList.add('hidden');
    $('emailsAccountList').classList.remove('hidden');
    $('emailsMailView').classList.add('hidden');
    $('emailsUserName').textContent = username;

    const tbody = $('emailsAccountListBody');
    tbody.innerHTML = `<tr><td colspan="5" class="cell-center"><span class="spinner spinner-lg"></span><p style="margin-top:8px">加载中...</p></td></tr>`;

    try {
        const data = await adminRequest(`/users/${userId}/accounts`);

        if (!data.accounts.length) {
            tbody.innerHTML = `<tr><td colspan="5" class="cell-center">暂无邮箱账户</td></tr>`;
            return;
        }

        tbody.innerHTML = data.accounts.map(acc => `
            <tr>
                <td class="mono" style="font-size:12.5px">${escapeHtml(acc.email)}</td>
                <td>
                    <span class="status-badge ${acc.status === 'active' ? 'active' : 'disabled'}">
                        ${acc.status === 'active' ? '正常' : '异常'}
                    </span>
                </td>
                <td>${(acc.tags || []).map(t => `<span class="tag-pill">${escapeHtml(t)}</span>`).join('') || '<span class="text-muted">-</span>'}</td>
                <td class="text-muted">${escapeHtml(acc.created_at)}</td>
                <td>
                    <button class="btn btn-outline btn-sm" data-view-emails="${escapeHtml(acc.email)}">
                        ${icon('send')} 查看邮件
                    </button>
                </td>
            </tr>
        `).join('');
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="5" class="cell-center" style="color:var(--danger)">${escapeHtml(err.message)}</td></tr>`;
    }
}

function showEmailsUserSelect() {
    $('emailsUserSelect').classList.remove('hidden');
    $('emailsAccountList').classList.add('hidden');
    $('emailsMailView').classList.add('hidden');
}

function backToAccountList() {
    $('emailsAccountList').classList.remove('hidden');
    $('emailsMailView').classList.add('hidden');
}

async function viewAccountEmails(userId, emailId) {
    $('emailsAccountList').classList.add('hidden');
    $('emailsMailView').classList.remove('hidden');
    $('emailsMailTitle').textContent = emailId;

    const container = $('emailsMailList');
    container.innerHTML = `<div class="loading"><span class="spinner spinner-lg"></span><span>加载邮件中...</span></div>`;

    try {
        const data = await adminRequest(`/users/${userId}/accounts/${encodeURIComponent(emailId)}/emails?page=1&page_size=50`);

        if (!data.emails || !data.emails.length) {
            container.innerHTML = `<div class="empty-state">${icon('inbox', 'icon-xl')}<p class="empty-title">暂无邮件</p></div>`;
            return;
        }

        container.innerHTML = data.emails.map(mail => `
            <div class="admin-email-item ${mail.is_read ? '' : 'email-unread'}"
                data-mid="${escapeHtml(mail.message_id)}" data-email="${escapeHtml(emailId)}">
                <div class="email-avatar">${escapeHtml(mail.sender_initial || '?')}</div>
                <div class="admin-email-info">
                    <div class="admin-email-subject">${escapeHtml(mail.subject || '(无主题)')}</div>
                    <div class="admin-email-from">${escapeHtml(mail.from_email)}</div>
                </div>
                <div class="admin-email-date">${formatDate(mail.date)}</div>
            </div>
        `).join('');
    } catch (err) {
        container.innerHTML = `<div class="error-state">${icon('alert', 'icon-xl')}<span>${escapeHtml(err.message)}</span></div>`;
    }
}

async function viewEmailDetail(userId, emailId, messageId) {
    $('emailDetailModal').classList.remove('hidden');
    $('emailDetailSubject').textContent = '加载中...';
    $('emailDetailFrom').textContent = '-';
    $('emailDetailTo').textContent = '-';
    $('emailDetailDate').textContent = '-';
    $('emailDetailBody').innerHTML = '<div class="loading"><span class="spinner spinner-lg"></span></div>';

    try {
        const data = await adminRequest(`/users/${userId}/accounts/${encodeURIComponent(emailId)}/emails/${encodeURIComponent(messageId)}`);

        $('emailDetailSubject').textContent = data.subject || '(无主题)';
        $('emailDetailFrom').textContent = data.from_email;
        $('emailDetailTo').textContent = data.to_email;
        $('emailDetailDate').textContent = data.date;

        // iframe 沙箱渲染 HTML 正文（阻断脚本执行与样式污染）
        if (data.body_html) {
            const sanitized = data.body_html.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
            $('emailDetailBody').innerHTML =
                `<iframe class="admin-mail-frame" srcdoc="${sanitized}" sandbox="allow-same-origin"></iframe>`;
        } else {
            $('emailDetailBody').innerHTML = '<div class="admin-mail-plain"></div>';
            $('emailDetailBody').firstChild.textContent = data.body_plain || '(无内容)';
        }
    } catch (err) {
        $('emailDetailBody').innerHTML = `<p style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
    }
}

function closeEmailDetailModal() {
    $('emailDetailModal').classList.add('hidden');
    $('emailDetailBody').innerHTML = '';
}

// ============================================================================
// 批量导入
// ============================================================================

function showBatchImportModal() {
    batchImportUserId = currentEmailUserId;
    $('batchImportUserName').textContent = currentEmailUserName;
    $('batchImportData').value = '';
    $('batchImportError').textContent = '';
    $('batchImportResult').classList.add('hidden');
    $('batchImportModal').classList.remove('hidden');
}

function closeBatchImportModal() {
    $('batchImportModal').classList.add('hidden');
}

async function confirmBatchImport() {
    const text = $('batchImportData').value.trim();
    const errEl = $('batchImportError');
    const resultEl = $('batchImportResult');

    if (!text) { errEl.textContent = '请输入账户信息'; return; }
    errEl.textContent = '';

    const btn = $('batchImportBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 导入中...';

    try {
        const data = await adminRequest(`/users/${batchImportUserId}/accounts/batch`, {
            method: 'POST',
            body: JSON.stringify({ accounts: text })
        });

        resultEl.classList.remove('hidden');
        let html = `<p style="color:var(--success);font-weight:600">✓ 成功导入 ${data.success} 个账户</p>`;
        if (data.failed > 0) {
            html += `<p style="color:var(--danger);margin-top:4px">✗ 失败 ${data.failed} 个</p>`;
            if (data.errors && data.errors.length) {
                html += `<ul>${data.errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`;
            }
        }
        resultEl.innerHTML = html;

        if (currentEmailUserId) viewUserAccounts(currentEmailUserId, currentEmailUserName);
    } catch (err) {
        errEl.textContent = err.message;
    } finally {
        btn.disabled = false;
        btn.innerHTML = '开始导入';
    }
}

// ============================================================================
// 侧边栏（后台自带，与主站行为一致）
// ============================================================================

function toggleSidebar() {
    const sidebar = $('sidebar');
    if (window.innerWidth <= 768) {
        closeMobileSidebar();
    } else {
        sidebar.classList.toggle('collapsed');
    }
}

function toggleMobileSidebar() {
    const sidebar = $('sidebar');
    const overlay = $('sidebarOverlay');
    if (sidebar.classList.contains('mobile-open')) {
        closeMobileSidebar();
    } else {
        sidebar.classList.add('mobile-open');
        overlay.classList.add('active');
    }
}

function closeMobileSidebar() {
    const sidebar = $('sidebar');
    const overlay = $('sidebarOverlay');
    if (sidebar) sidebar.classList.remove('mobile-open');
    if (overlay) overlay.classList.remove('active');
}

// ============================================================================
// 分页渲染（data 属性 + 事件委托）
// ============================================================================

function renderPagination(containerId, currentPage, totalPages) {
    const container = $(containerId);
    if (totalPages <= 1) {
        container.classList.add('hidden');
        return;
    }

    container.classList.remove('hidden');
    let html = `<button class="btn btn-outline btn-sm" data-page-num="${currentPage - 1}" ${currentPage <= 1 ? 'disabled' : ''}>${icon('chevron-left')}</button>`;

    const start = Math.max(1, currentPage - 2);
    const end = Math.min(totalPages, currentPage + 2);

    if (start > 1) html += `<span class="page-number" data-page-num="1">1</span>`;
    if (start > 2) html += `<span class="page-number disabled">...</span>`;

    for (let i = start; i <= end; i++) {
        html += `<span class="page-number ${i === currentPage ? 'active' : ''}" data-page-num="${i}">${i}</span>`;
    }

    if (end < totalPages - 1) html += `<span class="page-number disabled">...</span>`;
    if (end < totalPages) html += `<span class="page-number" data-page-num="${totalPages}">${totalPages}</span>`;

    html += `<button class="btn btn-outline btn-sm" data-page-num="${currentPage + 1}" ${currentPage >= totalPages ? 'disabled' : ''}>${icon('chevron-right')}</button>`;

    container.innerHTML = html;
}

// ============================================================================
// 初始化
// ============================================================================

document.addEventListener('DOMContentLoaded', checkAdminStatus);

// Escape 关闭模态框
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        ['resetPasswordModal', 'batchImportModal', 'emailDetailModal'].forEach(id => {
            const m = $(id);
            if (m && !m.classList.contains('hidden')) m.classList.add('hidden');
        });
    }
});
