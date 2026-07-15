/**
 * emails.js - 邮件列表与详情、筛选、搜索、分页、导出
 *
 * 重构要点：
 * - 邮件列表与已读ID并行请求（Promise.all，原版串行多等一个 RTT）
 * - 列表渲染全量 escapeHtml（修复恶意邮件主题 XSS 注入）
 * - 事件委托：整列表一个 click 监听器（原版每行 inline handler）
 * - 修复原版 bug：邮件分页从未渲染导致超过一页的邮件无法查看
 * - 修复原版 bug：附件 <a href> 直连下载缺 Authorization 头必然 401，
 *   改为 fetch + blob 带令牌下载
 */

// ============================================================================
// 入口与导航
// ============================================================================

function viewAccountEmails(emailId) {
    currentAccount = emailId;
    currentEmailPage = 1;
    const badge = $('currentAccountEmail');
    if (badge) badge.querySelector('span').textContent = emailId;
    $('emailsNav').classList.remove('hidden');
    clearFilters(true);
    showPage('emails');
}

function backToAccounts() {
    currentAccount = null;
    $('emailsNav').classList.add('hidden');
    showPage('accounts');
}

// ============================================================================
// 邮件加载
// ============================================================================

let lastUpdateTimestamp = 0; // 数字时间戳（修复原版解析 locale 字符串的 bug）

async function loadEmails(forceRefresh = false, showToast = false) {
    if (!currentAccount) return;
    const emailsList = $('emailsList');
    const refreshBtn = $('refreshBtn');
    emailsList.innerHTML = '<div class="loading"><span class="spinner spinner-lg"></span><span>正在加载邮件...</span></div>';
    refreshBtn.disabled = true;

    try {
        const refreshParam = forceRefresh ? '&refresh=true' : '';
        const url = `/emails/${encodeURIComponent(currentAccount)}?folder=${currentEmailFolder}&page=${currentEmailPage}&page_size=100${refreshParam}`;

        // 并行请求：邮件列表 + 已读ID（原版串行）
        const [data, readData] = await Promise.all([
            apiRequest(url),
            apiRequest(`/emails/${encodeURIComponent(currentAccount)}/read-ids`).catch(() => ({ read_ids: [] }))
        ]);

        allEmails = data.emails || [];

        const readSet = new Set(readData.read_ids || []);
        if (readSet.size > 0) {
            allEmails.forEach(email => {
                if (readSet.has(email.message_id)) email.is_read = true;
            });
        }

        updateEmailStats(allEmails);
        applyFilters();
        updateEmailsPagination(data.total_emails || 0, data.page_size || 100);

        lastUpdateTimestamp = Date.now();
        $('lastUpdateTime').textContent = new Date().toLocaleString('zh-CN');

        // 仅手动刷新时 toast，避免每次打开邮箱都弹提示
        if (showToast) showNotification('邮件列表已刷新', 'success');
    } catch (error) {
        emailsList.innerHTML = `<div class="error-state">${icon('alert', 'icon-xl')}<span>加载失败: ${escapeHtml(error.message)}</span></div>`;
        showNotification('加载邮件失败: ' + error.message, 'error');
    } finally {
        refreshBtn.disabled = false;
    }
}

function updateEmailStats(emails) {
    const todayStr = new Date().toDateString();
    let unread = 0, today = 0, withAttachments = 0;
    // 单次遍历统计（原版 4 次 filter 遍历）
    for (const email of emails) {
        if (!email.is_read) unread++;
        if (email.has_attachments) withAttachments++;
        const d = new Date(email.date);
        if (!isNaN(d) && d.toDateString() === todayStr) today++;
    }
    $('totalEmailCount').textContent = emails.length;
    $('unreadEmailCount').textContent = unread;
    $('todayEmailCount').textContent = today;
    $('attachmentEmailCount').textContent = withAttachments;
}

// ============================================================================
// 筛选与搜索
// ============================================================================

function searchEmails() {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => applyFilters(), 200);
}

