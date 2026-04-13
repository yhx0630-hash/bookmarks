/**
 * BookmarkVault 存储管理模块
 */

const Storage = {
  
  // 获取所有加密配置
  async getAllVaults() {
    return new Promise(resolve => {
      chrome.storage.local.get('vaults', data => {
        resolve(data.vaults || {});
      });
    });
  },

  // 保存所有加密配置
  async saveAllVaults(vaults) {
    return new Promise(resolve => {
      chrome.storage.local.set({ vaults }, resolve);
    });
  },

  // 获取单个保险箱配置
  async getVault(vaultId) {
    const vaults = await this.getAllVaults();
    return vaults[vaultId] || null;
  },

  // 创建/更新保险箱
  async saveVault(vaultId, vaultData) {
    const vaults = await this.getAllVaults();
    vaults[vaultId] = { ...vaultData, updatedAt: Date.now() };
    await this.saveAllVaults(vaults);
  },

  // 删除保险箱
  async deleteVault(vaultId) {
    const vaults = await this.getAllVaults();
    delete vaults[vaultId];
    await this.saveAllVaults(vaults);
  },

  // 获取失败记录
  async getFailRecord(vaultId) {
    return new Promise(resolve => {
      chrome.storage.local.get(`fail_${vaultId}`, data => {
        resolve(data[`fail_${vaultId}`] || { count: 0, lockUntil: 0 });
      });
    });
  },

  // 更新失败记录
  async updateFailRecord(vaultId, record) {
    return new Promise(resolve => {
      chrome.storage.local.set({ [`fail_${vaultId}`]: record }, resolve);
    });
  },

  // 清除失败记录
  async clearFailRecord(vaultId) {
    return new Promise(resolve => {
      chrome.storage.local.remove(`fail_${vaultId}`, resolve);
    });
  },

  // 获取WebAuthn凭证
  async getWebAuthnCreds() {
    return new Promise(resolve => {
      chrome.storage.local.get('webauthn_creds', data => {
        resolve(data.webauthn_creds || {});
      });
    });
  },

  // 保存WebAuthn凭证
  async saveWebAuthnCreds(creds) {
    return new Promise(resolve => {
      chrome.storage.local.set({ webauthn_creds: creds }, resolve);
    });
  },

  // 获取解锁状态（会话级）
  async getUnlockedVaults() {
    return new Promise(resolve => {
      chrome.storage.session.get('unlocked', data => {
        resolve(data.unlocked || {});
      });
    });
  },

  // 设置解锁状态
  async setUnlockedVault(vaultId, passwordHash) {
    const unlocked = await this.getUnlockedVaults();
    unlocked[vaultId] = { unlockedAt: Date.now(), ph: passwordHash };
    return new Promise(resolve => {
      chrome.storage.session.set({ unlocked }, resolve);
    });
  },

  // 锁定保险箱
  async lockVault(vaultId) {
    const unlocked = await this.getUnlockedVaults();
    delete unlocked[vaultId];
    return new Promise(resolve => {
      chrome.storage.session.set({ unlocked }, resolve);
    });
  },

  // 获取全局设置
  async getSettings() {
    return new Promise(resolve => {
      chrome.storage.local.get('settings', data => {
        resolve(data.settings || {});
      });
    });
  },

  // 保存全局设置
  async saveSettings(settings) {
    const current = await this.getSettings();
    return new Promise(resolve => {
      chrome.storage.local.set({ settings: { ...current, ...settings } }, resolve);
    });
  }
};
