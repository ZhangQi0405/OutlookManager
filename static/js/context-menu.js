/**
 * context-menu.js - 右键菜单和复制辅助功能
 */

// 显示账户右键菜单
function showAccountContextMenu(event, emailId) {
    event.preventDefault();
    event.stopPropagation();

    contextMenuTarget = emailId;
    const contextMenu = $('contextMenu');
    contextMenu.classList.remove('hidden');

    // 边缘防溢出定位
    const menuW = contextMenu.offsetWidth || 180;
    const menuH = contextMenu.offsetHeight || 160;
    const x = Math.min(event.clientX, window.innerWidth - menuW - 8);
    const y = Math.min(event.clientY, window.innerHeight - menuH - 8);
    contextMenu.style.left = x + 'px';
    contextMenu.style.top = y + 'px';

    setTimeout(() => {
        document.addEventListener('click', hideContextMenu, { once: true });
    }, 10);
}

// 隐藏右键菜单
function hideContextMenu() {
    $('contextMenu').classList.add('hidden');
    contextMenuTarget = null;
}

// 在新标签页中打开
function openInNewTab() {
    if (contextMenuTarget) {
        const url = `${window.location.origin}/#/emails/${encodeURIComponent(contextMenuTarget)}`;
        window.open(url, '_blank');
    }
    hideContextMenu();
}

// 复制账户链接
function copyAccountLink() {
    if (contextMenuTarget) {
        const url = `${window.location.origin}/#/emails/${encodeURIComponent(contextMenuTarget)}`;
        copyTextToClipboard(url, '链接已复制到剪贴板');
    }
    hideContextMenu();
}

// 通用剪贴板复制（含降级方案）
function copyTextToClipboard(text, successMsg) {
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(() => {
            showNotification(successMsg, 'success');
        }).catch(() => fallbackCopyText(text, successMsg));
    } else {
        fallbackCopyText(text, successMsg);
    }
}

function fallbackCopyText(text, successMsg) {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.opacity = '0';
    document.body.appendChild(textArea);
    textArea.select();
    try {
        document.execCommand('copy');
        showNotification(successMsg || '已复制到剪贴板', 'success');
    } catch (err) {
        showNotification('复制失败，请手动复制', 'error');
    }
    document.body.removeChild(textArea);
}

// 从右键菜单编辑标签
function contextEditTags() {
    if (contextMenuTarget) {
        const account = accounts.find(acc => acc.email_id === contextMenuTarget);
        if (account) {
            editAccountTags(contextMenuTarget, account.tags || []);
        }
    }
    hideContextMenu();
}

// 从右键菜单删除账户
function contextDeleteAccount() {
    if (contextMenuTarget) {
        deleteAccount(contextMenuTarget);
    }
    hideContextMenu();
}

// 邮件导航右键：新窗口打开当前账户邮件
function showEmailsContextMenu(event) {
    if (!currentAccount) return;
    event.preventDefault();
    event.stopPropagation();
    const url = `${window.location.origin}/#/emails/${encodeURIComponent(currentAccount)}`;
    window.open(url, '_blank');
}

// 复制邮箱地址（邮件页顶部徽章）
function copyEmailAddress(emailAddress) {
    const cleanEmail = (emailAddress || '').trim();
    if (!cleanEmail) {
        showNotification('邮箱地址为空', 'error');
        return;
    }

    copyTextToClipboard(cleanEmail, `邮箱地址已复制: ${cleanEmail}`);

    const emailElement = $('currentAccountEmail');
    if (emailElement) {
        emailElement.classList.add('copy-success');
        setTimeout(() => emailElement.classList.remove('copy-success'), 400);
    }
}
