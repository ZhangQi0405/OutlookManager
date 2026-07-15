/**
 * pages.js - 页面管理、路由与统一初始化
 *
 * 重构要点：
 * - 统一初始化入口（原版 load 事件 + checkAuth 双路径导致重复 loadAccounts 竞态）
 * - 导航激活状态用 data-page 属性匹配（原版靠 onclick.toString() 字符串包含判断）
 * - 修复原版 visibilitychange 中用 new Date(本地化字符串) 解析失败的 bug
 */

// 页面标题表
const PAGE_TITLES = {
    accounts: '邮箱账户管理',
    addAccount: '添加邮箱账户',
    batchAdd: '批量添加账户',
    apiDocs: 'API接口文档',
    emails: '邮件列表'
};

// 页面管理
function showPage(pageName, targetElement = null) {
    // 隐藏所有页面
    document.querySelectorAll('.page').forEach(page => page.classList.remove('active'));

    // 关闭移动端侧边栏
    closeMobileSidebar();

    // 显示指定页面
    const targetPage = $(pageName + 'Page');
    if (targetPage) targetPage.classList.add('active');

    // 更新导航状态（data-page 匹配）
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.toggle('active', item.dataset.page === pageName);
    });
    if (targetElement) targetElement.classList.add('active');

    // 更新页面标题
    $('pageTitle').textContent = PAGE_TITLES[pageName] || '';

    // 页面特定逻辑
    if (pageName === 'accounts') {
        loadAccounts(accountsCurrentPage);
    } else if (pageName === 'addAccount') {
        clearAddAccountForm();
    } else if (pageName === 'batchAdd') {
        hideBatchProgress();
    } else if (pageName === 'apiDocs') {
        initApiDocs();
    } else if (pageName === 'emails') {
        // 每次进入邮件页（含从账户列表重新点开）强制拉最新，跳过后端列表缓存
        loadEmails(true);
    }
}

// URL hash 路由处理；返回是否匹配到路由
function handleUrlRouting() {
    const hash = window.location.hash;

    if (hash.startsWith('#/emails/')) {
        const emailId = decodeURIComponent(hash.replace('#/emails/', ''));
        if (emailId) {
            currentAccount = emailId;
            currentEmailPage = 1;
            const badge = $('currentAccountEmail');
            if (badge) badge.querySelector('span').textContent = emailId;
            $('emailsNav').classList.remove('hidden');
            showPage('emails');
            return true;
        }
    }
    return false;
}

// 监听浏览器返回按钮
window.addEventListener('popstate', function () {
    if (getToken()) handleUrlRouting();
});

// ============================================================================
// 统一初始化（脚本 defer 加载，DOM 已就绪）
// ============================================================================

document.addEventListener('DOMContentLoaded', function () {
    // 恢复缓存的用户名显示（checkAuth 异步校验前先展示）
    const cachedName = getUsername();
    if (cachedName) updateSidebarUserInfo(cachedName);

    // 鉴权检查 → 成功后由 onLoginSuccess 统一进入应用（含 hash 路由处理）
    checkAuth();
});

// ============================================================================
// 键盘快捷键
// ============================================================================

document.addEventListener('keydown', function (e) {
    // Ctrl/Cmd + R: 在邮件页刷新邮件（拦截浏览器刷新）
    if ((e.ctrlKey || e.metaKey) && e.key === 'r' && currentAccount
        && $('emailsPage').classList.contains('active')) {
        e.preventDefault();
        refreshEmails();
        return;
    }

    // Escape: 关闭最上层的模态框/菜单
    if (e.key === 'Escape') {
        closeAllFilterDropdowns();
        hideContextMenu();
        ['emailModal', 'tagsModal', 'confirmDeleteModal', 'tagFilterModal', 'presetTagsModal'].forEach(id => {
            const m = $(id);
            if (m && !m.classList.contains('hidden')) m.classList.add('hidden');
        });
        return;
    }

    // Ctrl/Cmd + F: 聚焦当前页面的搜索框
    if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        const searchInput = $('emailsPage').classList.contains('active')
            ? $('emailSearchInput')
            : $('emailSearch');
        if (searchInput && searchInput.offsetParent !== null) {
            e.preventDefault();
            searchInput.focus();
        }
    }
});

// 模态框点击遮罩关闭（统一处理小模态框）
document.addEventListener('DOMContentLoaded', () => {
    ['tagsModal', 'confirmDeleteModal', 'tagFilterModal', 'presetTagsModal'].forEach(id => {
        const modal = $(id);
        if (modal) {
            modal.addEventListener('click', function (e) {
                if (e.target === this) this.classList.add('hidden');
            });
        }
    });
});

// ============================================================================
// 页面可见性变化：超过 5 分钟自动刷新（用数字时间戳，修复原版日期解析 bug）
// ============================================================================

document.addEventListener('visibilitychange', function () {
    if (!document.hidden && currentAccount && lastUpdateTimestamp > 0
        && $('emailsPage').classList.contains('active')) {
        const diffMinutes = (Date.now() - lastUpdateTimestamp) / 60000;
        if (diffMinutes > 5) {
            showNotification('检测到数据可能过期，正在刷新...', 'info', '', 2000);
            setTimeout(() => refreshEmails(), 800);
        }
    }
});
