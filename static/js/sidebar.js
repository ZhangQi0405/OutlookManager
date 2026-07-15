/**
 * sidebar.js - 侧边栏交互
 */

// 侧边栏折叠/展开（桌面端）
function toggleSidebar() {
    const sidebar = $('sidebar');
    if (!sidebar) return;

    if (isMobile()) {
        closeMobileSidebar();
    } else {
        sidebar.classList.toggle('collapsed');
    }
}

// 判断是否为移动端
function isMobile() {
    return window.innerWidth <= 768;
}

// 移动端：打开/关闭侧边栏
function toggleMobileSidebar() {
    const sidebar = $('sidebar');
    const overlay = $('sidebarOverlay');
    if (!sidebar || !overlay) return;

    if (sidebar.classList.contains('mobile-open')) {
        closeMobileSidebar();
    } else {
        sidebar.classList.add('mobile-open');
        overlay.classList.add('active');
    }
}

// 移动端：关闭侧边栏
function closeMobileSidebar() {
    const sidebar = $('sidebar');
    const overlay = $('sidebarOverlay');
    if (sidebar) sidebar.classList.remove('mobile-open');
    if (overlay) overlay.classList.remove('active');
}

// 窗口 resize 时清理移动端状态（防抖，避免高频触发）
let _resizeTimer = null;
window.addEventListener('resize', function () {
    clearTimeout(_resizeTimer);
    _resizeTimer = setTimeout(() => {
        if (!isMobile()) closeMobileSidebar();
    }, 150);
}, { passive: true });

// 更新侧边栏底部用户信息
function updateSidebarUserInfo(username) {
    const avatarEl = $('sidebarUserAvatar');
    const nameEl = $('sidebarUsername');
    if (avatarEl) avatarEl.textContent = username ? username.charAt(0).toUpperCase() : '?';
    if (nameEl) nameEl.textContent = username || '';
}

// 切换用户菜单弹出
function toggleUserMenu(event) {
    if (event) event.stopPropagation();
    const menu = $('userPopupMenu');
    if (menu) menu.classList.toggle('hidden');
}

// 点击外部关闭用户菜单
document.addEventListener('click', function (event) {
    const menu = $('userPopupMenu');
    const container = $('sidebarUserContainer');
    if (menu && !menu.classList.contains('hidden')) {
        if (container && !container.contains(event.target)) {
            menu.classList.add('hidden');
        }
    }
});