function applyFilters() {
    const searchEl = $('emailSearchInput');
    const searchTerm = (searchEl ? searchEl.value : '').toLowerCase().trim();
    const { folder: folderFilter, status: statusFilter, time: timeFilter } = filterValues;

    const now = new Date();
    const todayStr = now.toDateString();
    const weekCutoff = now.getTime() - 7 * 86400000;
    const monthCutoff = now.getTime() - 30 * 86400000;

    filteredEmails = allEmails.filter(email => {
        if (searchTerm) {
            const searchableText = `${email.subject || ''} ${email.from_email || ''}`.toLowerCase();
            if (!searchableText.includes(searchTerm)) return false;
        }
        if (folderFilter !== 'all' && email.folder.toLowerCase() !== folderFilter) return false;
        if (statusFilter === 'read' && !email.is_read) return false;
        if (statusFilter === 'unread' && email.is_read) return false;
        if (timeFilter !== 'all') {
            const emailDate = new Date(email.date);
            if (isNaN(emailDate)) return false;
            switch (timeFilter) {
                case 'today': if (emailDate.toDateString() !== todayStr) return false; break;
                case 'week': if (emailDate.getTime() < weekCutoff) return false; break;
                case 'month': if (emailDate.getTime() < monthCutoff) return false; break;
            }
        }
        return true;
    });
    renderFilteredEmails();
}

function renderFilteredEmails() {
    const emailsList = $('emailsList');
    if (filteredEmails.length === 0) {
        emailsList.innerHTML = `
            <div class="empty-state">
                ${icon('inbox', 'icon-xl')}
                <p class="empty-title">没有找到匹配的邮件</p>
                <p class="empty-sub">尝试放宽搜索框或筛选条件</p>
            </div>`;
        return;
    }
    // 一次性 innerHTML；行级 content-visibility 由 CSS 负责跳过屏外渲染
    emailsList.innerHTML = filteredEmails.map(createEmailItem).join('');
}

function clearFilters(skipRender = false) {
    const searchEl = $('emailSearchInput');
    if (searchEl) searchEl.value = '';
    filterValues = { folder: 'all', status: 'all', time: 'today' };

    const defaults = { folder: '全部文件夹', status: '全部状态', time: '今天' };
    const defaultValues = { folder: 'all', status: 'all', time: 'today' };
    for (const type of Object.keys(defaults)) {
        const label = $(type + 'FilterLabel');
        if (label) label.textContent = defaults[type];
        const container = $(type + 'DropdownContainer');
        if (container) {
            container.querySelectorAll('.dropdown-option').forEach(opt => {
                opt.classList.toggle('selected', opt.dataset.value === defaultValues[type]);
            });
        }
    }
    if (!skipRender) applyFilters();
}

// ============================================================================
// 邮件行渲染（模板紧凑 + 全转义）
// ============================================================================

function createEmailItem(email) {
    const unreadCls = email.is_read ? '' : ' unread';
    const attach = email.has_attachments
        ? `<svg class="icon email-attach-icon"><use href="#i-paperclip"/></svg>` : '';
    const folderName = escapeHtml(email.folder);

    return `<div class="email-item${unreadCls}" data-mid="${escapeHtml(email.message_id)}">
        <div class="email-avatar">${escapeHtml(email.sender_initial || '?')}</div>
        <div class="email-main">
            <div class="email-row-1">
                <span class="email-subject">${escapeHtml(email.subject || '(无主题)')}</span>
                ${attach}
                <span class="email-date">${formatEmailDate(email.date)}</span>
            </div>
            <div class="email-row-2">
                <span class="email-from">${escapeHtml(email.from_email || '')}</span>
                <span class="email-folder-chip"><svg class="icon"><use href="#i-folder"/></svg>${folderName}</span>
            </div>
        </div>
    </div>`;
}

// 事件委托：邮件列表一个监听器
document.addEventListener('DOMContentLoaded', () => {
    const list = $('emailsList');
    if (!list) return;
    list.addEventListener('click', (e) => {
        const item = e.target.closest('.email-item');
        if (item && item.dataset.mid) showEmailDetail(item.dataset.mid);
    });
});

// ============================================================================
// 邮件详情
// ============================================================================

let currentDetailMessageId = null; // 当前打开详情的邮件 ID（附件下载用）

