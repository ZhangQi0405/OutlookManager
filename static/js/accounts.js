/**
 * accounts.js - 账户管理 CRUD、搜索、分页
 *
 * 重构要点：
 * - 列表渲染全量 escapeHtml（修复 XSS）
 * - 事件委托：整个列表一个监听器，替代每行多个 inline handler
 * - 统计信息并入分页栏（布局紧凑化）
 * - "测试连接"改为调用真实后端验证接口（原版为 setTimeout 假测试）
 */

// ============================================================================
// 表单管理
// ============================================================================

function clearAddAccountForm() {
    $('email').value = '';
    $('refreshToken').value = '';
    $('clientId').value = '';
    $('accountTags').value = '';
}

async function testAccountConnection() {
    const email = $('email').value.trim();
    const refreshToken = $('refreshToken').value.trim();
    const clientId = $('clientId').value.trim();

    if (!email || !refreshToken || !clientId) {
        showNotification('请填写所有必需字段', 'warning');
        return;
    }

    const testBtn = $('testBtn');
    testBtn.disabled = true;
    testBtn.innerHTML = '<span class="spinner"></span> 测试中...';

    try {
        await apiRequest('/accounts/test', {
            method: 'POST',
            body: JSON.stringify({ email, refresh_token: refreshToken, client_id: clientId })
        });
        showNotification('连接测试成功！账户凭证有效', 'success');
    } catch (error) {
        showNotification('连接测试失败：' + error.message, 'error');
    } finally {
        testBtn.disabled = false;
        testBtn.innerHTML = `${icon('zap')} 测试连接`;
    }
}

// ============================================================================
// 账户列表
// ============================================================================

async function loadAccounts(page = 1, resetSearch = false) {
    if (resetSearch) {
        currentEmailSearch = '';
        selectedFilterTags = [];
        filterMode = 'include';
        $('emailSearch').value = '';
        updateTagFilterBadge();
        page = 1;
    }

    accountsCurrentPage = page;

    const accountsList = $('accountsList');
    const accountsPagination = $('accountsPagination');

    accountsList.innerHTML = '<div class="loading"><span class="spinner spinner-lg"></span><span>正在加载账户列表...</span></div>';
    accountsPagination.classList.add('hidden');

    try {
        const params = new URLSearchParams({
            page: accountsCurrentPage,
            page_size: accountsPageSize
        });

        if (currentEmailSearch) params.append('email_search', currentEmailSearch);

        if (selectedFilterTags.length > 0) {
            const tagParam = selectedFilterTags.join(',');
            params.append(filterMode === 'include' ? 'tag_include' : 'tag_exclude', tagParam);
        }

        const data = await apiRequest(`/accounts?${params.toString()}`);

        accounts = data.accounts || [];
        accountsTotalCount = data.total_accounts || 0;
        accountsTotalPages = data.total_pages || 0;

        if (accounts.length === 0) {
            accountsList.innerHTML = `
                <div class="empty-state">
                    ${icon('inbox', 'icon-xl')}
                    <p class="empty-title">暂无符合条件的账户</p>
                    <p class="empty-sub">可以尝试更改搜索关键词或标签</p>
                </div>`;
            return;
        }

        // 字符串一次性拼接 + 单次 innerHTML（无 Tailwind CDN 后此路径已很快）
        accountsList.innerHTML = accounts.map(account => {
            const email = escapeHtml(account.email_id);
            const tagsHtml = (account.tags && account.tags.length > 0)
                ? account.tags.map(tag => `<span class="tag-badge"><span>${escapeHtml(tag)}</span></span>`).join('')
                : '';
            const statusText = account.status === 'active' ? '正常' : '异常';

            return `
                <div class="account-item" data-email="${email}">
                    <div class="account-avatar">${escapeHtml(account.email_id.charAt(0))}</div>
                    <div class="account-details">
                        <div class="account-email">${email}</div>
                        <div class="account-meta">
                            <span>状态: ${statusText}</span>
                            ${tagsHtml}
                        </div>
                    </div>
                    <div class="account-actions">
                        <button class="btn btn-primary btn-sm" data-action="view">
                            ${icon('mail')}<span class="btn-label"> 查看邮件</span>
                        </button>
                        <button class="btn btn-outline btn-sm" data-action="tags">
                            ${icon('tag')}<span class="btn-label"> 管理标签</span>
                        </button>
                        <button class="btn btn-danger-outline btn-sm" data-action="delete">
                            ${icon('trash')}<span class="btn-label"> 删除</span>
                        </button>
                    </div>
                </div>`;
        }).join('');

        updateAccountsPagination();

    } catch (error) {
        accountsList.innerHTML = `<div class="error-state">${icon('alert', 'icon-xl')}<span>加载失败: ${escapeHtml(error.message)}</span></div>`;
    }
}

// 事件委托：账户列表整体一个监听器（点击 + 右键）
document.addEventListener('DOMContentLoaded', () => {
    const list = $('accountsList');
    if (!list) return;

    list.addEventListener('click', (e) => {
        const item = e.target.closest('.account-item');
        if (!item) return;
        const emailId = item.dataset.email;
        const actionBtn = e.target.closest('[data-action]');

        if (actionBtn) {
            e.stopPropagation();
            const action = actionBtn.dataset.action;
            if (action === 'view') {
                viewAccountEmails(emailId);
            } else if (action === 'tags') {
                const account = accounts.find(a => a.email_id === emailId);
                editAccountTags(emailId, account ? (account.tags || []) : []);
            } else if (action === 'delete') {
                deleteAccount(emailId);
            }
            return;
        }
        // 点击行主体 = 查看邮件
        viewAccountEmails(emailId);
    });

    list.addEventListener('contextmenu', (e) => {
        const item = e.target.closest('.account-item');
        if (!item) return;
        showAccountContextMenu(e, item.dataset.email);
    });
});

