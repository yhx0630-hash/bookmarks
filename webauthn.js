/**
 * BookmarkVault WebAuthn (指纹识别) 模块
 */

const WebAuthnManager = {

  // 注册指纹（绑定到保险箱）
  async register(vaultId, password) {
    const vault = await Storage.getVault(vaultId);
    if (!vault) return { success: false, error: 'vault_not_found' };

    // 验证密码
    const valid = await CryptoEngine.verifyPassword(password, vault.passwordHash);
    if (!valid) return { success: false, error: 'wrong_password' };

    try {
      const challenge = CryptoEngine.randomBytes(32);
      const userId = CryptoEngine.randomBytes(16);

      const credential = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: {
            name: 'BookmarkVault',
            id: chrome.runtime.id
          },
          user: {
            id: userId,
            name: `vault_${vaultId}`,
            displayName: vault.vaultName
          },
          pubKeyCredParams: [
            { alg: -7, type: 'public-key' },   // ES256
            { alg: -257, type: 'public-key' }  // RS256
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required'
          },
          timeout: 60000,
          attestation: 'none'
        }
      });

      // 存储凭证信息
      const creds = await Storage.getWebAuthnCreds();
      const credentialId = CryptoEngine.toBase64(new Uint8Array(credential.rawId));
      
      // 用密码加密凭证ID（这样只有知道密码的人才能查看绑定关系）
      const encryptedCred = await CryptoEngine.encrypt({ credentialId }, password);
      
      creds[vaultId] = {
        credentialId,
        encryptedCred,
        registeredAt: Date.now()
      };
      await Storage.saveWebAuthnCreds(creds);

      // 更新保险箱
      vault.webAuthnEnabled = true;
      await Storage.saveVault(vaultId, vault);

      return { success: true };
    } catch (e) {
      if (e.name === 'NotAllowedError') {
        return { success: false, error: 'user_cancelled' };
      }
      return { success: false, error: e.message };
    }
  },

  // 指纹验证解锁
  async authenticate(vaultId) {
    const creds = await Storage.getWebAuthnCreds();
    const credInfo = creds[vaultId];
    if (!credInfo) return { success: false, error: 'no_credential' };

    // 检查锁定
    const lockStatus = await VaultManager.checkLock(vaultId);
    if (lockStatus.locked) {
      return { success: false, locked: true, remaining: lockStatus.remaining };
    }

    try {
      const challenge = CryptoEngine.randomBytes(32);
      const credentialId = CryptoEngine.fromBase64(credInfo.credentialId);

      const assertion = await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [{
            id: credentialId,
            type: 'public-key',
            transports: ['internal']
          }],
          userVerification: 'required',
          timeout: 60000
        }
      });

      if (assertion) {
        // 指纹验证成功，直接解锁
        const vault = await Storage.getVault(vaultId);
        await Storage.clearFailRecord(vaultId);
        await Storage.setUnlockedVault(vaultId, vault.passwordHash.hash);
        return { success: true, method: 'biometric' };
      }
      return { success: false, error: 'assertion_failed' };
    } catch (e) {
      if (e.name === 'NotAllowedError') {
        return { success: false, error: 'user_cancelled' };
      }
      return { success: false, error: e.message };
    }
  },

  // 禁用指纹
  async disable(vaultId, password) {
    const vault = await Storage.getVault(vaultId);
    if (!vault) return { success: false };

    const valid = await CryptoEngine.verifyPassword(password, vault.passwordHash);
    if (!valid) return { success: false, error: 'wrong_password' };

    const creds = await Storage.getWebAuthnCreds();
    delete creds[vaultId];
    await Storage.saveWebAuthnCreds(creds);
    
    vault.webAuthnEnabled = false;
    await Storage.saveVault(vaultId, vault);
    
    return { success: true };
  },

  // 检查平台是否支持
  async isSupported() {
    try {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch {
      return false;
    }
  }
};
