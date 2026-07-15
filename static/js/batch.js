/**
 * batch.js - 批量账户操作
 */

function clearBatchForm() {
    $('batchAccounts').value = '';
}

function loadSampleData() {
    const sampleData = `example1@outlook.com----password1----client_id_here_1----refresh_token_here_1
example2@outlook.com----password2----client_id_here_2----refresh_token_here_2
example3@outlook.com----password3----client_id_here_3----refresh_token_here_3`;
    $('batchAccounts').value = sampleData;
    showNotification('示例数据已加载，请替换为真实数据', 'info');
}

function validateBatchFormat() {
    const batchText = $('batchAccounts').value.trim();
    if (!batchText) {
        showNotification('请先输入账户信息', 'warning');
        return;
    }

    const lines = batchText.split('\n').filter(line => line.trim());
    let validCount = 0;
    const invalidLines = [];

    lines.forEach((line, index) => {
        const parts = line.split('----').map(p => p.trim());
        if (parts.length === 4 && parts.every(part => part.length > 0)) {
            validCount++;
        } else {
            invalidLines.push(index + 1);
        }
    });

    if (invalidLines.length === 0) {
        showNotification(`格式验证通过！共 ${validCount} 个有效账户`, 'success');
    } else {
        showNotification(`发现 ${invalidLines.length} 行格式错误：第 ${invalidLines.join(', ')} 行`, 'error');
    }
}

async function batchAddAccounts() {
    const batchText = $('batchAccounts').value.trim();
    if (!batchText) {
        showNotification('请输入账户信息', 'warning');
        return;
    }

    const lines = batchText.split('\n').filter(line => line.trim());
    if (lines.length === 0) {
        showNotification('没有有效的账户信息', 'warning');
        return;
    }

    showBatchProgress();
    const batchBtn = $('batchAddBtn');
    batchBtn.disabled = true;
    batchBtn.innerHTML = '<span class="spinner"></span> 添加中...';

    let successCount = 0;
    let failCount = 0;
    const results = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const parts = line.split('----').map(p => p.trim());

        updateBatchProgress(i + 1, lines.length, `处理第 ${i + 1} 个账户...`);

        if (parts.length !== 4) {
            failCount++;
            results.push({
                email: parts[0] || '格式错误',
                status: 'error',
                message: '格式错误：应为 邮箱----密码----客户端ID----刷新令牌'
            });
            continue;
        }

        const [email, _password, clientId, refreshToken] = parts;

        try {
            await apiRequest('/accounts', {
                method: 'POST',
                body: JSON.stringify({
                    email: email,
                    refresh_token: refreshToken,
                    client_id: clientId
                })
            });
            successCount++;
            results.push({ email, status: 'success', message: '添加成功' });
        } catch (error) {
            failCount++;
            results.push({ email, status: 'error', message: error.message });
        }
    }

    updateBatchProgress(lines.length, lines.length, '批量添加完成！');
    showBatchResults(results);

    if (successCount > 0) {
        showNotification(`批量添加完成！成功 ${successCount} 个，失败 ${failCount} 个`, 'success');
        if (failCount === 0) {
            setTimeout(() => {
                clearBatchForm();
                showPage('accounts');
            }, 3000);
        }
    } else {
        showNotification('所有账户添加失败，请检查账户信息', 'error');
    }

    batchBtn.disabled = false;
    batchBtn.innerHTML = `${icon('layers')} 开始批量添加`;
}

function showBatchProgress() {
    $('batchProgress').classList.remove('hidden');
    $('batchResults').classList.add('hidden');
}

function hideBatchProgress() {
    $('batchProgress').classList.add('hidden');
    $('batchResults').classList.add('hidden');
}

function updateBatchProgress(current, total, message) {
    const percentage = (current / total) * 100;
    $('batchProgressFill').style.width = percentage + '%';
    $('batchProgressText').textContent = message;
    $('batchProgressCount').textContent = `${current} / ${total}`;
}

function showBatchResults(results) {
    const resultsContainer = $('batchResultsList');
    const successResults = results.filter(r => r.status === 'success');
    const errorResults = results.filter(r => r.status === 'error');

    let html = '';

    if (successResults.length > 0) {
        html += `<div class="batch-result-group ok">
            <h5>${icon('check-circle')} 成功添加 (${successResults.length})</h5>
            <ul>${successResults.map(r => `<li>• ${escapeHtml(r.email)}</li>`).join('')}</ul>
        </div>`;
    }

    if (errorResults.length > 0) {
        html += `<div class="batch-result-group fail">
            <h5>${icon('x-circle')} 添加失败 (${errorResults.length})</h5>
            <ul>${errorResults.map(r => `<li><b>• ${escapeHtml(r.email)}</b><br><small>${escapeHtml(r.message)}</small></li>`).join('')}</ul>
        </div>`;
    }

    resultsContainer.innerHTML = html;
    $('batchResults').classList.remove('hidden');
}