// ============================================================================
// 添加/删除账户
// ============================================================================

async function addAccount() {
    const email = $('email').value.trim();
    const refreshToken = $('refreshToken').value.trim();
    const clientId = $('clientId').value.trim();
    const tagsInput = $('accountTags').value.trim();

    const tags = tagsInput ? tagsInput.split(',').map(t => t.trim()).filter(Boolean) : [];

    if (!email || !refreshToken || !clientId) {
        showNotification('请填写所有必填字段', 'warning');
        return;
    }

    const addBtn = $('addAccountBtn');
    addBtn.disabled = true;
    addBtn.innerHTML = '<span class="spinner"></span> 添加中...';

    try {
        await apiRequest('/accounts', {
            method: 'POST',
            body: JSON.stringify({ email, refresh_token: refreshToken, client_id: clientId, tags })
        });

        showSuccess('账户添加成功');
        clearAddAccountForm();
        showPage('accounts');
    } catch (error) {
        showNotification('添加账户失败: ' + error.message, 'error');
    } finally {
        addBtn.disabled = false;
        addBtn.innerHTML = `${icon('plus')} 添加账户`;
    }
}

// 显示删除确认模态框
function deleteAccount(emailId) {
    $('confirmDeleteEmail').textContent = emailId;
    const modal = $('confirmDeleteModal');
    modal.dataset.pendingEmail = emailId;
    modal.classList.remove('hidden');
}

function closeConfirmDeleteModal() {
    const modal = $('confirmDeleteModal');
    modal.classList.add('hidden');
    modal.dataset.pendingEmail = '';
}

async function confirmDeleteAccount() {
    const modal = $('confirmDeleteModal');
    const emailId = modal.dataset.pendingEmail;
    if (!emailId) { closeConfirmDeleteModal(); return; }

    closeConfirmDeleteModal();
    try {
        await apiRequest(`/accounts/${encodeURIComponent(emailId)}`, { method: 'DELETE' });
        showSuccess('账户删除成功');
        loadAccounts(accountsCurrentPage);
    } catch (error) {
        showError('删除账户失败: ' + error.message);
    }
}

// ============================================================================
// 分页（统计信息并入分页栏）
// ============================================================================

function updateAccountsPagination() {
    const pagination = $('accountsPagination');

    if (accountsTotalCount === 0) {
        pagination.classList.add('hidden');
        return;
    }

    pagination.classList.remove('hidden');
    pagination.innerHTML = `
        <span class="pagination-meta">共 <b>${accountsTotalCount}</b> 个账户 · 第 ${accountsCurrentPage} / ${Math.max(1, accountsTotalPages)} 页</span>
        ${accountsTotalPages > 1 ? `
            <button class="btn btn-outline btn-sm" data-page="prev" ${accountsCurrentPage <= 1 ? 'disabled' : ''}>
                ${icon('chevron-left')} 上一页
            </button>
            <div class="page-numbers">${generatePageNumbers()}</div>
            <button class="btn btn-outline btn-sm" data-page="next" ${accountsCurrentPage >= accountsTotalPages ? 'disabled' : ''}>
                下一页 ${icon('chevron-right')}
            </button>` : ''}
    `;
}

function generatePageNumbers() {
    const maxVisiblePages = 5;
    let startPage = Math.max(1, accountsCurrentPage - Math.floor(maxVisiblePages / 2));
    let endPage = Math.min(accountsTotalPages, startPage + maxVisiblePages - 1);

    if (endPage - startPage < maxVisiblePages - 1) {
        startPage = Math.max(1, endPage - maxVisiblePages + 1);
    }

    let html = '';
    if (startPage > 1) {
        html += `<span class="page-number" data-page="1">1</span>`;
        if (startPage > 2) html += `<span class="page-number disabled">...</span>`;
    }
    for (let i = startPage; i <= endPage; i++) {
        html += `<span class="page-number ${i === accountsCurrentPage ? 'active' : ''}" data-page="${i}">${i}</span>`;
    }
    if (endPage < accountsTotalPages) {
        if (endPage < accountsTotalPages - 1) html += `<span class="page-number disabled">...</span>`;
        html += `<span class="page-number" data-page="${accountsTotalPages}">${accountsTotalPages}</span>`;
    }
    return html;
}

// 分页事件委托
document.addEventListener('DOMContentLoaded', () => {
    const pagination = $('accountsPagination');
    if (!pagination) return;
    pagination.addEventListener('click', (e) => {
        const target = e.target.closest('[data-page]');
        if (!target || target.classList.contains('disabled') || target.disabled) return;
        changePage(target.dataset.page);
    });
});

function changePage(direction) {
    let newPage;
    if (direction === 'prev') {
        newPage = Math.max(1, accountsCurrentPage - 1);
    } else if (direction === 'next') {
        newPage = Math.min(accountsTotalPages, accountsCurrentPage + 1);
    } else {
        newPage = parseInt(direction);
    }

    if (newPage !== accountsCurrentPage && newPage >= 1 && newPage <= accountsTotalPages) {
        loadAccounts(newPage);
    }
}

// ============================================================================
// 搜索
// ============================================================================

function searchAccounts() {
    currentEmailSearch = $('emailSearch').value.trim();
    loadAccounts(1);
}

function clearSearch() {
    $('emailSearch').value = '';
    currentEmailSearch = '';
    selectedFilterTags = [];
    filterMode = 'include';
    updateTagFilterBadge();
    loadAccounts(1);
}

function handleSearchKeyPress(event) {
    if (event.key === 'Enter') searchAccounts();
}
