/**
 * tags.js - 标签管理（筛选模态框、预设标签、账户标签编辑）
 *
 * 重构要点：标签渲染改用 DOM API + 事件委托（原版 inline onclick 拼接标签名，
 * 含引号的标签会直接破坏 HTML 结构），全量转义。
 */

// ============================================================
// 全局状态
// ============================================================
let presetTags = [];
let selectedFilterTags = [];
let filterMode = 'include'; // 'include' | 'exclude'

// ============================================================
// 预设标签 API
// ============================================================

async function loadPresetTags() {
    try {
        const data = await apiRequest('/tags/preset');
        presetTags = data.tags || [];
    } catch (e) {
        presetTags = [];
    }
}

async function savePresetTagsToServer() {
    try {
        await apiRequest('/tags/preset', {
            method: 'PUT',
            body: JSON.stringify({ tags: presetTags })
        });
        showSuccess('预设标签已保存');
    } catch (e) {
        showError('保存预设标签失败: ' + e.message);
    }
}

// ============================================================
// 标签筛选模态框
// ============================================================

function openTagFilterModal() {
    // 收集所有账户已有标签 + 预设标签，去重排序
    const accountTags = [];
    accounts.forEach(acc => {
        (acc.tags || []).forEach(t => {
            if (!accountTags.includes(t)) accountTags.push(t);
        });
    });
    const allTags = [...new Set([...presetTags, ...accountTags])].sort();

    renderTagFilterModal(allTags);
    $('tagFilterModal').classList.remove('hidden');
}

function renderTagFilterModal(allTags) {
    const container = $('tagFilterList');
    container.textContent = '';

    if (!allTags || allTags.length === 0) {
        const p = document.createElement('p');
        p.className = 'placeholder';
        p.textContent = '暂无可用标签，请先为账户添加标签或配置预设标签';
        container.appendChild(p);
        return;
    }

    const frag = document.createDocumentFragment();
    allTags.forEach(tag => {
        const el = document.createElement('div');
        el.className = 'tag-filter-item' + (selectedFilterTags.includes(tag) ? ' selected' : '');
        el.innerHTML = `${icon('tag')}<span></span>`;
        el.querySelector('span').textContent = tag;
        el.addEventListener('click', () => toggleFilterTag(tag, el));
        frag.appendChild(el);
    });
    container.appendChild(frag);
}

function toggleFilterTag(tag, el) {
    const idx = selectedFilterTags.indexOf(tag);
    if (idx === -1) {
        selectedFilterTags.push(tag);
        el.classList.add('selected');
    } else {
        selectedFilterTags.splice(idx, 1);
        el.classList.remove('selected');
    }
    updateTagFilterBadge();
}

function applyTagFilter(mode) {
    filterMode = mode;
    closeTagFilterModal();
    updateTagFilterBadge();
    loadAccounts(1);
}

function clearTagFilter() {
    selectedFilterTags = [];
    filterMode = 'include';
    updateTagFilterBadge();
    loadAccounts(1);
}

function updateTagFilterBadge() {
    const badge = $('tagFilterBadge');
    const btn = $('tagFilterBtn');
    if (!badge || !btn) return;

    if (selectedFilterTags.length === 0) {
        badge.classList.add('hidden');
        btn.classList.remove('btn-primary');
        btn.classList.add('btn-secondary');
    } else {
        badge.classList.remove('hidden');
        badge.textContent = selectedFilterTags.length;
        btn.classList.remove('btn-secondary');
        btn.classList.add('btn-primary');
    }

    // 已选标签 chips 区域（DOM API 构建）
    const tagChips = $('activeFilterTags');
    if (!tagChips) return;
    tagChips.textContent = '';

    if (selectedFilterTags.length === 0) return;

    const modeChip = document.createElement('span');
    modeChip.className = `mode-chip ${filterMode}`;
    modeChip.textContent = (filterMode === 'include' ? '包含' : '排除') + '：';
    tagChips.appendChild(modeChip);

    selectedFilterTags.forEach(t => {
        const chip = document.createElement('span');
        chip.className = 'tag-badge clickable';
        const label = document.createElement('span');
        label.textContent = t;
        const closeIcon = document.createElement('button');
        closeIcon.innerHTML = icon('x');
        chip.append(label, closeIcon);
        chip.title = '点击移除该标签';
        chip.addEventListener('click', () => removeActiveFilterTag(t));
        tagChips.appendChild(chip);
    });

    const clearBtn = document.createElement('button');
    clearBtn.className = 'btn btn-outline btn-sm';
    clearBtn.innerHTML = `${icon('x-circle')} 清除筛选`;
    clearBtn.addEventListener('click', clearTagFilter);
    tagChips.appendChild(clearBtn);
}

function removeActiveFilterTag(tag) {
    const idx = selectedFilterTags.indexOf(tag);
    if (idx !== -1) selectedFilterTags.splice(idx, 1);
    updateTagFilterBadge();
    loadAccounts(1);
}

function closeTagFilterModal() {
    $('tagFilterModal').classList.add('hidden');
}

// ============================================================
// 预设标签管理模态框
// ============================================================

function openPresetTagsModal() {
    renderPresetTagsModal();
    $('presetTagsModal').classList.remove('hidden');
}