async function showEmailDetail(messageId) {
    const modal = $('emailModal');
    modal.classList.remove('hidden');
    currentDetailMessageId = messageId;
    $('emailModalTitle').textContent = '邮件详情';
    $('emailModalContent').innerHTML = '<div class="loading"><span class="spinner spinner-lg"></span><span>正在加载邮件详情...</span></div>';

    try {
        const data = await apiRequest(`/emails/${encodeURIComponent(currentAccount)}/${encodeURIComponent(messageId)}`);
        $('emailModalTitle').textContent = data.subject || '(无主题)';

        const senderInitial = ((data.from_email || '').match(/[a-zA-Z一-龥]/) || ['?'])[0];
        const dateObj = new Date(data.date);
        const fullDate = isNaN(dateObj) ? escapeHtml(data.date || '') : dateObj.toLocaleString('zh-CN');

        $('emailModalContent').innerHTML = `
            <div class="email-detail-head">
                <div class="email-detail-avatar">${escapeHtml(senderInitial)}</div>
                <div class="email-detail-meta">
                    <div class="email-detail-subject">${escapeHtml(data.subject || '(无主题)')}</div>
                    <div class="email-detail-row"><span class="k">发件人</span><span class="v" title="${escapeHtml(data.from_email)}">${escapeHtml(data.from_email)}</span></div>
                    <div class="email-detail-row"><span class="k">收件人</span><span class="v" title="${escapeHtml(data.to_email)}">${escapeHtml(data.to_email)}</span></div>
                    <div class="email-detail-sub">
                        ${icon('calendar')} <span>${formatEmailDate(data.date)}（${fullDate}）</span>
                        <span style="opacity:.4">|</span>
                        ${icon('hash')} <span class="mono" title="${escapeHtml(data.message_id)}">${escapeHtml(String(data.message_id).substring(0, 16))}</span>
                    </div>
                </div>
            </div>
            <div class="email-content-wrap">${renderEmailContent(data)}</div>`;

        // 标记为已读：更新本地状态 + 统计（不整表重渲，只改该行 class）
        const emailInList = allEmails.find(e => e.message_id === messageId);
        if (emailInList && !emailInList.is_read) {
            emailInList.is_read = true;
            updateEmailStats(allEmails);
            const rowEl = document.querySelector(`.email-item[data-mid="${CSS.escape(messageId)}"]`);
            if (rowEl) rowEl.classList.remove('unread');
        }
        // 异步持久化到数据库（静默失败）
        apiRequest(`/emails/${encodeURIComponent(currentAccount)}/read`, {
            method: 'POST',
            body: JSON.stringify({ message_id: messageId })
        }).catch(() => { });
    } catch (error) {
        $('emailModalContent').innerHTML = `<div class="error-state">${icon('alert', 'icon-xl')}<span>加载失败: ${escapeHtml(error.message)}</span></div>`;
    }
}

