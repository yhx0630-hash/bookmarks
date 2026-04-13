/**
 * BookmarkVault 核心加密模块
 * 使用 Web Crypto API (AES-GCM 256-bit)
 */

const CryptoEngine = {
  
  // 从密码派生加密密钥
  async deriveKey(password, salt) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt,
        iterations: 310000,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt']
    );
  },

  // 生成随机字节
  randomBytes(length) {
    return crypto.getRandomValues(new Uint8Array(length));
  },

  // 将 Uint8Array 转为 Base64
  toBase64(bytes) {
    return btoa(String.fromCharCode(...bytes));
  },

  // 将 Base64 转为 Uint8Array
  fromBase64(b64) {
    return new Uint8Array(atob(b64).split('').map(c => c.charCodeAt(0)));
  },

  // 生成恢复密钥 (32字节 Base64)
  generateRecoveryKey() {
    const bytes = this.randomBytes(32);
    const hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
    // 格式化为 XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
    return hex.match(/.{1,8}/g).join('-').toUpperCase();
  },

  // 加密数据
  async encrypt(plaintext, password) {
    const salt = this.randomBytes(16);
    const iv = this.randomBytes(12);
    const key = await this.deriveKey(password, salt);
    const enc = new TextEncoder();
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      enc.encode(JSON.stringify(plaintext))
    );
    return {
      salt: this.toBase64(salt),
      iv: this.toBase64(iv),
      data: this.toBase64(new Uint8Array(encrypted))
    };
  },

  // 解密数据
  async decrypt(encryptedObj, password) {
    try {
      const salt = this.fromBase64(encryptedObj.salt);
      const iv = this.fromBase64(encryptedObj.iv);
      const data = this.fromBase64(encryptedObj.data);
      const key = await this.deriveKey(password, salt);
      const decrypted = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv },
        key,
        data
      );
      const dec = new TextDecoder();
      return JSON.parse(dec.decode(decrypted));
    } catch (e) {
      return null;
    }
  },

  // 加密并存储密码哈希（用于验证）
  async hashPassword(password) {
    const salt = this.randomBytes(16);
    const key = await this.deriveKey(password, salt);
    const exported = await crypto.subtle.exportKey('raw', key);
    return {
      salt: this.toBase64(salt),
      hash: this.toBase64(new Uint8Array(exported))
    };
  },

  // 验证密码
  async verifyPassword(password, storedHash) {
    try {
      const salt = this.fromBase64(storedHash.salt);
      const key = await this.deriveKey(password, salt);
      const exported = await crypto.subtle.exportKey('raw', key);
      const computedHash = this.toBase64(new Uint8Array(exported));
      return computedHash === storedHash.hash;
    } catch (e) {
      return false;
    }
  },

  // 从恢复密钥派生密码
  recoveryKeyToPassword(recoveryKey) {
    return recoveryKey.replace(/-/g, '').toLowerCase();
  }
};