function renderPresetTagsModal() {
    const list = $('presetTagsList');
    list.textContent = '';

    if (presetTags.length === 0) {
        const p = document.createElement('p');
        p.className = 'placeholder';
        p.textContent = '暂无预设标签';
        list.appendChild(p);
        return;
    }

    const frag = document.createDocumentFragment();
    presetTags.forEach((tag, idx) => {
        const chip = document.createElement('span');
        chip.className = 'tag-badge';
        const label = document.createElement('span');
        label.textContent = tag;
        const del = document.createElement('button');
        del.innerHTML = icon('x');
        del.title = '删除';
        del.addEventListener('click', () => removePresetTag(idx));
        chip.append(label, del);
        frag.appendChild(chip);
    });
    list.appendChild(frag);
}

function addPresetTag() {
    const input = $('newPresetTag');
    const tag = input.value.trim();
    if (!tag) { showNotification('标签名称不能为空', 'warning'); return; }
    if (presetTags.includes(tag)) { showNotification('该预设标签已存在', 'warning'); return; }
    presetTags.push(tag);
    input.value = '';
    renderPresetTagsModal();
}

function removePresetTag(idx) {
    presetTags.splice(idx, 1);
    renderPresetTagsModal();
}

async function saveAndClosePresetTagsModal() {
    await savePresetTagsToServer();
    closePresetTagsModal();
}

function closePresetTagsModal() {
    $('presetTagsModal').classList.add('hidden');
}

// ============================================================
// 账户标签管理模态框（含预设标签快选）
// ============================================================

function editAccountTags(emailId, tags) {
    currentEditAccount = emailId;
    currentEditTags = Array.isArray(tags) ? [...tags] : [];

    const titleEl = $('tagsModalTitle');
    if (titleEl) {
        titleEl.innerHTML = `${icon('tag')} <span></span>`;
        titleEl.querySelector('span').textContent = `管理 ${emailId} 的标签`;
    }

    renderCurrentTags();
    renderPresetTagsInModal();
    $('tagsModal').classList.remove('hidden');
}

// 渲染账户当前标签
function renderCurrentTags() {
    const tagsList = $('currentTagsList');
    tagsList.textContent = '';

    if (currentEditTags.length === 0) {
        const p = document.createElement('p');
        p.className = 'placeholder';
        p.textContent = '暂无标签';
        tagsList.appendChild(p);
        return;
    }

    const frag = document.createDocumentFragment();
    currentEditTags.forEach((tag, idx) => {
        const chip = document.createElement('span');
        chip.className = 'tag-badge';
        const label = document.createElement('span');
        label.textContent = tag;
        const del = document.createElement('button');
        del.innerHTML = icon('x');
        del.title = '删除标签';
        del.addEventListener('click', () => removeTagByIndex(idx));
        chip.append(label, del);
        frag.appendChild(chip);
    });
    tagsList.appendChild(frag);
}

// 渲染预设标签快选区
function renderPresetTagsInModal() {
    const container = $('presetTagsQuickPick');
    if (!container) return;
    container.textContent = '';

    if (presetTags.length === 0) {
        const p = document.createElement('p');
        p.className = 'placeholder';
        p.textContent = '暂无预设标签（可在账户页点击"预设标签"按钮添加）';
        container.appendChild(p);
        return;
    }

    const frag = document.createDocumentFragment();
    presetTags.forEach(tag => {
        const isAdded = currentEditTags.includes(tag);
        const chip = document.createElement('button');
        chip.className = 'tag-badge clickable' + (isAdded ? ' is-added' : '');
        chip.title = isAdded ? '已添加' : '点击添加到账户标签';
        const label = document.createElement('span');
        label.textContent = tag + (isAdded ? ' ✓' : '');
        chip.appendChild(label);
        if (!isAdded) chip.addEventListener('click', () => quickAddPresetTag(tag));
        frag.appendChild(chip);
    });
    container.appendChild(frag);
}

function quickAddPresetTag(tag) {
    if (currentEditTags.includes(tag)) return;
    if (currentEditTags.length >= 5) { showNotification('每个账户最多添加 5 个标签', 'warning'); return; }
    currentEditTags.push(tag);
    renderCurrentTags();
    renderPresetTagsInModal();
}

// 添加新标签（手动输入）
function addTag() {
    const newTagInput = $('newTag');
    const newTag = newTagInput.value.trim();
    if (!newTag) { showNotification('标签名称不能为空', 'warning'); return; }
    if (currentEditTags.includes(newTag)) { showNotification('标签已存在', 'warning'); return; }
    if (currentEditTags.length >= 5) { showNotification('每个账户最多添加 5 个标签', 'warning'); return; }
    currentEditTags.push(newTag);
    newTagInput.value = '';
    renderCurrentTags();
    renderPresetTagsInModal();
}

function removeTag(tag) {
    currentEditTags = currentEditTags.filter(t => t !== tag);
    renderCurrentTags();
    renderPresetTagsInModal();
}

function removeTagByIndex(idx) {
    currentEditTags.splice(idx, 1);
    renderCurrentTags();
    renderPresetTagsInModal();
}

function closeTagsModal() {
    $('tagsModal').classList.add('hidden');
    currentEditAccount = null;
    currentEditTags = [];
}

async function saveAccountTags() {
    if (!currentEditAccount) { closeTagsModal(); return; }
    try {
        await apiRequest(`/accounts/${encodeURIComponent(currentEditAccount)}/tags`, {
            method: 'PUT',
            body: JSON.stringify({ tags: currentEditTags })
        });
        showSuccess('标签更新成功');
        closeTagsModal();
        loadAccounts(accountsCurrentPage);
    } catch (error) {
        showError('更新标签失败: ' + error.message);
    }
}