function renderEmailContent(email) {
    const hasHtml = email.body_html && email.body_html.trim();
    const hasPlain = email.body_plain && email.body_plain.trim();
    const attachments = email.attachments || [];
    const hasAttachments = attachments.length > 0;

    if (!hasHtml && !hasPlain && !hasAttachments) {
        return `<div class="empty-state">${icon('inbox', 'icon-xl')}<p class="empty-title">此邮件无内容</p></div>`;
    }

    // 附件 Tab 按钮
    const attachmentTabBtn = hasAttachments
        ? `<button class="content-tab" data-tab="attachments">${icon('paperclip')} 附件 <span class="count">${attachments.length}</span></button>`
        : '';

    // 附件列表（fetch+blob 下载，携带登录令牌 —— 修复原版直链 401）
    const attachmentsHtml = hasAttachments ? `
        <div id="attachmentsContent" class="content-pane hidden">
            <div class="attachment-list">
                ${attachments.map(att => {
            const ext = (att.filename || '').split('.').pop().toLowerCase();
            const iconName = ext === 'pdf' ? 'file-text'
                : ['doc', 'docx'].includes(ext) ? 'file-text'
                    : ['xls', 'xlsx', 'csv'].includes(ext) ? 'file-text'
                        : ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext) ? 'image'
                            : ['zip', 'rar', '7z', 'tar', 'gz'].includes(ext) ? 'archive' : 'file';
            return `<div class="attachment-item">
                        ${icon(iconName)}
                        <div class="attachment-info">
                            <div class="attachment-name" title="${escapeHtml(att.filename)}">${escapeHtml(att.filename)}</div>
                            <div class="attachment-meta">${formatFileSize(att.size)} · ${escapeHtml(att.content_type)}</div>
                        </div>
                        <button class="btn btn-primary btn-sm" data-attach-index="${att.index}" data-attach-name="${escapeHtml(att.filename)}">
                            ${icon('download')} 下载
                        </button>
                    </div>`;
        }).join('')}
            </div>
        </div>` : '';

    if (hasHtml) {
        // iframe 沙箱渲染（srcdoc 转义引号即可，sandbox 阻断脚本执行）
        const sanitizedHtml = email.body_html.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const safeRawHtml = escapeHtml(email.body_html);
        return `<div class="content-tabs">
            <button class="content-tab active" data-tab="html">HTML视图</button>
            ${hasPlain ? '<button class="content-tab" data-tab="plain">纯文本</button>' : ''}
            <button class="content-tab" data-tab="raw">源码</button>
            ${attachmentTabBtn}
        </div>
        <div id="htmlContent" class="content-pane">
            <iframe class="email-html-frame" srcdoc="${sanitizedHtml}" sandbox="allow-same-origin"></iframe>
        </div>
        ${hasPlain ? `<div id="plainContent" class="content-pane hidden"><div class="email-plain-view">${escapeHtml(email.body_plain)}</div></div>` : ''}
        <div id="rawContent" class="content-pane hidden"><div class="email-raw-view">${safeRawHtml}</div></div>
        ${attachmentsHtml}`;
    } else if (hasPlain) {
        return `<div class="content-tabs">
            <button class="content-tab active" data-tab="plain">纯文本</button>
            ${attachmentTabBtn}
        </div>
        <div id="plainContent" class="content-pane"><div class="email-plain-view">${escapeHtml(email.body_plain)}</div></div>
        ${attachmentsHtml}`;
    }
    // 只有附件
    return `<div class="content-tabs"><button class="content-tab active" data-tab="attachments">${icon('paperclip')} 附件 <span class="count">${attachments.length}</span></button></div>
        ${attachmentsHtml.replace('class="content-pane hidden"', 'class="content-pane"')}`;
}

// 详情模态框内事件委托（Tab 切换 + 附件下载）
document.addEventListener('DOMContentLoaded', () => {
    const content = $('emailModalContent');
    if (!content) return;

    content.addEventListener('click', async (e) => {
        // Tab 切换
        const tab = e.target.closest('.content-tab');
        if (tab) {
            content.querySelectorAll('.content-tab').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            content.querySelectorAll('.content-pane').forEach(p => p.classList.add('hidden'));
            const pane = $(tab.dataset.tab + 'Content');
            if (pane) pane.classList.remove('hidden');
            return;
        }

        // 附件下载（fetch + blob，带 Authorization）
        const dlBtn = e.target.closest('[data-attach-index]');
        if (dlBtn) {
            await downloadAttachment(dlBtn);
        }
    });
});

