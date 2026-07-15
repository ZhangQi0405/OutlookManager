/**
 * utils.js - 全局状态、工具函数、通知系统、API 请求封装
 *
 * 重构要点：
 * - 新增 escapeHtml/escapeAttr：所有服务端数据渲染前转义（修复原版 XSS 注入风险）
 * - 通知系统改用 DOM API 构建（消息文本不再进 innerHTML）
 */

// ============================================================================
// 全局状态
// ============================================================================
const API_BASE = '';
let currentAccount = null;
let currentEmailFolder = 'all';
let currentEmailPage = 1;
let accounts = [];

// 账户管理分页
let accountsCurrentPage = 1;
let accountsPageSize = 10;
let accountsTotalPages = 0;
let accountsTotalCount = 0;
let currentEmailSearch = '';

// 标签编辑状态
let currentEditAccount = null;
let currentEditTags = [];

// 邮件筛选状态
let filterValues = { folder: 'all', status: 'all', time: 'today' };

// 邮件数据
let allEmails = [];
let filteredEmails = [];
let searchTimeout = null;

// 右键菜单
let contextMenuTarget = null;

// ============================================================================
// 基础工具
// ============================================================================

/** getElementById 简写 */
function $(id) {
    return document.getElementById(id);
}

/** HTML 文本转义（防 XSS，渲染任何服务端数据前必须调用） */
function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** SVG 图标（引用页面内联 sprite） */
function icon(name, cls) {
    return `<svg class="icon${cls ? ' ' + cls : ''}"><use href="#i-${name}"/></svg>`;
}

/** 相对时间格式化 */
function formatEmailDate(dateString) {
    try {
        if (!dateString) return '未知时间';

        let date = new Date(dateString);
        if (isNaN(date.getTime())) {
            if (dateString.includes('T') && !dateString.includes('Z') && !dateString.includes('+')) {
                date = new Date(dateString + 'Z');
            }
            if (isNaN(date.getTime())) return '日期格式错误';
        }

        const now = new Date();
        const diffMs = now - date;
        const diffDays = Math.floor(diffMs / 86400000);

        if (diffDays === 0) {
            return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        } else if (diffDays === 1) {
            return '昨天 ' + date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
        } else if (diffDays < 7 && diffDays > 0) {
            return `${diffDays}天前`;
        } else if (diffDays < 365) {
            return date.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
        }
        return date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' });
    } catch (error) {
        return '时间解析失败';
    }
}

/** 文件大小格式化 */
function formatFileSize(size) {
    if (size > 1048576) return (size / 1048576).toFixed(1) + ' MB';
    if (size > 1024) return Math.round(size / 1024) + ' KB';
    return size + ' B';
}

// ============================================================================
// 通知系统（DOM API 构建，防注入）
// ============================================================================

function showNotification(message, type = 'info', title = '', duration = 5000) {
    const container = $('notificationContainer');
    if (!container) return;

    const iconNames = {
        success: 'check-circle',
        error: 'x-circle',
        warning: 'alert',
        info: 'info'
    };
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
    titleEl.textContent = title || titles[type] || '提示';
    const msgEl = document.createElement('div');
    msgEl.className = 'notification-message';
    msgEl.textContent = message; // textContent：消息内容永不解析为 HTML
    content.append(titleEl, msgEl);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'notification-close';
    closeBtn.textContent = '×';
    closeBtn.onclick = () => closeNotification(closeBtn);

    el.append(iconWrap, content, closeBtn);
    container.appendChild(el);

    if (duration > 0) {
        setTimeout(() => {
            if (el.isConnected) closeNotification(closeBtn);
        }, duration);
    }
}

function closeNotification(closeBtn) {
    const notification = closeBtn.closest('.notification');
    if (!notification || notification.classList.contains('slide-out')) return;
    notification.classList.add('slide-out');
    setTimeout(() => notification.remove(), 250);
}

// 兼容旧的消息提示函数
function showError(msg) { showNotification(msg, 'error'); }
function showSuccess(msg) { showNotification(msg, 'success'); }
function showWarning(msg) { showNotification(msg, 'warning'); }
function showInfo(msg) { showNotification(msg, 'info'); }

// ============================================================================
// API 请求（自动携带 JWT Token）
// ============================================================================

async function apiRequest(url, options = {}) {
    try {
        const token = getToken();
        const headers = {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
            ...options.headers
        };

        const response = await fetch(API_BASE + url, { ...options, headers });

        // Token 过期或未授权
        if (response.status === 401) {
            // 只有纯 JWT 认证失败（/auth/ 接口）才踢出用户；
            // 邮件/账户接口 401 是 OAuth 凭证问题，不应强制登出
            const isAuthEndpoint = url.includes('/auth/me') || url.includes('/auth/logout');
            if (isAuthEndpoint) {
                removeToken();
                showAuthPage();
            }
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.detail || '登录已过期，请重新登录');
        }

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            const detail = typeof errData.detail === 'string'
                ? errData.detail
                : `HTTP ${response.status}: ${response.statusText}`;
            throw new Error(detail);
        }

        return await response.json();
    } catch (error) {
        console.error('API请求失败:', error);
        throw error;
    }
}
