/**
 * BookmarkVault Popup 控制器
 */

// ====== 状态 ======
let currentVaultId = null;
let currentVaultData = null;
let countdownTimer = null;

// ====== 环境检测 ======
function isBookmarksApiAvailable() {
  try {
    const api = typeof chrome !== 'undefined' ? chrome : (typeof browser !== 'undefined' ? browser : null);
    return !!(api && api.bookmarks && typeof api.bookmarks.getTree === 'function');
  } catch (e) {
    return false;
  }
}

// ====== 初始化 ======
document.addEventListener('DOMContentLoaded', async () => {
  await I18n.init();
  if (!isBookmarksApiAvailable()) {
    showView('viewUnsupported');
    document.getElementById('btnAddVault').style.display = 'none';
    document.getElementById('btnOpenOptions').addEventListener('click', () => {
      chrome.runtime.openOptionsPage();
    });
    return;
  }
  setupEventListeners();
  await loadVaultList();
});

// ====== 视图管理 ======
function showView(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// ====== 加载保险箱列表 ======
async function loadVaultList() {
  const vaults = await VaultManager.listVaults();

  if (vaults.length === 0) {
    showView('viewEmpty');
    return;
  }

  showView('viewList');
  const container = document.getElementById('vaultList');
  container.innerHTML = '';

  for (const vault of vaults) {
    const isLocked = vault.status === 'locked';
    const lockStatus = await VaultManager.checkLock(vault.id);

    const card = document.createElement('div');
    card.className = `vault-card ${isLocked ? '' : 'unlocked'}`;
    card.innerHTML = `
      <div class="vault-header">
        <div class="vault-title">
          <span class="vault-icon">${isLocked ? '🔒' : '🔓'}</span>
          <span class="vault-name">${escHtml(vault.vaultName)}</span>
        </div>
      </div>
      <div class="vault-folder">📁 ${escHtml(vault.folderName)}</div>
      <div class="vault-badges">
        <span class="badge ${isLocked ? 'badge-locked' : 'badge-unlocked'}">
          ${isLocked
            ? (lockStatus.locked ? `⏳ ${t('tempLocked')}` : `🔒 ${t('locked')}`)
            : `✓ ${t('unlocked')}`}
        </span>
        ${vault.webAuthnEnabled ? `<span class="badge badge-biometric">👆 ${t('badgeBiometricShort')}</span>` : ''}
      </div>
      <div class="vault-actions">
        ${isLocked
          ? `<button class="btn btn-primary btn-sm" data-id="${vault.id}" data-action="unlock">🔓 ${t('unlock')}</button>
             <button class="btn btn-secondary btn-sm" data-id="${vault.id}" data-action="manage">${t('manage')}</button>`
          : `<button class="btn btn-success btn-sm" data-id="${vault.id}" data-action="view">${t('viewBookmarks')}</button>
             <button class="btn btn-secondary btn-sm" data-id="${vault.id}" data-action="lock">🔒 ${t('lock')}</button>
             <button class="btn btn-secondary btn-sm" data-id="${vault.id}" data-action="manage">${t('manage')}</button>`
        }
      </div>
    `;
    container.appendChild(card);
  }

  container.querySelectorAll('[data-action]').forEach(btn => {
    btn.addEventListener('click', handleVaultAction);
  });
}

async function handleVaultAction(e) {
  const action = e.target.dataset.action;
  const vaultId = e.target.dataset.id;

  if (action === 'unlock') {
    await openUnlockView(vaultId);
  } else if (action === 'view') {
    await openBookmarksView(vaultId);
  } else if (action === 'lock') {
    await openLockConfirmModal(vaultId);
  } else if (action === 'manage') {
    await openManageModal(vaultId);
  }
}

// ====== 锁定确认（需要密码）======
async function openLockConfirmModal(vaultId) {
  currentVaultId = vaultId;
  currentVaultData = await Storage.getVault(vaultId);
  document.getElementById('lockConfirmPwd').value = '';
  document.getElementById('lockConfirmError').textContent = '';
  document.getElementById('lockConfirmName').textContent = currentVaultData.vaultName;

  // 根据备份模式更新提示
  const settings = await BackupManager.getBackupSettings(vaultId);
  const backupInfo = document.getElementById('lockBackupInfo');
  if (settings.mode === 'manual') {
    backupInfo.innerHTML = `💾 <strong>${t('backupManualModeLabel')}</strong>${t('backupManualModeDesc')}`;
  } else {
    backupInfo.innerHTML = `💾 <strong>${t('backupAutoModeLabel')}</strong> ${t('backupAutoInfo')}`;
  }

  document.getElementById('modalLockConfirm').classList.add('visible');
}

async function doLockVault() {
  const password = document.getElementById('lockConfirmPwd').value;
  if (!password) { showToast(t('toastEnterPasswordToLock'), 'warning'); return; }

  const valid = await CryptoEngine.verifyPassword(password, currentVaultData.passwordHash);
  if (!valid) {
    document.getElementById('lockConfirmError').textContent = t('errPasswordWrong');
    return;
  }

  const btn = document.getElementById('btnConfirmLock');
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner"></div> ${t('lockSpinnerPreparing')}`;

  try {
    // 1. 先获取书签快照用于备份
    const subTree = await BookmarkManager.getSubTree(currentVaultData.folderId);
    if (!subTree) throw new Error(t('errReadBookmarkFolder'));
    const snapshot = BookmarkManager.snapshotSubTree(subTree);

    // 2. 根据备份模式执行备份
    const settings = await BackupManager.getBackupSettings(currentVaultId);
    let backupResult;

    if (settings.mode === 'manual') {
      // 手动模式：弹出保存对话框让用户选位置
      btn.innerHTML = `<div class="spinner"></div> ${t('lockSpinnerWaitingLocation')}`;
      backupResult = await BackupManager.exportSnapshotManual(snapshot, currentVaultId, currentVaultData.vaultName);
    } else {
      // 自动模式：保存到扩展存储和下载文件夹
      btn.innerHTML = `<div class="spinner"></div> ${t('lockSpinnerAutoSave')}`;
      backupResult = await BackupManager.exportSnapshotSmart(snapshot, currentVaultId, currentVaultData.vaultName);
    }

    if (!backupResult.success) {
      if (backupResult.error === 'user_cancelled') {
        showToast(t('toastLockCancelledNoBackup'), 'warning');
        document.getElementById('modalLockConfirm').classList.remove('visible');
        return;
      }
      throw new Error(t('errBackupExportPrefix') + backupResult.error);
    }

    // 3. 执行锁定（双重验证已在 _doLock 中完成）
    btn.innerHTML = `<div class="spinner"></div> ${t('lockSpinnerEncrypting')}`;
    const lockResult = await VaultManager.lock(currentVaultId, password, true); // true = skipBackup，因为已经备份过了
    if (!lockResult.success) {
      throw new Error(lockResult.error || t('lockOperationFailed'));
    }

    document.getElementById('modalLockConfirm').classList.remove('visible');

    // 4. 显示备份路径信息
    if (backupResult.skipped) {
      showToast(t('toastLockedNoBookmarkChange'), 'success');
    } else if (backupResult.folderPath && backupResult.command) {
      // 显示包含路径的提示
      showBackupLocationToast(backupResult.folderPath, backupResult.command);
    } else {
      showToast(t('toastLockedBookmarksHidden'), 'success');
    }

    await loadVaultList();
  } catch (e) {
    showToast(t('errLockFailedPrefix') + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = t('confirmLock');
  }
}

// 显示备份位置提示（带终端命令）
function showBackupLocationToast(folderPath, command) {
  const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const bgColor = isDark ? '#0a0a0a' : '#ffffff';
  const textColor = isDark ? '#ffffff' : '#000000';
  const subTextColor = isDark ? '#a0a0a0' : '#666666';
  const codeBg = isDark ? '#141414' : '#f5f5f5';
  const borderColor = isDark ? '#2a2a2a' : '#e0e0e0';
  
  const toast = document.createElement('div');
  toast.style.cssText = `
    position: fixed;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    background: ${bgColor};
    color: ${textColor};
    padding: 16px 20px;
    border-radius: 12px;
    font-size: 13px;
    line-height: 1.6;
    z-index: 10000;
    max-width: 90vw;
    width: 400px;
    box-shadow: 0 8px 32px rgba(0,0,0,0.3);
    border: 1px solid ${borderColor};
  `;
  const copyTitle = escHtml(t('backupToastCopyCommandTitle'));
  const closeLabel = escHtml(t('close'));
  toast.innerHTML = `
    <div style="margin-bottom: 10px; font-weight: 600;">${escHtml(t('backupToastLockedTitle'))}</div>
    <div style="color: ${subTextColor}; margin-bottom: 8px; font-size: 12px;">
      ${escHtml(t('backupToastPathLabel'))}
    </div>
    <div style="background: ${codeBg}; padding: 10px 12px; border-radius: 8px; margin-bottom: 12px; font-family: 'SF Mono', monospace; font-size: 12px; word-break: break-all; border: 1px solid ${borderColor};">
      ${folderPath}
    </div>
    <div style="color: ${subTextColor}; margin-bottom: 8px; font-size: 12px;">
      ${escHtml(t('backupToastTerminalLabel'))}
    </div>
    <div style="background: ${codeBg}; padding: 10px 12px; border-radius: 8px; margin-bottom: 12px; font-family: 'SF Mono', monospace; font-size: 12px; word-break: break-all; cursor: pointer; border: 1px solid ${borderColor};" onclick="navigator.clipboard.writeText('${command.replace(/'/g, "\\'")}')" title="${copyTitle}">
      ${command}
      <span style="float: right; opacity: 0.5;">📋</span>
    </div>
    <div style="text-align: center;">
      <button onclick="this.parentElement.parentElement.remove()" style="background: ${isDark ? '#ffffff' : '#000000'}; color: ${isDark ? '#000000' : '#ffffff'}; border: none; padding: 8px 20px; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 500;">${closeLabel}</button>
    </div>
  `;
  document.body.appendChild(toast);

  // 8秒后自动关闭
  setTimeout(() => {
    if (toast.parentElement) toast.remove();
  }, 8000);
}

// ====== 解锁视图 ======
async function openUnlockView(vaultId) {
  const vault = await Storage.getVault(vaultId);
  currentVaultId = vaultId;
  currentVaultData = vault;

  document.getElementById('unlockName').textContent = vault.vaultName;
  document.getElementById('unlockFolder').textContent = '📁 ' + vault.folderName;
  document.getElementById('unlockPassword').value = '';
  document.getElementById('attemptWarning').classList.remove('visible');
  document.getElementById('lockWarning').classList.remove('visible');

  const hintEl = document.getElementById('unlockHint');
  hintEl.textContent = vault.hint ? `${t('hintPrefix')}${vault.hint}` : '';

  // 指纹支持
  const biometricBtn = document.getElementById('btnBiometric');
  const biometricDivider = document.getElementById('biometricDivider');
  const biometricSupported = await WebAuthnManager.isSupported();

  if (vault.webAuthnEnabled && biometricSupported) {
    biometricBtn.style.display = 'flex';
    biometricDivider.style.display = 'flex';
  } else {
    biometricBtn.style.display = 'none';
    biometricDivider.style.display = 'none';
  }

  await checkAndShowLock(vaultId);
  showView('viewUnlock');
}

async function checkAndShowLock(vaultId) {
  const lockStatus = await VaultManager.checkLock(vaultId);
  const lockWarning = document.getElementById('lockWarning');
  const passwordGroup = document.getElementById('passwordGroup');
  const btnUnlock = document.getElementById('btnUnlock');

  if (lockStatus.locked) {
    lockWarning.classList.add('visible');
    passwordGroup.style.opacity = '0.4';
    btnUnlock.disabled = true;
    startCountdown(lockStatus.remaining, vaultId);
  } else {
    lockWarning.classList.remove('visible');
    passwordGroup.style.opacity = '1';
    btnUnlock.disabled = false;
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
  }
}

function startCountdown(seconds, vaultId) {
  if (countdownTimer) clearInterval(countdownTimer);
  let remaining = seconds;
  updateCountdownDisplay(remaining);
  countdownTimer = setInterval(async () => {
    remaining--;
    if (remaining <= 0) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      await checkAndShowLock(vaultId);
    } else {
      updateCountdownDisplay(remaining);
    }
  }, 1000);
}

function updateCountdownDisplay(seconds) {
  const el = document.getElementById('lockCountdown');
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  el.textContent = `${mins.toString().padStart(2,'0')}:${secs.toString().padStart(2,'0')}`;
}

// ====== 执行解锁 ======
async function doUnlock() {
  const password = document.getElementById('unlockPassword').value;
  if (!password) { showToast(t('toastEnterPassword'), 'warning'); return; }

  const btn = document.getElementById('btnUnlock');
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner"></div> ${t('unlockRestoringSpinner')}`;

  const result = await VaultManager.unlock(currentVaultId, password);

  btn.disabled = false;
  btn.textContent = t('unlockVaultSubmit');

  if (result.success) {
    document.getElementById('attemptWarning').classList.remove('visible');
    showToast(t('toastUnlockSuccess'), 'success');
    await openBookmarksView(currentVaultId);
  } else if (result.locked) {
    await checkAndShowLock(currentVaultId);
  } else if (result.error === 'wrong_password') {
    const warning = document.getElementById('attemptWarning');
    let msg = tf('wrongPasswordAttempts', { count: result.count });
    if (result.lockSeconds > 0) {
      const mins = Math.floor(result.lockSeconds / 60);
      const secs = result.lockSeconds % 60;
      const duration = mins > 0 ? tf('durationMinutes', { n: mins }) : tf('durationSeconds', { n: secs });
      msg += tf('lockedForDuration', { duration });
      await checkAndShowLock(currentVaultId);
    }
    warning.textContent = msg;
    warning.classList.add('visible');
    document.getElementById('unlockPassword').classList.add('error');
    setTimeout(() => document.getElementById('unlockPassword').classList.remove('error'), 500);
  }
}

// ====== 指纹解锁 ======
async function doBiometricUnlock() {
  const btn = document.getElementById('btnBiometric');
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner"></div> ${t('biometricSpinner')}`;

  const result = await WebAuthnManager.authenticate(currentVaultId);

  btn.disabled = false;
  btn.innerHTML = `<span class="biometric-icon">*</span>${t('useBiometricFaceId')}`;

  if (result.success) {
    // WebAuthn 验证通过后，调用 unlockWithBiometric
    const unlockResult = await VaultManager.unlockWithBiometric(currentVaultId);
    if (unlockResult.success) {
      showToast(t('toastBiometricUnlockOk'), 'success');
      await openBookmarksView(currentVaultId);
    } else {
      showToast(t('toastBiometricRestoreFail'), 'warning');
    }
  } else if (result.error === 'user_cancelled') {
    showToast(t('toastBiometricCancelled'), 'warning');
  } else {
    showToast(t('toastBiometricFailed'), 'error');
  }
}

// ====== 书签视图 ======
async function openBookmarksView(vaultId) {
  currentVaultId = vaultId;
  const vault = await Storage.getVault(vaultId);
  currentVaultData = vault;

  document.getElementById('unlockedVaultName').textContent = tf('vaultUnlockedTitle', { name: vault.vaultName });

  const bookmarks = await BookmarkManager.getFolderBookmarks(vault.folderId);
  const list = document.getElementById('bookmarkList');
  const countEl = document.getElementById('bookmarkCount');

  countEl.textContent = tf('bookmarkCountInBar', { count: bookmarks.length });
  list.innerHTML = '';

  if (bookmarks.length === 0) {
    list.innerHTML = `<div style="text-align:center; color:var(--text3); padding:20px; font-size:13px;">${escHtml(t('noBookmarksInFolder'))}</div>`;
  } else {
    for (const bm of bookmarks) {
      const item = document.createElement('a');
      item.className = 'bookmark-item';
      item.href = bm.url;
      item.target = '_blank';
      let hostname = '';
      try { hostname = new URL(bm.url).hostname; } catch {}
      const faviconUrl = hostname
        ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`
        : '';
      item.innerHTML = `
        <img class="bookmark-favicon" src="${faviconUrl}"
             onerror="this.style.display='none'">
        <div class="bookmark-info">
          <div class="bookmark-title">${escHtml(bm.title || t('bookmarkUntitled'))}</div>
          <div class="bookmark-url">${escHtml(bm.url)}</div>
        </div>
      `;
      list.appendChild(item);
    }
  }

  showView('viewBookmarks');
}

// ====== 创建保险箱 ======
async function openCreateModal() {
  const tree = await BookmarkManager.getBookmarkTree();
  const folders = BookmarkManager.extractFolders(tree);

  const select = document.getElementById('createFolder');
  select.innerHTML = `<option value="">${t('selectFolderPlaceholder')}</option>`;

  for (const folder of folders) {
    const opt = document.createElement('option');
    opt.value = folder.id;
    opt.textContent = ('　'.repeat(Math.max(0, folder.depth - 1))) + folder.title;
    opt.dataset.name = folder.title;
    select.appendChild(opt);
  }

  document.getElementById('createPassword').value = '';
  document.getElementById('createPasswordConfirm').value = '';
  document.getElementById('createHint').value = '';
  document.getElementById('createPasswordError').textContent = '';
  document.getElementById('strengthFill').style.width = '0';
  document.getElementById('strengthText').textContent = '';

  document.getElementById('modalCreate').classList.add('visible');
}

async function doCreateVault() {
  const folderId = document.getElementById('createFolder').value;
  const folderName = document.getElementById('createFolder').selectedOptions[0]?.dataset.name || '';
  const password = document.getElementById('createPassword').value;
  const confirm = document.getElementById('createPasswordConfirm').value;
  const hint = document.getElementById('createHint').value.trim();

  if (!folderId) { showToast(t('toastSelectBookmarkFolder'), 'warning'); return; }
  if (!password || password.length < 4) { showToast(t('toastPasswordMin4'), 'warning'); return; }
  if (password !== confirm) {
    document.getElementById('createPasswordError').textContent = t('errPasswordMismatch');
    return;
  }

  const btn = document.getElementById('btnConfirmCreate');
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner"></div> ${t('createVaultEncrypting')}`;

  try {
    const result = await VaultManager.createVault({
      folderId,
      folderName: folderName.trim() || folderId,
      password,
      hint
    });

    document.getElementById('modalCreate').classList.remove('visible');
    document.getElementById('recoveryKeyDisplay').textContent = result.recoveryKey;
    document.getElementById('modalRecoveryKey').classList.add('visible');

    showToast(t('toastVaultCreatedOk'), 'success');
    await loadVaultList();
  } catch (e) {
    showToast(t('toastCreateFailedPrefix') + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = t('createVaultBtn');
  }
}

// ====== 密码强度检测 ======
function checkPasswordStrength(pwd) {
  let score = 0;
  if (pwd.length >= 6) score++;
  if (pwd.length >= 10) score++;
  if (/[A-Z]/.test(pwd)) score++;
  if (/[0-9]/.test(pwd)) score++;
  if (/[^A-Za-z0-9]/.test(pwd)) score++;
  const levels = [
    { label: t('strengthVeryWeak'), color: '#ef4444', w: '20%' },
    { label: t('strengthWeak'), color: '#f97316', w: '35%' },
    { label: t('strengthFair'), color: '#f59e0b', w: '55%' },
    { label: t('strengthStrong'), color: '#22c55e', w: '75%' },
    { label: t('strengthVeryStrong'), color: '#10b981', w: '100%' }
  ];
  return levels[Math.min(score, 4)];
}

// ====== 忘记密码 ======
function switchForgotTab(tab) {
  document.getElementById('forgotTabHint').style.display = tab === 'hint' ? 'block' : 'none';
  document.getElementById('forgotTabReset').style.display = tab === 'reset' ? 'block' : 'none';
  document.getElementById('tabHint').classList.toggle('active', tab === 'hint');
  document.getElementById('tabReset').classList.toggle('active', tab === 'reset');
}

function openForgotModal() {
  const vault = currentVaultData;
  const hintEl = document.getElementById('hintDisplay');
  if (vault && vault.hint) {
    hintEl.textContent = vault.hint;
    hintEl.style.color = 'var(--text)';
  } else {
    hintEl.textContent = t('noPasswordHintSet');
    hintEl.style.color = 'var(--text3)';
  }
  document.getElementById('recoveryKeyInput').value = '';
  document.getElementById('newPasswordReset').value = '';
  document.getElementById('newPasswordResetConfirm').value = '';
  document.getElementById('resetPasswordError').textContent = '';
  switchForgotTab('hint');
  document.getElementById('modalForgot').classList.add('visible');
}

async function doResetPassword() {
  const recoveryKey = document.getElementById('recoveryKeyInput').value.trim().toUpperCase();
  const newPwd = document.getElementById('newPasswordReset').value;
  const confirmPwd = document.getElementById('newPasswordResetConfirm').value;

  if (!recoveryKey) { showToast(t('toastEnterRecoveryKey'), 'warning'); return; }
  if (!newPwd || newPwd.length < 4) { showToast(t('toastNewPasswordMin4'), 'warning'); return; }
  if (newPwd !== confirmPwd) {
    document.getElementById('resetPasswordError').textContent = t('errPasswordMismatch');
    return;
  }

  const btn = document.getElementById('btnConfirmReset');
  btn.disabled = true;
  btn.innerHTML = '<div class="spinner"></div>';

  const result = await VaultManager.resetWithRecoveryKey(currentVaultId, recoveryKey, newPwd);
  btn.disabled = false;
  btn.textContent = t('resetPassword');

  if (result.success) {
    document.getElementById('modalForgot').classList.remove('visible');
    document.getElementById('recoveryKeyDisplay').textContent = result.newRecoveryKey;
    document.getElementById('modalRecoveryKey').classList.add('visible');
    showToast(t('toastPasswordResetOk'), 'success');
    currentVaultData = await Storage.getVault(currentVaultId);
  } else if (result.error === 'wrong_key') {
    showToast(t('errRecoveryKeyWrong'), 'error');
  } else {
    showToast(t('toastResetFailed'), 'error');
  }
}

// ====== 管理保险箱 ======
async function openManageModal(vaultId) {
  currentVaultId = vaultId;
  currentVaultData = await Storage.getVault(vaultId);
  const vault = currentVaultData;

  document.getElementById('manageOldPwd').value = '';
  document.getElementById('manageNewPwd').value = '';
  document.getElementById('manageNewPwdConfirm').value = '';
  document.getElementById('manageHint').value = vault.hint || '';
  document.getElementById('managePwdError').textContent = '';
  document.getElementById('manageViewKeyPwd').value = '';
  
  // 加载语言设置
  const settings = await Storage.getSettings();
  document.getElementById('languageSelect').value = settings.language || 'system';

  const biometricArea = document.getElementById('biometricManageArea');
  const supported = await WebAuthnManager.isSupported();

  if (!supported) {
    biometricArea.innerHTML = `<p style="font-size:13px; color:var(--text3);">${escHtml(t('biometricNotSupported'))}</p>`;
  } else if (vault.webAuthnEnabled) {
    biometricArea.innerHTML = `
      <p style="font-size:13px; color:var(--text2); margin-bottom:8px;">${escHtml(t('biometricEnabledStatus'))}</p>
      <button class="btn btn-danger btn-sm" id="btnDisableBiometric">${escHtml(t('btnDisableFingerprint'))}</button>
    `;
    document.getElementById('btnDisableBiometric').addEventListener('click', async () => {
      const pwd = prompt(t('promptDisableFingerprintPwd'));
      if (!pwd) return;
      const result = await WebAuthnManager.disable(currentVaultId, pwd);
      if (result.success) {
        showToast(t('toastFingerprintDisabled'), 'success');
        await openManageModal(currentVaultId);
      } else {
        showToast(t('errPasswordWrong'), 'error');
      }
    });
  } else {
    biometricArea.innerHTML = `<button class="btn btn-secondary btn-sm" id="btnEnableBiometric">${escHtml(t('btnEnableFingerprint'))}</button>`;
    bindEnableBiometric();
  }

  // 加载备份设置
  await loadBackupSettings(vaultId);

  document.getElementById('modalManage').classList.add('visible');
}

// 加载备份设置到管理页面
async function loadBackupSettings(vaultId) {
  const settings = await BackupManager.getBackupSettings(vaultId);
  const modeSelect = document.getElementById('backupModeSelect');
  const manualSection = document.getElementById('manualBackupSection');
  const modeHint = document.getElementById('backupModeHint');
  const lastBackupInfo = document.getElementById('lastBackupInfo');

  // 设置当前模式
  modeSelect.value = settings.mode;

  // 更新UI显示
  const updateUI = () => {
    const isManual = modeSelect.value === 'manual';
    manualSection.style.display = isManual ? 'block' : 'none';
    modeHint.textContent = isManual
      ? t('backupHintManualLong')
      : t('backupHintAutoLong');
  };

  updateUI();
  modeSelect.onchange = async () => {
    await BackupManager.saveBackupSettings(vaultId, { mode: modeSelect.value });
    updateUI();
    showToast(t('toastBackupSettingsSaved'), 'success');
  };

    // 加载上次备份信息
    const backupInfo = await BackupManager.getLastBackupInfo(vaultId);
    if (backupInfo.hasBackup) {
      const locale = I18n.currentLang === 'zh' ? 'zh-CN' : 'en-US';
      const date = new Date(backupInfo.savedAt).toLocaleString(locale);
      const modeLabel = settings.mode === 'manual' ? t('backupModeManualShort') : t('backupModeAutoShort');
      lastBackupInfo.innerHTML = `
        <div style="color:var(--text2);">${escHtml(backupInfo.filename)}</div>
        <div style="color:var(--text3); font-size:12px; margin-top:4px;">
          ${escHtml(tf('lastBackupLine', { date, mode: modeLabel }))}
        </div>
      `;
    } else {
      lastBackupInfo.innerHTML = `<div style="color:var(--text3);">${escHtml(t('noBackupRecord'))}</div>`;
    }

  // 重置备份路径显示
  document.getElementById('viewBackupPathPwd').value = '';
  document.getElementById('backupPathDisplay').style.display = 'none';
}

// 查看备份路径（需要密码验证）
async function doViewBackupPath() {
  const pwd = document.getElementById('viewBackupPathPwd').value;
  if (!pwd) { showToast(t('toastEnterPassword'), 'warning'); return; }

  // 验证密码
  const valid = await CryptoEngine.verifyPassword(pwd, currentVaultData.passwordHash);
  if (!valid) {
    showToast(t('errPasswordWrong'), 'error');
    return;
  }

  // 获取备份路径信息
  const pathInfo = await BackupManager.getStoredBackupPathInfo(currentVaultId);
  
  document.getElementById('backupPathText').textContent = pathInfo.folderPath;
  document.getElementById('backupCommandText').textContent = pathInfo.command;
  document.getElementById('backupPathDisplay').style.display = 'block';

  // 绑定点击复制命令
  document.getElementById('backupCommandText').onclick = async () => {
    await navigator.clipboard.writeText(pathInfo.command);
    showToast(t('toastCommandCopied'), 'success');
  };
}

function bindEnableBiometric() {
  document.getElementById('btnEnableBiometric').addEventListener('click', async () => {
    const pwd = prompt(t('promptEnableFingerprintPwd'));
    if (!pwd) return;
    const result = await WebAuthnManager.register(currentVaultId, pwd);
    if (result.success) {
      showToast(t('toastFingerprintEnabled'), 'success');
      await openManageModal(currentVaultId);
    } else if (result.error === 'wrong_password') {
      showToast(t('errPasswordWrong'), 'error');
    } else if (result.error === 'user_cancelled') {
      showToast(t('toastCancelled'), 'warning');
    } else {
      showToast(t('enableBiometricFailedPrefix') + result.error, 'error');
    }
  });
}

async function doChangePassword() {
  const oldPwd = document.getElementById('manageOldPwd').value;
  const newPwd = document.getElementById('manageNewPwd').value;
  const confirmPwd = document.getElementById('manageNewPwdConfirm').value;
  const newHint = document.getElementById('manageHint').value.trim();

  if (!oldPwd || !newPwd) { showToast(t('toastFillAllPasswords'), 'warning'); return; }
  if (newPwd.length < 4) { showToast(t('toastNewPasswordMin4'), 'warning'); return; }
  if (newPwd !== confirmPwd) {
    document.getElementById('managePwdError').textContent = t('errPasswordMismatch');
    return;
  }

  const btn = document.getElementById('btnChangePassword');
  btn.disabled = true;

  const result = await VaultManager.changePassword(currentVaultId, oldPwd, newPwd, newHint);
  btn.disabled = false;

  if (result.success) {
    document.getElementById('modalManage').classList.remove('visible');
    document.getElementById('recoveryKeyDisplay').textContent = result.newRecoveryKey;
    document.getElementById('modalRecoveryKey').classList.add('visible');
    showToast(t('toastPasswordChangedOk'), 'success');
  } else if (result.error === 'wrong_password') {
    showToast(t('toastOldPasswordWrong'), 'error');
  } else {
    showToast(t('toastChangePasswordFailed'), 'error');
  }
}

async function doViewKey() {
  const pwd = document.getElementById('manageViewKeyPwd').value;
  if (!pwd) { showToast(t('toastEnterPassword'), 'warning'); return; }
  const result = await VaultManager.getRecoveryKey(currentVaultId, pwd);
  if (result.success) {
    document.getElementById('recoveryKeyDisplay').textContent = result.recoveryKey;
    document.getElementById('modalManage').classList.remove('visible');
    document.getElementById('modalRecoveryKey').classList.add('visible');
  } else if (result.error === 'wrong_password') {
    showToast(t('errPasswordWrong'), 'error');
  } else {
    showToast(t('toastViewKeyFailed'), 'error');
  }
}

async function doDeleteVault() {
  const vault = currentVaultData;
  if (!confirm(tf('confirmDeleteVaultDanger', { name: vault?.vaultName || '' }))) return;

  await Storage.deleteVault(currentVaultId);
  document.getElementById('modalManage').classList.remove('visible');
  showToast(t('toastVaultDeleted'), 'success');
  await loadVaultList();
}

// 导出书签备份（手动导出到自选位置）
async function doExportBackup() {
  const btn = document.getElementById('btnExportBackup');
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner"></div> ${t('exportSpinner')}`;

  try {
    // 优先从存储中导出（无感备份的文件）
    const result = await BackupManager.manualExport(currentVaultId, currentVaultData);
    
    if (result.success) {
      showToast(t('toastBackupExportedTo'), 'success');
    } else if (result.error === 'vault_locked') {
      // 存储中没有且保险箱锁定，需要密码
      const pwd = prompt(t('promptExportWhenLocked'));
      if (!pwd) {
        btn.disabled = false;
        btn.innerHTML = t('btnExportBackupLabel');
        return;
      }
      const valid = await CryptoEngine.verifyPassword(pwd, currentVaultData.passwordHash);
      if (!valid) {
        showToast(t('errPasswordWrong'), 'error');
        btn.disabled = false;
        btn.innerHTML = t('btnExportBackupLabel');
        return;
      }
      // 用密码解密后导出
      const snapshot = await CryptoEngine.decrypt(currentVaultData.encryptedBookmarks, pwd);
      if (!snapshot) throw new Error(t('errDecryptFailed'));
      const exportResult = await BackupManager.exportSnapshot(snapshot, currentVaultData.vaultName);
      if (exportResult.success) {
        showToast(t('toastBackupExported'), 'success');
      } else {
        throw new Error(exportResult.error);
      }
    } else if (result.error === 'no_backup_found') {
      showToast(t('toastNoBackupYet'), 'warning');
    } else {
      throw new Error(result.error);
    }
  } catch (e) {
    showToast(t('exportFailedPrefix') + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = t('btnExportBackupLabel');
  }
}

// 从 HTML 导入书签
async function doImportBackup() {
  const btn = document.getElementById('btnImportBackup');
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner"></div> ${t('readFileSpinner')}`;

  try {
    // 1. 选择并读取 HTML 文件
    const fileResult = await BackupManager.readHTMLFile();
    if (!fileResult.success) {
      if (fileResult.error === 'user_cancelled') {
        showToast(t('toastImportCancelled'), 'warning');
      } else {
        showToast(t('readFileFailedPrefix') + fileResult.error, 'error');
      }
      return;
    }

    const { content, filename } = fileResult;
    
    if (!content.items || content.items.length === 0) {
      showToast(t('toastNoBookmarksInFile'), 'warning');
      return;
    }

    // 2. 统计书签数量
    let bookmarkCount = 0;
    let folderCount = 0;
    const countItems = (items) => {
      for (const item of items) {
        if (item.type === 'bookmark' || item.url) {
          bookmarkCount++;
        } else {
          folderCount++;
          if (item.children) countItems(item.children);
        }
      }
    };
    countItems(content.items);

    // 3. 确认导入
    const confirmMsg = tf('importConfirmMessage', {
      filename,
      folderCount,
      bookmarkCount,
      folderName: currentVaultData.folderName
    });
    
    if (!confirm(confirmMsg)) {
      showToast(t('toastImportCancelled'), 'warning');
      return;
    }

    // 4. 执行导入
    btn.innerHTML = `<div class="spinner"></div> ${t('importSpinner')}`;
    const result = await BookmarkManager.importFromParsedData(
      currentVaultData.folderId, 
      content.items
    );

    showToast(tf('toastImportDone', { createdCount: result.createdCount, folderCount: result.folderCount }), 'success');
    
    // 刷新书签视图（如果当前在书签视图）
    const viewBookmarks = document.getElementById('viewBookmarks');
    if (viewBookmarks.classList.contains('active')) {
      await openBookmarksView(currentVaultId);
    }
  } catch (e) {
    showToast(t('importFailedPrefix') + e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = t('btnImportBackupLabel');
  }
}

// ====== 工具函数 ======
function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, type = 'success') {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.className = `show ${type}`;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toast.className = ''; }, 2800);
}

function setupPasswordToggle(inputId, toggleId) {
  document.getElementById(toggleId)?.addEventListener('click', () => {
    const input = document.getElementById(inputId);
    input.type = input.type === 'password' ? 'text' : 'password';
  });
}

// ====== 绑定事件 ======
function setupEventListeners() {
  document.getElementById('btnAddVault').addEventListener('click', openCreateModal);
  document.getElementById('btnCreateFirst').addEventListener('click', openCreateModal);
  document.getElementById('btnOpenOptions').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  // 解锁视图
  document.getElementById('btnUnlock').addEventListener('click', doUnlock);
  document.getElementById('btnBiometric').addEventListener('click', doBiometricUnlock);
  document.getElementById('btnBackToList').addEventListener('click', () => {
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
    loadVaultList();
  });
  document.getElementById('btnForgotPassword').addEventListener('click', openForgotModal);
  document.getElementById('unlockPassword').addEventListener('keydown', e => {
    if (e.key === 'Enter') doUnlock();
  });

  // 书签视图
  document.getElementById('btnManageVault').addEventListener('click', () => openManageModal(currentVaultId));
  document.getElementById('btnBackFromBookmarks').addEventListener('click', loadVaultList);
  document.getElementById('btnLockVaultFromBookmarks').addEventListener('click', () => {
    openLockConfirmModal(currentVaultId);
  });

  // 创建弹窗
  document.getElementById('btnCancelCreate').addEventListener('click', () => {
    document.getElementById('modalCreate').classList.remove('visible');
  });
  document.getElementById('btnConfirmCreate').addEventListener('click', doCreateVault);
  document.getElementById('createPassword').addEventListener('input', e => {
    const pwd = e.target.value;
    if (!pwd) {
      document.getElementById('strengthFill').style.width = '0';
      document.getElementById('strengthText').textContent = '';
      return;
    }
    const strength = checkPasswordStrength(pwd);
    document.getElementById('strengthFill').style.cssText = `width:${strength.w}; background:${strength.color}`;
    document.getElementById('strengthText').style.color = strength.color;
    document.getElementById('strengthText').textContent = `${t('strengthPrefix')}${strength.label}`;
  });

  // 锁定确认弹窗
  document.getElementById('btnCancelLock').addEventListener('click', () => {
    document.getElementById('modalLockConfirm').classList.remove('visible');
  });
  document.getElementById('btnConfirmLock').addEventListener('click', doLockVault);
  document.getElementById('lockConfirmPwd').addEventListener('keydown', e => {
    if (e.key === 'Enter') doLockVault();
  });

  // 恢复密钥弹窗
  document.getElementById('btnCopyKey').addEventListener('click', async () => {
    const key = document.getElementById('recoveryKeyDisplay').textContent;
    await navigator.clipboard.writeText(key);
    showToast(t('toastCopiedToClipboard'), 'success');
  });
  document.getElementById('btnCloseRecovery').addEventListener('click', () => {
    document.getElementById('modalRecoveryKey').classList.remove('visible');
  });

  // 忘记密码弹窗
  document.getElementById('btnCloseForgot').addEventListener('click', () => {
    document.getElementById('modalForgot').classList.remove('visible');
  });
  document.getElementById('btnCancelReset').addEventListener('click', () => {
    document.getElementById('modalForgot').classList.remove('visible');
  });
  document.getElementById('btnConfirmReset').addEventListener('click', doResetPassword);

  // 管理弹窗
  document.getElementById('btnChangePassword').addEventListener('click', doChangePassword);
  document.getElementById('btnViewKey').addEventListener('click', doViewKey);
  document.getElementById('btnDeleteVault').addEventListener('click', doDeleteVault);
  document.getElementById('btnExportBackup').addEventListener('click', doExportBackup);
  document.getElementById('btnImportBackup').addEventListener('click', doImportBackup);
  document.getElementById('btnCloseManage').addEventListener('click', () => {
    document.getElementById('modalManage').classList.remove('visible');
  });
  
  // 语言切换
  document.getElementById('languageSelect').addEventListener('change', async (e) => {
    const lang = e.target.value;
    await I18n.setLanguage(lang);
    showToast(t('toastLanguageChanged'), 'success');
    // 刷新页面以应用新语言
    setTimeout(() => location.reload(), 500);
  });

  // 选择备份位置按钮（手动模式）
  document.getElementById('btnChooseBackupLocation')?.addEventListener('click', async () => {
    if (!currentVaultId) return;
    // 触发一次导出让用户选择位置
    const result = await BackupManager.manualExport(currentVaultId, currentVaultData);
    if (result.success) {
      showToast(t('toastBackupLocationSet'), 'success');
      await loadBackupSettings(currentVaultId);
    } else if (result.error !== 'user_cancelled') {
      showToast(t('settingsFailedPrefix') + result.error, 'error');
    }
  });

  // 查看备份路径按钮
  document.getElementById('btnViewBackupPath')?.addEventListener('click', doViewBackupPath);

  // 密码显示/隐藏切换
  setupPasswordToggle('unlockPassword', 'toggleUnlockPwd');
  setupPasswordToggle('createPassword', 'toggleCreatePwd');
  setupPasswordToggle('createPasswordConfirm', 'toggleCreatePwdConfirm');
  setupPasswordToggle('newPasswordReset', 'toggleNewPwdReset');
  setupPasswordToggle('manageOldPwd', 'toggleManageOld');
  setupPasswordToggle('manageNewPwd', 'toggleManageNew');
  setupPasswordToggle('lockConfirmPwd', 'toggleLockPwd');

  // 点击遮罩关闭
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', e => {
      if (e.target === overlay) overlay.classList.remove('visible');
    });
  });
}