async function downloadAttachment(btn) {
    const index = btn.dataset.attachIndex;
    const filename = btn.dataset.attachName || `attachment_${index}`;
    if (!currentDetailMessageId || !currentAccount) return;

    const original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>';

    try {
        const response = await fetch(
            `/emails/${encodeURIComponent(currentAccount)}/${encodeURIComponent(currentDetailMessageId)}/attachments/${index}`,
            { headers: { 'Authorization': `Bearer ${getToken()}` } }
        );
        if (!response.ok) throw new Error(`下载失败 (HTTP ${response.status})`);

        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        showNotification(`附件 ${filename} 下载完成`, 'success');
    } catch (error) {
        showNotification('附件下载失败: ' + error.message, 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = original;
    }
}

function closeEmailModal() {
    $('emailModal').classList.add('hidden');
    // 清空 iframe 释放内存
    $('emailModalContent').innerHTML = '';
}

function refreshEmails() { loadEmails(true, true); }

async function clearCache() {
    if (!currentAccount) return;
    try {
        await apiRequest(`/cache/${encodeURIComponent(currentAccount)}`, { method: 'DELETE' });
        showNotification('缓存已清除', 'success');
        loadEmails(true, true);
    } catch (error) {
        showNotification('清除缓存失败: ' + error.message, 'error');
    }
}

// ============================================================================
// 导出 CSV
// ============================================================================

function exportEmails() {
    if (!filteredEmails || filteredEmails.length === 0) {
        showNotification('没有邮件可导出', 'warning');
        return;
    }
    const csvContent = generateEmailCSV(filteredEmails);
    downloadCSV(csvContent, `emails_${currentAccount}_${new Date().toISOString().split('T')[0]}.csv`);
    showNotification(`已导出 ${filteredEmails.length} 封邮件`, 'success');
}

function generateEmailCSV(emails) {
    const headers = ['主题', '发件人', '日期', '文件夹', '是否已读', '是否有附件'];
    const rows = emails.map(email => [
        `"${(email.subject || '').replace(/"/g, '""')}"`,
        `"${(email.from_email || '').replace(/"/g, '""')}"`,
        `"${email.date}"`, `"${email.folder}"`,
        email.is_read ? '已读' : '未读',
        email.has_attachments ? '有附件' : '无附件'
    ]);
    return [headers, ...rows].map(row => row.join(',')).join('\n');
}

function downloadCSV(content, filename) {
    const blob = new Blob(['﻿' + content], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

// ============================================================================
// 邮件分页（修复原版从未调用导致多页邮件不可见的 bug）
// ============================================================================

function updateEmailsPagination(totalEmails, pageSize) {
    const pagination = $('emailsPagination');
    const totalPages = Math.ceil(totalEmails / pageSize);
    if (totalPages <= 1) {
        pagination.classList.add('hidden');
        return;
    }
    pagination.classList.remove('hidden');
    pagination.innerHTML = `
        <span class="pagination-meta">共 <b>${totalEmails}</b> 封邮件</span>
        <button class="btn btn-outline btn-sm" data-email-page="${currentEmailPage - 1}" ${currentEmailPage <= 1 ? 'disabled' : ''}>
            ${icon('chevron-left')} 上一页
        </button>
        <span style="font-size:13px;font-weight:600"><span style="color:var(--primary)">${currentEmailPage}</span> <span class="text-muted">/ ${totalPages}</span></span>
        <button class="btn btn-outline btn-sm" data-email-page="${currentEmailPage + 1}" ${currentEmailPage >= totalPages ? 'disabled' : ''}>
            下一页 ${icon('chevron-right')}
        </button>`;
}

document.addEventListener('DOMContentLoaded', () => {
    const pagination = $('emailsPagination');
    if (!pagination) return;
    pagination.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-email-page]');
        if (!btn || btn.disabled) return;
        changeEmailPage(parseInt(btn.dataset.emailPage));
    });
});

function changeEmailPage(page) {
    if (page < 1) return;
    currentEmailPage = page;
    loadEmails();
}

// ============================================================================
// 筛选下拉框交互
// ============================================================================

function toggleFilterDropdown(type, event) {
    event.stopPropagation();
    const container = $(type + 'DropdownContainer');
    if (!container) return;
    const isOpen = container.classList.contains('open');
    closeAllFilterDropdowns();
    if (!isOpen) container.classList.add('open');
}

function closeAllFilterDropdowns() {
    document.querySelectorAll('.dropdown.open').forEach(c => c.classList.remove('open'));
}

// 下拉选项事件委托
document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.dropdown[data-filter]').forEach(dropdown => {
        const type = dropdown.dataset.filter;
        dropdown.querySelectorAll('.dropdown-option').forEach(opt => {
            opt.addEventListener('click', () => {
                selectFilterOption(type, opt.dataset.value, opt.textContent.trim(), opt);
            });
        });
    });
});

function selectFilterOption(type, value, label, element) {
    filterValues[type] = value;
    const labelEl = $(type + 'FilterLabel');
    if (labelEl) labelEl.textContent = label;
    const container = $(type + 'DropdownContainer');
    if (container) {
        container.querySelectorAll('.dropdown-option').forEach(opt => {
            opt.classList.toggle('selected', opt.dataset.value === value);
        });
    }
    closeAllFilterDropdowns();
    applyFilters();
}

// 全局点击关闭下拉框
document.addEventListener('click', function (e) {
    if (!e.target.closest('.dropdown')) closeAllFilterDropdowns();
});

// 点击模态框遮罩关闭
document.addEventListener('DOMContentLoaded', () => {
    const modal = $('emailModal');
    if (modal) {
        modal.addEventListener('click', function (e) {
            if (e.target === this) closeEmailModal();
        });
    }
});
