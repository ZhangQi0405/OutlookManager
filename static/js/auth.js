/**
 * auth.js - 用户登录/注册逻辑
 */

// ============================================================================
// Token 工具函数
// ============================================================================

function getToken() {
    return localStorage.getItem('auth_token');
}

function setToken(token) {
    localStorage.setItem('auth_token', token);
}

function removeToken() {
    localStorage.removeItem('auth_token');
    localStorage.removeItem('auth_username');
}

function getUsername() {
    return localStorage.getItem('auth_username');
}

function setUsername(username) {
    localStorage.setItem('auth_username', username);
}

// ============================================================================
// 页面切换
// ============================================================================

function showAuthPage() {
    const authPage = $('authPage');
    const appContainer = $('appContainer');
    if (authPage) authPage.style.display = 'flex';
    if (appContainer) appContainer.style.display = 'none';
}

function showAppPage() {
    const authPage = $('authPage');
    const appContainer = $('appContainer');
    if (authPage) authPage.style.display = 'none';
    if (appContainer) appContainer.style.display = 'flex';
}

function switchToLogin() {
    $('loginForm').classList.remove('hidden');
    $('registerForm').classList.add('hidden');
    clearAuthErrors();
}

function switchToRegister() {
    $('loginForm').classList.add('hidden');
    $('registerForm').classList.remove('hidden');
    clearAuthErrors();
}

function clearAuthErrors() {
    document.querySelectorAll('.auth-error').forEach(el => el.textContent = '');
}

// ============================================================================
// 登录
// ============================================================================

async function login() {
    const username = $('loginUsername').value.trim();
    const password = $('loginPassword').value.trim();

    if (!username || !password) {
        $('loginError').textContent = '请输入用户名和密码';
        return;
    }

    const btn = $('loginBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 登录中...';

    try {
        const response = await fetch('/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });

        const data = await response.json();

        if (!response.ok) {
            $('loginError').textContent = data.detail || '登录失败';
            return;
        }

        setToken(data.access_token);
        setUsername(data.username);
        onLoginSuccess(data.username);

    } catch (error) {
        $('loginError').textContent = '网络错误，请稍后重试';
    } finally {
        btn.disabled = false;
        btn.innerHTML = `登录系统 ${icon('arrow-right')}`;
    }
}

// ============================================================================
// 注册
// ============================================================================

async function register() {
    const username = $('registerUsername').value.trim();
    const password = $('registerPassword').value.trim();
    const confirmPassword = $('registerConfirmPassword').value.trim();

    if (!username || !password || !confirmPassword) {
        $('registerError').textContent = '请填写所有字段';
        return;
    }
    if (username.length < 3) {
        $('registerError').textContent = '用户名至少需要3个字符';
        return;
    }
    if (password.length < 6) {
        $('registerError').textContent = '密码至少需要6个字符';
        return;
    }
    if (password !== confirmPassword) {
        $('registerError').textContent = '两次密码输入不一致';
        return;
    }

    const btn = $('registerBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> 注册中...';

    try {
        const response = await fetch('/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username, password })
        });

        const data = await response.json();

        if (!response.ok) {
            $('registerError').textContent = data.detail || '注册失败';
            return;
        }

        setToken(data.access_token);
        setUsername(data.username);
        onLoginSuccess(data.username);

    } catch (error) {
        $('registerError').textContent = '网络错误，请稍后重试';
    } finally {
        btn.disabled = false;
        btn.innerHTML = `完成注册 ${icon('check')}`;
    }
}

// ============================================================================
// 登录成功/注销
// ============================================================================

function onLoginSuccess(username) {
    updateSidebarUserInfo(username);
    showAppPage();
    loadPresetTags();
    // 登录成功后处理 URL hash 路由（如 #/emails/xxx）；无路由则进账户页
    if (!handleUrlRouting()) {
        showPage('accounts');
    }
}

function logout() {
    removeToken();
    currentAccount = null;
    showAuthPage();
    $('loginUsername').value = '';
    $('loginPassword').value = '';
    clearAuthErrors();
    switchToLogin();
}

// ============================================================================
// 启动鉴权检查
// ============================================================================

async function checkAuth() {
    const token = getToken();
    if (!token) {
        showAuthPage();
        return;
    }

    try {
        const response = await fetch('/auth/me', {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (response.ok) {
            const user = await response.json();
            setUsername(user.username);
            onLoginSuccess(user.username);
        } else {
            removeToken();
            showAuthPage();
        }
    } catch (error) {
        removeToken();
        showAuthPage();
    }
}

// 回车键支持
function handleLoginKeyPress(event) {
    if (event.key === 'Enter') login();
}

function handleRegisterKeyPress(event) {
    if (event.key === 'Enter') register();
}
