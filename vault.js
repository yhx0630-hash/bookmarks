/**
 * BookmarkVault 保险箱核心逻辑
 * 锁定 = 加密书签内容 + 从书签栏删除
 * 解锁 = 解密 + 恢复书签到原位置
 */

const VaultManager = {

  // 宽松惩罚规则：
  // 1-3次：仅提示，无延迟
  // 4-5次：等待30秒
  // 6-8次：等待5分钟
  // 9-10次：等待30分钟
  // 11+次：等待2小时
  PENALTY_RULES: [
    { maxAttempts: 3, lockSeconds: 0 },
    { maxAttempts: 5, lockSeconds: 30 },
    { maxAttempts: 8, lockSeconds: 300 },
    { maxAttempts: 10, lockSeconds: 1800 },
    { maxAttempts: Infinity, lockSeconds: 7200 }
  ],

  getPenalty(failCount) {
    for (const rule of this.PENALTY_RULES) {
      if (failCount < rule.maxAttempts) return rule.lockSeconds;
    }
    return 7200;
  },

  // 检查锁定状态
  async checkLock(vaultId) {
    const record = await Storage.getFailRecord(vaultId);
    const now = Date.now();
    if (record.lockUntil && now < record.lockUntil) {
      const remaining = Math.ceil((record.lockUntil - now) / 1000);
      return { locked: true, remaining, count: record.count };
    }
    return { locked: false, count: record.count };
  },

  // 记录失败
  async recordFail(vaultId) {
    const record = await Storage.getFailRecord(vaultId);
    record.count = (record.count || 0) + 1;
    const penalty = this.getPenalty(record.count);
    if (penalty > 0) {
      record.lockUntil = Date.now() + penalty * 1000;
    } else {
      record.lockUntil = 0;
    }
    await Storage.updateFailRecord(vaultId, record);
    return { count: record.count, lockSeconds: penalty };
  },

  // 创建保险箱（首次设置，此时书签仍在书签栏，立即执行第一次锁定）
  async createVault(config) {
    const { folderId, folderName, password, hint, vaultName } = config;

    // 生成密码哈希
    const passwordHash = await CryptoEngine.hashPassword(password);

    // 生成恢复密钥
    const recoveryKey = CryptoEngine.generateRecoveryKey();
    const recoveryPassword = CryptoEngine.recoveryKeyToPassword(recoveryKey);
    const encryptedPassword = await CryptoEngine.encrypt({ password }, recoveryPassword);
    const encryptedRecoveryKey = await CryptoEngine.encrypt({ recoveryKey }, password);

    // 快照文件夹位置
    const folderLocation = await BookmarkManager.snapshotFolderLocation(folderId);

    const vaultId = `vault_${folderId}_${Date.now()}`;
    const vaultData = {
      id: vaultId,
      folderId,
      folderName,
      vaultName: vaultName || folderName,
      passwordHash,
      hint: hint || '',
      encryptedPassword,
      encryptedRecoveryKey,
      createdAt: Date.now(),
      webAuthnEnabled: false,
      // 书签内容（加密后存储）
      encryptedBookmarks: null,
      // 文件夹位置信息（用于解锁时重建文件夹）
      folderLocation: folderLocation,
      // 当前状态：locked = 书签已从书签栏移除
      status: 'unlocked'
    };

    await Storage.saveVault(vaultId, vaultData);
    await Storage.clearFailRecord(vaultId);

    // 立即执行锁定：加密书签 + 从书签栏删除（包括文件夹本身）
    const lockResult = await this._doLock(vaultId, password, vaultData);
    if (!lockResult.success) {
      // 锁定失败，清理创建的保险箱
      await Storage.deleteVault(vaultId);
      return { success: false, error: lockResult.error, details: lockResult.details };
    }

    return { success: true, vaultId, recoveryKey };
  },

  // 内部：执行真正的锁定操作（带双重验证）
  async _doLock(vaultId, password, vaultData, skipBackup = false) {
    const vault = vaultData || await Storage.getVault(vaultId);
    if (!vault) return { success: false, error: 'vault_not_found' };

    // 1. 快照当前书签子树
    const subTree = await BookmarkManager.getSubTree(vault.folderId);
    if (!subTree) return { success: false, error: 'folder_not_found' };

    const snapshot = BookmarkManager.snapshotSubTree(subTree);

    // 1.5 快照文件夹位置信息（用于解锁时重建文件夹）
    const folderLocation = await BookmarkManager.snapshotFolderLocation(vault.folderId);

    // 2. 【智能备份】根据设置选择自动或手动模式
    let backupInfo = null;
    if (!skipBackup) {
      const backupResult = await BackupManager.exportSnapshotByMode(snapshot, vaultId, vault.vaultName);
      if (!backupResult.success) {
        return { success: false, error: 'backup_failed', details: backupResult.error };
      }
      // 记录备份状态（内容未变更或已更新）
      console.log('备份状态:', backupResult.message || '备份完成');
      backupInfo = backupResult;
    }

    // 3. 加密快照
    const encryptedBookmarks = await CryptoEngine.encrypt(snapshot, password);

    // 4. 【双重写入验证】先保存加密数据到存储
    vault.encryptedBookmarks = encryptedBookmarks;
    vault.folderLocation = folderLocation; // 保存文件夹位置信息
    vault.status = 'locked';
    await Storage.saveVault(vaultId, vault);

    // 5. 【双重写入验证】确认数据已成功写入
    const verifyVault = await Storage.getVault(vaultId);
    if (!verifyVault || !verifyVault.encryptedBookmarks) {
      return { success: false, error: 'storage_verify_failed' };
    }

    // 6. 【双重写入验证】尝试解密验证数据完整性
    try {
      const testDecrypt = await CryptoEngine.decrypt(verifyVault.encryptedBookmarks, password);
      if (!testDecrypt) {
        return { success: false, error: 'encrypt_verify_failed' };
      }
    } catch (e) {
      return { success: false, error: 'encrypt_verify_failed' };
    }

    // 7. 确认存储成功后，才删除书签栏内容（包括文件夹本身）
    await BookmarkManager.deleteSubTreeContents(vault.folderId);
    // 删除文件夹本身
    await new Promise((resolve) => {
      chrome.bookmarks.removeTree(vault.folderId, () => {
        if (chrome.runtime.lastError) {
          console.error('删除文件夹失败:', chrome.runtime.lastError);
        }
        resolve();
      });
    });

    // 8. 清除会话解锁状态
    await Storage.lockVault(vaultId);

    return { success: true, backupInfo };
  },

  // 解锁保险箱（密码）—— 真正恢复书签
  async unlock(vaultId, password) {
    const lockStatus = await this.checkLock(vaultId);
    if (lockStatus.locked) {
      return { success: false, locked: true, remaining: lockStatus.remaining };
    }

    const vault = await Storage.getVault(vaultId);
    if (!vault) return { success: false, error: 'vault_not_found' };

    // 验证密码
    const valid = await CryptoEngine.verifyPassword(password, vault.passwordHash);
    if (!valid) {
      const failInfo = await this.recordFail(vaultId);
      return {
        success: false,
        error: 'wrong_password',
        count: failInfo.count,
        lockSeconds: failInfo.lockSeconds,
        hint: vault.hint
      };
    }

    // 如果处于锁定状态（书签被移除），恢复书签
    if (vault.status === 'locked' && vault.encryptedBookmarks) {
      const snapshot = await CryptoEngine.decrypt(vault.encryptedBookmarks, password);
      if (!snapshot) {
        return { success: false, error: 'decrypt_failed' };
      }
      await this._restoreBookmarks(vault.folderId, snapshot, vault.folderLocation);
      vault.status = 'unlocked';
      vault.encryptedBookmarks = null;
      // 如果重建了文件夹，folderId可能已更新
      const updatedVault = await Storage.getVault(vaultId);
      if (updatedVault && updatedVault.folderId !== vault.folderId) {
        vault.folderId = updatedVault.folderId;
      }
      vault.folderLocation = null;
      await Storage.saveVault(vaultId, vault);
    }

    await Storage.clearFailRecord(vaultId);
    await Storage.setUnlockedVault(vaultId, vault.passwordHash.hash);
    return { success: true };
  },

  // 内部：恢复书签到文件夹
  async _restoreBookmarks(folderId, snapshot, folderLocation = null) {
    // 获取 vault 以检查是否有保存的文件夹位置信息
    let vaultId = folderId;
    if (!folderId.startsWith('vault_')) {
      const allVaults = await Storage.getAllVaults();
      vaultId = Object.keys(allVaults).find(k => allVaults[k].folderId === folderId) || folderId;
    }
    const vault = vaultId.startsWith('vault_') ? await Storage.getVault(vaultId) : null;
    const savedLocation = vault ? vault.folderLocation : folderLocation;

    // 检查文件夹是否还存在
    const folder = await BookmarkManager.getFolder(folderId).catch(() => null);

    if (!folder) {
      // 文件夹本身被删了，需要重建
      // 使用保存的位置信息，或回退到快照中的位置
      const location = savedLocation || {
        parentId: snapshot.parentId || '1',
        index: snapshot.index || 0,
        title: snapshot.title || '未命名文件夹'
      };

      // 重建文件夹
      const newFolder = await new Promise((resolve, reject) => {
        chrome.bookmarks.create({
          parentId: location.parentId,
          title: location.title
        }, (result) => {
          if (chrome.runtime.lastError) {
            reject(chrome.runtime.lastError);
          } else {
            resolve(result);
          }
        });
      });

      // 如果快照有子内容，恢复到新文件夹
      if (snapshot.children && snapshot.children.length > 0) {
        await BookmarkManager.restoreSubTree(newFolder.id, snapshot.children);
      }

      // 更新 vault 中的 folderId（因为重建了文件夹）
      if (vault) {
        vault.folderId = newFolder.id;
        vault.folderLocation = null; // 清除保存的位置信息
        await Storage.saveVault(vault.id, vault);
      }
    } else {
      // 文件夹存在，恢复内容
      if (snapshot.children && snapshot.children.length > 0) {
        await BookmarkManager.restoreSubTree(folderId, snapshot.children);
      }
    }
  },

  // 指纹解锁（验证通过后同样恢复书签）
  async unlockWithBiometric(vaultId) {
    const vault = await Storage.getVault(vaultId);
    if (!vault) return { success: false, error: 'vault_not_found' };

    // 指纹验证由 WebAuthnManager.authenticate 完成
    // 验证成功后调用此方法，需要用存储的加密密码来解密书签
    // 因为指纹不能直接提供密码，我们需要另一套机制：
    // 用一个设备绑定的"会话密码"来加密书签，指纹只是解锁这个会话
    // 简化方案：指纹成功后，用 vault.biometricKey 解密
    if (vault.status === 'locked' && vault.encryptedBookmarksForBiometric) {
      const snapshot = await CryptoEngine.decrypt(
        vault.encryptedBookmarksForBiometric,
        vault.id // 用vaultId作为生物识别解密的辅助密钥
      );
      if (snapshot) {
        await this._restoreBookmarks(vault.folderId, snapshot, vault.folderLocation);
        vault.status = 'unlocked';
        vault.encryptedBookmarks = null;
        vault.encryptedBookmarksForBiometric = null;
        // 如果重建了文件夹，folderId可能已更新
        const updatedVault = await Storage.getVault(vaultId);
        if (updatedVault && updatedVault.folderId !== vault.folderId) {
          vault.folderId = updatedVault.folderId;
        }
        vault.folderLocation = null;
        await Storage.saveVault(vaultId, vault);
        await Storage.setUnlockedVault(vaultId, vault.passwordHash.hash);
        return { success: true };
      }
    }
    // 指纹验证成功但没有biometric加密版本，仍标记为解锁（用户需要用密码重锁一次以生成）
    await Storage.setUnlockedVault(vaultId, vault.passwordHash.hash);
    return { success: true };
  },

  // 锁定保险箱（需要密码来加密书签）
  async lock(vaultId, password, skipBackup = false) {
    return await this._doLock(vaultId, password, null, skipBackup);
  },

  // 用恢复密钥重置密码
  async resetWithRecoveryKey(vaultId, recoveryKey, newPassword) {
    const vault = await Storage.getVault(vaultId);
    if (!vault) return { success: false, error: 'vault_not_found' };

    const recoveryPassword = CryptoEngine.recoveryKeyToPassword(recoveryKey);
    const decrypted = await CryptoEngine.decrypt(vault.encryptedPassword, recoveryPassword);

    if (!decrypted) {
      return { success: false, error: 'wrong_key' };
    }

    const oldPassword = decrypted.password;

    // 如果书签当前是锁定状态，先用旧密码解密，再用新密码重新加密
    if (vault.status === 'locked' && vault.encryptedBookmarks) {
      const snapshot = await CryptoEngine.decrypt(vault.encryptedBookmarks, oldPassword);
      if (snapshot) {
        vault.encryptedBookmarks = await CryptoEngine.encrypt(snapshot, newPassword);
      }
    }

    const passwordHash = await CryptoEngine.hashPassword(newPassword);
    const newRecoveryKey = CryptoEngine.generateRecoveryKey();
    const newRecoveryPassword = CryptoEngine.recoveryKeyToPassword(newRecoveryKey);
    const encryptedPassword = await CryptoEngine.encrypt({ password: newPassword }, newRecoveryPassword);
    const encryptedRecoveryKey = await CryptoEngine.encrypt({ recoveryKey: newRecoveryKey }, newPassword);

    vault.passwordHash = passwordHash;
    vault.encryptedPassword = encryptedPassword;
    vault.encryptedRecoveryKey = encryptedRecoveryKey;

    await Storage.saveVault(vaultId, vault);
    await Storage.clearFailRecord(vaultId);

    return { success: true, newRecoveryKey };
  },

  // 更改密码（需要旧密码）
  async changePassword(vaultId, oldPassword, newPassword, newHint) {
    const vault = await Storage.getVault(vaultId);
    if (!vault) return { success: false, error: 'vault_not_found' };

    const valid = await CryptoEngine.verifyPassword(oldPassword, vault.passwordHash);
    if (!valid) return { success: false, error: 'wrong_password' };

    // 如果书签当前是锁定状态，用新密码重新加密
    if (vault.status === 'locked' && vault.encryptedBookmarks) {
      const snapshot = await CryptoEngine.decrypt(vault.encryptedBookmarks, oldPassword);
      if (snapshot) {
        vault.encryptedBookmarks = await CryptoEngine.encrypt(snapshot, newPassword);
      }
    }

    const passwordHash = await CryptoEngine.hashPassword(newPassword);
    const newRecoveryKey = CryptoEngine.generateRecoveryKey();
    const newRecoveryPassword = CryptoEngine.recoveryKeyToPassword(newRecoveryKey);
    const encryptedPassword = await CryptoEngine.encrypt({ password: newPassword }, newRecoveryPassword);
    const encryptedRecoveryKey = await CryptoEngine.encrypt({ recoveryKey: newRecoveryKey }, newPassword);

    vault.passwordHash = passwordHash;
    vault.hint = newHint !== undefined ? newHint : vault.hint;
    vault.encryptedPassword = encryptedPassword;
    vault.encryptedRecoveryKey = encryptedRecoveryKey;

    await Storage.saveVault(vaultId, vault);
    return { success: true, newRecoveryKey };
  },

  // 获取恢复密钥（需要密码）
  async getRecoveryKey(vaultId, password) {
    const vault = await Storage.getVault(vaultId);
    if (!vault) return { success: false };

    const valid = await CryptoEngine.verifyPassword(password, vault.passwordHash);
    if (!valid) return { success: false, error: 'wrong_password' };

    const decrypted = await CryptoEngine.decrypt(vault.encryptedRecoveryKey, password);
    if (!decrypted) return { success: false, error: 'decrypt_failed' };

    return { success: true, recoveryKey: decrypted.recoveryKey };
  },

  // 获取所有保险箱列表
  async listVaults() {
    const vaults = await Storage.getAllVaults();
    return Object.values(vaults).map(v => ({
      id: v.id,
      vaultName: v.vaultName,
      folderId: v.folderId,
      folderName: v.folderName,
      createdAt: v.createdAt,
      webAuthnEnabled: v.webAuthnEnabled || false,
      hint: v.hint || '',
      status: v.status || 'unlocked'
    }));
  },

  // 检查保险箱是否已解锁
  async isUnlocked(vaultId) {
    const vault = await Storage.getVault(vaultId);
    if (!vault) return false;
    if (vault.status === 'locked') return false;
    const unlocked = await Storage.getUnlockedVaults();
    return !!unlocked[vaultId];
  }
};
