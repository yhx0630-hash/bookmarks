/**
 * BookmarkVault 国际化 (i18n) 模块
 * 支持简体中文和英文，可跟随系统或手动切换
 */

const I18n = {
  // 当前语言
  currentLang: 'zh',
  
  // 语言数据
  data: {},
  
  // 支持的语言
  supportedLangs: ['zh', 'en'],
  
  // 初始化
  async init() {
    // 加载保存的语言设置
    const settings = await Storage.getSettings();
    let lang = settings.language || 'system';
    
    if (lang === 'system') {
      // 跟随系统语言
      lang = this.detectSystemLang();
    }
    
    this.currentLang = lang;
    await this.loadLangData(lang);
    this.applyToDOM();
  },
  
  // 检测系统语言
  detectSystemLang() {
    const browserLang = navigator.language || navigator.userLanguage || 'zh-CN';
    if (browserLang.startsWith('zh')) {
      return 'zh';
    }
    return 'en';
  },
  
  // 加载语言数据
  async loadLangData(lang) {
    try {
      // 从 _locales 加载
      const response = await fetch(chrome.runtime.getURL(`_locales/${lang === 'zh' ? 'zh_CN' : 'en'}/messages.json`));
      const messages = await response.json();
      
      // 转换为简单键值对
      this.data = {};
      for (const [key, value] of Object.entries(messages)) {
        this.data[key] = value.message;
      }
    } catch (e) {
      console.error('Failed to load language:', e);
      // 使用内置备用数据
      this.data = this.getFallbackData(lang);
    }
  },
  
  // 获取翻译
  t(key, fallback = '') {
    return this.data[key] || fallback || key;
  },

  /**
   * 带占位符的翻译，消息中使用 {name} 形式
   * @param {string} key
   * @param {Record<string, string|number>} vars
   */
  tf(key, vars = {}) {
    let s = this.t(key);
    for (const [k, v] of Object.entries(vars)) {
      s = s.split(`{${k}}`).join(String(v));
    }
    return s;
  },
  
  // 切换语言
  async setLanguage(lang) {
    if (!this.supportedLangs.includes(lang) && lang !== 'system') {
      console.error('Unsupported language:', lang);
      return;
    }
    
    // 保存设置
    await Storage.saveSettings({ language: lang });
    
    // 重新初始化
    await this.init();
  },
  
  // 应用到 DOM
  applyToDOM() {
    // 查找所有带有 data-i18n 属性的元素
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      const text = this.t(key);
      if (text) {
        // 检查是否是 input 的 placeholder
        if (el.hasAttribute('data-i18n-attr')) {
          const attr = el.getAttribute('data-i18n-attr');
          el.setAttribute(attr, text);
        } else {
          el.textContent = text;
        }
      }
    });
    
    // 更新页面标题
    document.title = this.t('extName', 'BookmarkVault');
  },
  
  // 备用翻译数据（当文件加载失败时使用）
  getFallbackData(lang) {
    const zh = {
      extName: 'BookmarkVault - 书签加密箱',
      createFirstVault: '创建第一个加密箱',
      noVaultsTitle: '还没有书签加密箱',
      noVaultsDesc: '选择一个书签文件夹，为它设置密码保护。你的书签链接将只有输入正确密码才能访问。',
      vaultName: '加密箱名称',
      selectFolder: '选择要保护的书签文件夹',
      selectFolderHint: '选择后，该文件夹下所有书签将受密码保护',
      password: '密码',
      confirmPassword: '确认密码',
      passwordHint: '密码提示（忘记密码时显示）',
      passwordHintTip: '提示内容不要直接包含密码',
      createVault: '创建加密箱',
      unlock: '解锁显示',
      lock: '锁定隐藏',
      viewBookmarks: '查看书签',
      manage: '管理',
      locked: '已隐藏',
      unlocked: '书签可见',
      tempLocked: '暂时锁定',
      biometric: '生物识别',
      useBiometric: '使用生物识别解锁',
      orEnterPassword: '或输入密码',
      forgotPassword: '忘记密码？',
      back: '返回',
      vaultUnlocked: '加密箱已解锁',
      lockConfirmTitle: '锁定并隐藏书签',
      lockConfirmDesc: '锁定后，该文件夹下的所有书签将从书签栏消失，加密存储在本地。解锁后书签将完整恢复。',
      enterPasswordConfirm: '输入密码确认',
      confirmLock: '确认锁定隐藏',
      backupProtection: '备份保护',
      backupAutoInfo: '锁定后会自动保存 HTML 备份到下载文件夹，书签变更时自动更新。',
      cancel: '取消',
      close: '关闭',
      save: '保存',
      show: '显示',
      hide: '隐藏',
      settings: '设置',
      language: '语言',
      languageSystem: '跟随系统',
      languageZh: '简体中文',
      languageEn: 'English',
      theme: '主题',
      themeSystem: '跟随系统',
      themeDark: '深色',
      themeLight: '浅色',
      recoveryKey: '恢复密钥',
      recoveryKeyTitle: '你的恢复密钥',
      recoveryKeyWarning: '请立即保存这个恢复密钥。如果忘记密码，可以用它重置。关闭后无法再次查看此密钥。',
      copyKey: '复制密钥',
      keySaved: '我已安全保存密钥',
      passwordRecovery: '密码恢复',
      viewHint: '查看提示',
      resetWithKey: '使用密钥重置',
      enterRecoveryKey: '输入恢复密钥',
      newPassword: '新密码',
      resetPassword: '重置密码',
      changePassword: '更改密码',
      currentPassword: '当前密码',
      deleteVault: '删除加密箱',
      dangerZone: '危险操作',
      backupMode: '备份模式',
      backupModeAuto: '自动模式 - 保存到隐藏文件夹',
      backupModeManual: '手动模式 - 保存到自选位置',
      exportBackup: '导出备份到本地',
      importBackup: '从 HTML 导入书签',
      viewBackupPath: '查看备份路径',
      copied: '已复制',
      error: '错误',
      success: '成功',
      warning: '警告',
      howToUse: '使用说明',
      howToUseDesc: '1. 选择一个书签文件夹进行保护\n2. 设置密码后，该文件夹的书签将被加密隐藏\n3. 解锁后书签恢复显示，可正常访问\n4. 请妥善保存恢复密钥，用于密码重置',
      manageVault: '管理加密箱',
      backupFolder: '备份文件夹',
      terminalCommand: '终端命令',
      clickToCopy: '点击命令可复制到剪贴板',
      uiSettings: '界面设置',
      backupAndImport: '备份与导入',
      chooseBackupLocation: '选择备份保存位置',
      backupLocationHint: '选择书签备份文件的保存文件夹',
      autoBackupHint: '自动模式下备份自动管理，无需手动操作',
      exportBackupHint: '将备份导出到您选择的位置',
      importBackupHint: '从 HTML 文件恢复书签到当前文件夹',
      viewKeyHint: '输入当前密码查看密钥',
      newHintPlaceholder: '新的密码提示（可选）',
      enterVaultPassword: '输入加密箱密码',
      lockWarning: '密码输错次数过多，已临时锁定',
      lockWaitRetry: '请等待后重试，或使用恢复密钥重置密码',
      keyOnlyOnce: '警告：此密钥只显示一次，请截图或记录到安全的地方。',
      hintLabel: '你在创建时设置的密码提示：',
      recoveryKeyFormat: '格式：XXXXXXXX-XXXXXXXX-... (保存时的密钥)',
      setNewPassword: '设置新密码',
      enterNewPasswordAgain: '再次输入新密码',
      loadingFolders: '加载书签文件夹中...',
      exampleWork: '例如：工作书签、私密链接',
      min6Chars: '至少6位字符',
      enterAgain: '再次输入密码',
      hintExample: '例如：我的生日+爱宠名字（可选）',
      lockConfirmDesc1: '锁定后，',
      lockConfirmDesc2: '文件夹下的所有书签将从书签栏消失，加密存储在本地。',
      lockConfirmDesc3: '解锁后书签将完整恢复。'
    };
    
    const en = {
      extName: 'BookmarkVault - Encrypted Bookmark Safe',
      createFirstVault: 'Create Your First Vault',
      noVaultsTitle: 'No Bookmark Vaults Yet',
      noVaultsDesc: 'Select a bookmark folder and set a password to protect it.',
      vaultName: 'Vault Name',
      selectFolder: 'Select Bookmark Folder',
      password: 'Password',
      confirmPassword: 'Confirm Password',
      createVault: 'Create Vault',
      unlock: 'Unlock',
      lock: 'Lock & Hide',
      viewBookmarks: 'View Bookmarks',
      manage: 'Manage',
      locked: 'Hidden',
      unlocked: 'Visible',
      biometric: 'Biometric',
      useBiometric: 'Unlock with Biometrics',
      forgotPassword: 'Forgot password?',
      back: 'Back',
      vaultUnlocked: 'Vault Unlocked',
      cancel: 'Cancel',
      close: 'Close',
      save: 'Save',
      settings: 'Settings',
      language: 'Language',
      languageSystem: 'Follow System',
      languageZh: '简体中文',
      languageEn: 'English',
      theme: 'Theme',
      recoveryKey: 'Recovery Key',
      copyKey: 'Copy Key',
      changePassword: 'Change Password',
      deleteVault: 'Delete Vault',
      dangerZone: 'Danger Zone',
      backupMode: 'Backup Mode',
      exportBackup: 'Export Backup',
      importBackup: 'Import from HTML',
      copied: 'Copied',
      error: 'Error',
      success: 'Success',
      warning: 'Warning'
    };
    
    return lang === 'zh' ? zh : en;
  }
};

// 快捷函数
function t(key, fallback) {
  return I18n.t(key, fallback);
}

function tf(key, vars) {
  return I18n.tf(key, vars);
}
