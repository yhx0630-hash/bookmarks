/**
 * BookmarkVault 备份工具
 * 导出书签为 Chrome 兼容的 HTML 格式（Netscape Bookmark File Format）
 */

const BackupManager = {
  // 将书签快照转换为 HTML 格式
  snapshotToHTML(snapshot, vaultName) {
    const escapeHTML = (str) => {
      if (!str) return '';
      return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;');
    };

    const formatDate = (timestamp) => {
      const date = timestamp ? new Date(timestamp) : new Date();
      // Chrome 书签格式: Seconds since epoch (not milliseconds)
      return Math.floor(date.getTime() / 1000);
    };

    const buildTree = (items, level = 1) => {
      if (!items || items.length === 0) return '';
      
      let html = '';
      const indent = '  '.repeat(level);
      
      for (const item of items) {
        if (item.url) {
          // 书签
          const addDate = formatDate(item.dateAdded);
          html += `${indent}<DT><A HREF="${escapeHTML(item.url)}" ADD_DATE="${addDate}">${escapeHTML(item.title)}</A>\n`;
        } else {
          // 文件夹
          const addDate = formatDate(item.dateAdded);
          const lastModified = formatDate(item.dateGroupModified);
          html += `${indent}<DT><H3 ADD_DATE="${addDate}" LAST_MODIFIED="${lastModified}">${escapeHTML(item.title)}</H3>\n`;
          html += `${indent}<DL><p>\n`;
          html += buildTree(item.children, level + 1);
          html += `${indent}</DL><p>\n`;
        }
      }
      
      return html;
    };

    const now = new Date();
    const timestamp = formatDate(now);
    
    let html = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3 ADD_DATE="${timestamp}" LAST_MODIFIED="${timestamp}">${escapeHTML(vaultName || 'BookmarkVault Backup')}</H3>
  <DL><p>
${buildTree(snapshot.children || [snapshot], 2)}  </DL><p>
</DL><p>
`;

    return html;
  },

  // 触发文件下载（使用 Chrome 的 showSaveFilePicker API，让用户选择位置）
  async downloadHTML(htmlContent, filename) {
    try {
      // 优先使用 File System Access API，让用户选择保存位置
      if ('showSaveFilePicker' in window) {
        const handle = await window.showSaveFilePicker({
          suggestedName: filename || 'bookmark-backup.html',
          types: [{
            description: 'HTML Bookmark File',
            accept: { 'text/html': ['.html'] }
          }]
        });
        
        const writable = await handle.createWritable();
        await writable.write(htmlContent);
        await writable.close();
        
        return { success: true, method: 'picker' };
      }
    } catch (err) {
      // 用户取消或 API 不支持，回退到传统下载
      if (err.name === 'AbortError') {
        return { success: false, error: 'user_cancelled' };
      }
      console.log('File System Access API failed, falling back:', err.message);
    }
    
    // 回退：使用传统下载方式
    return this.downloadHTMLFallback(htmlContent, filename);
  },

  // 传统下载方式（直接下载到默认位置）
  downloadHTMLFallback(htmlContent, filename) {
    return new Promise((resolve) => {
      const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || 'bookmark-backup.html';
      
      // 监听下载是否成功
      const cleanup = () => {
        URL.revokeObjectURL(url);
        document.body.removeChild(a);
      };
      
      a.addEventListener('click', () => {
        setTimeout(() => {
          cleanup();
          resolve({ success: true, method: 'fallback' });
        }, 100);
      });
      
      document.body.appendChild(a);
      a.click();
    });
  },

  // 导出保险箱书签为 HTML
  async exportVaultToHTML(vaultId, vaultData) {
    const vault = vaultData || await Storage.getVault(vaultId);
    if (!vault) return { success: false, error: 'vault_not_found' };

    let snapshot;
    if (vault.status === 'locked' && vault.encryptedBookmarks) {
      // 锁定状态需要密码才能导出，这里返回错误
      return { success: false, error: 'vault_locked' };
    } else {
      // 未锁定状态，从书签栏读取
      const subTree = await BookmarkManager.getSubTree(vault.folderId);
      if (!subTree) return { success: false, error: 'folder_not_found' };
      snapshot = BookmarkManager.snapshotSubTree(subTree);
    }

    const html = this.snapshotToHTML(snapshot, vault.vaultName);
    const filename = `bookmark-backup-${vault.vaultName.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_')}-${new Date().toISOString().slice(0, 10)}.html`;
    
    return this.downloadHTML(html, filename);
  },

  // 从快照直接导出（用于锁定前的备份）
  async exportSnapshot(snapshot, vaultName) {
    const html = this.snapshotToHTML(snapshot, vaultName);
    const filename = `bookmark-backup-${(vaultName || 'vault').replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_')}-${new Date().toISOString().slice(0, 10)}.html`;
    
    return this.downloadHTML(html, filename);
  },

  // 生成备份文件名
  _generateBackupFilename(vaultName) {
    const safeName = (vaultName || 'vault').replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '_');
    return `bookmark-backup-${safeName}.html`;
  },

  /**
   * 获取 BookmarkVault 备份文件夹路径（自动模式 - 隐藏目录）
   * 注意：Chrome downloads API 只能保存到下载文件夹，所以实际路径是 ~/Downloads/.bookmarkvault/backups
   * @returns {string} - 文件夹路径（使用 $HOME 变量，终端可识别）
   */
  getBackupFolderPath() {
    // Chrome downloads API 限制：只能保存到下载文件夹或其子目录
    // 所以实际路径是下载文件夹下的隐藏子目录
    const platform = navigator.platform.toLowerCase();
    if (platform.includes('win')) {
      return '%USERPROFILE%\\Downloads\\.bookmarkvault\\backups';
    } else {
      // Mac/Linux 使用 $HOME 环境变量，终端可以正确解析
      return '$HOME/Downloads/.bookmarkvault/backups';
    }
  },

  /**
   * 获取打开文件夹的终端命令
   * @returns {string} - 终端命令
   */
  getOpenFolderCommand() {
    const platform = navigator.platform.toLowerCase();
    const path = this.getBackupFolderPath();
    if (platform.includes('mac')) {
      // Mac: open 命令不需要引号，$HOME 会被正确解析
      return `open ${path}`;
    } else if (platform.includes('win')) {
      return `explorer "${path}"`;
    } else {
      return `xdg-open ${path}`;
    }
  },

  /**
   * 获取扩展存储中保存的备份路径信息
   * @param {string} vaultId - 保险箱ID
   * @returns {Promise<Object>} - { folderPath, command }
   */
  async getStoredBackupPathInfo(vaultId) {
    const storageKey = `backup_path_${vaultId}`;
    const result = await chrome.storage.local.get(storageKey);
    if (result[storageKey]) {
      return result[storageKey];
    }
    // 默认路径
    return {
      folderPath: this.getBackupFolderPath(),
      command: this.getOpenFolderCommand()
    };
  },

  /**
   * 保存备份路径信息到扩展存储
   * @param {string} vaultId - 保险箱ID
   * @param {string} folderPath - 文件夹路径
   * @param {string} command - 打开命令
   */
  async saveBackupPathInfo(vaultId, folderPath, command) {
    const storageKey = `backup_path_${vaultId}`;
    await chrome.storage.local.set({
      [storageKey]: {
        folderPath,
        command,
        savedAt: Date.now()
      }
    });
  },

  /**
   * 自动保存HTML到扩展存储和隐藏文件夹（双保险）
   * @param {Object} snapshot - 书签快照
   * @param {string} vaultId - 保险箱ID
   * @param {string} vaultName - 保险箱名称
   * @returns {Promise<Object>} - { success, filename, html, folderPath, command, error? }
   */
  async autoSaveToStorage(snapshot, vaultId, vaultName) {
    try {
      const html = this.snapshotToHTML(snapshot, vaultName);
      const filename = this._generateBackupFilename(vaultName);
      const storageKey = `backup_html_${vaultId}`;

      // 1. 保存到 Chrome 扩展存储（用于恢复）
      await chrome.storage.local.set({
        [storageKey]: {
          html: html,
          filename: filename,
          savedAt: Date.now(),
          vaultName: vaultName
        }
      });

      // 2. 同时保存到隐藏文件夹（用户可访问但不显眼）
      const downloadResult = await this.saveToHiddenFolder(html, filename, vaultId);

      return {
        success: true,
        filename,
        html,
        method: 'storage',
        folderPath: downloadResult.folderPath || this.getBackupFolderPath(),
        command: downloadResult.command || this.getOpenFolderCommand(),
        downloadSuccess: downloadResult.success,
        downloadPath: downloadResult.path
      };
    } catch (err) {
      console.error('自动保存备份失败:', err);
      return { success: false, error: err.message };
    }
  },

  /**
   * 保存HTML到用户目录下的隐藏文件夹
   * @param {string} htmlContent - HTML内容
   * @param {string} filename - 文件名
   * @param {string} vaultId - 保险箱ID
   * @returns {Promise<Object>} - { success, path?, folderPath?, command?, error? }
   */
  async saveToHiddenFolder(htmlContent, filename, vaultId) {
    return new Promise((resolve) => {
      const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);

      // 使用 Chrome downloads API 保存到用户目录下的隐藏文件夹
      if (typeof chrome !== 'undefined' && chrome.downloads) {
        // 使用 .bookmarkvault/backups 作为子目录（Chrome downloads API 只能保存到下载文件夹或其子目录）
        // 实际路径会是：下载文件夹/.bookmarkvault/backups/
        chrome.downloads.download({
          url: url,
          filename: `.bookmarkvault/backups/${filename}`,
          conflictAction: 'overwrite',
          saveAs: false  // 不提示用户，直接保存
        }, async (downloadId) => {
          URL.revokeObjectURL(url);
          if (chrome.runtime.lastError) {
            resolve({ success: false, error: chrome.runtime.lastError.message });
          } else {
            // 获取实际的下载文件夹路径
            const folderPath = await this.getActualBackupFolderPath();
            const command = this.getOpenFolderCommandForPath(folderPath);
            // 保存路径信息
            await this.saveBackupPathInfo(vaultId, folderPath, command);
            resolve({ 
              success: true, 
              path: `.bookmarkvault/backups/${filename}`,
              folderPath,
              command
            });
          }
        });
      } else {
        // 回退：使用传统下载
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => {
          URL.revokeObjectURL(url);
          const folderPath = this.getBackupFolderPath();
          const command = this.getOpenFolderCommand();
          resolve({ 
            success: true, 
            path: filename,
            folderPath,
            command
          });
        }, 100);
      }
    });
  },

  /**
   * 获取实际的备份文件夹完整路径
   * @returns {Promise<string>} - 完整路径（使用 $HOME 或 %USERPROFILE% 变量）
   */
  async getActualBackupFolderPath() {
    return new Promise((resolve) => {
      const platform = navigator.platform.toLowerCase();
      // Chrome downloads API 只能保存到下载文件夹
      // 所以实际路径固定为：下载文件夹/.bookmarkvault/backups
      if (platform.includes('mac')) {
        resolve('$HOME/Downloads/.bookmarkvault/backups');
      } else if (platform.includes('win')) {
        resolve('%USERPROFILE%\\Downloads\\.bookmarkvault\\backups');
      } else {
        resolve('$HOME/Downloads/.bookmarkvault/backups');
      }
    });
  },

  /**
   * 根据实际路径生成打开命令
   * @param {string} path - 文件夹路径
   * @returns {string} - 终端命令
   */
  getOpenFolderCommandForPath(path) {
    const platform = navigator.platform.toLowerCase();
    if (platform.includes('mac')) {
      return `open "${path}"`;
    } else if (platform.includes('win')) {
      return `explorer "${path}"`;
    } else {
      return `xdg-open "${path}"`;
    }
  },

  /**
   * 从扩展存储读取备份
   * @param {string} vaultId - 保险箱ID
   * @returns {Promise<Object>} - { success, html?, filename?, savedAt?, error? }
   */
  async readFromStorage(vaultId) {
    try {
      const storageKey = `backup_html_${vaultId}`;
      const result = await chrome.storage.local.get(storageKey);
      
      if (!result[storageKey]) {
        return { success: false, error: 'no_backup_found' };
      }
      
      return {
        success: true,
        html: result[storageKey].html,
        filename: result[storageKey].filename,
        savedAt: result[storageKey].savedAt,
        vaultName: result[storageKey].vaultName
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  },

  /**
   * 对比快照与存储中的备份是否相同
   * @param {Object} snapshot - 当前书签快照
   * @param {string} vaultId - 保险箱ID
   * @returns {Promise<Object>} - { hasBackup, isSame, backupInfo? }
   */
  async compareWithStoredBackup(snapshot, vaultId) {
    const stored = await this.readFromStorage(vaultId);
    
    if (!stored.success) {
      return { hasBackup: false, isSame: false };
    }
    
    // 解析存储的HTML并对比
    const parsed = this.parseHTMLBookmarks(stored.html);
    const isSame = this.compareSnapshotWithHTML(snapshot, parsed);
    
    return {
      hasBackup: true,
      isSame,
      backupInfo: {
        filename: stored.filename,
        savedAt: stored.savedAt
      }
    };
  },

  /**
   * 导出存储中的备份到用户自选位置
   * @param {string} vaultId - 保险箱ID
   * @returns {Promise<Object>} - { success, method?, error? }
   */
  async exportStoredBackup(vaultId) {
    const stored = await this.readFromStorage(vaultId);
    if (!stored.success) {
      return { success: false, error: 'no_backup_found' };
    }
    
    // 添加导出时间戳到文件名
    const date = new Date().toISOString().slice(0, 10);
    const baseName = stored.filename.replace('.html', '');
    const exportFilename = `${baseName}-${date}.html`;
    
    return this.downloadHTML(stored.html, exportFilename);
  },

  // 解析 HTML 书签文件（Netscape Bookmark File Format）
  parseHTMLBookmarks(htmlContent) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlContent, 'text/html');
    
    const bookmarks = [];
    
    // 递归解析 DL/DT 结构
    const parseDL = (dlElement, parentTitle = '') => {
      const items = [];
      let currentDT = null;
      
      for (const child of dlElement.children) {
        if (child.tagName === 'DT') {
          currentDT = child;
          const aTag = child.querySelector(':scope > A');
          const h3Tag = child.querySelector(':scope > H3');
          const nestedDL = child.querySelector(':scope > DL');
          
          if (aTag) {
            // 书签
            items.push({
              type: 'bookmark',
              title: aTag.textContent.trim(),
              url: aTag.getAttribute('HREF'),
              addDate: aTag.getAttribute('ADD_DATE'),
              icon: aTag.getAttribute('ICON')
            });
          } else if (h3Tag) {
            // 文件夹
            const folder = {
              type: 'folder',
              title: h3Tag.textContent.trim(),
              addDate: h3Tag.getAttribute('ADD_DATE'),
              lastModified: h3Tag.getAttribute('LAST_MODIFIED'),
              children: []
            };
            
            // 递归解析子内容
            if (nestedDL) {
              folder.children = parseDL(nestedDL, folder.title);
            }
            
            items.push(folder);
          }
        }
      }
      
      return items;
    };
    
    // 找到根 DL
    const rootDL = doc.querySelector('DL');
    if (rootDL) {
      return {
        title: doc.querySelector('H1')?.textContent?.trim() || 'Imported Bookmarks',
        items: parseDL(rootDL)
      };
    }
    
    return { title: 'Imported Bookmarks', items: [] };
  },

  // 读取用户选择的 HTML 文件
  async readHTMLFile() {
    try {
      // 使用 File System Access API 选择文件
      if ('showOpenFilePicker' in window) {
        const [handle] = await window.showOpenFilePicker({
          types: [{
            description: 'HTML Bookmark Files',
            accept: { 'text/html': ['.html', '.htm'] }
          }],
          multiple: false
        });
        
        const file = await handle.getFile();
        const content = await file.text();
        const parsed = this.parseHTMLBookmarks(content);
        
        return {
          success: true,
          filename: file.name,
          content: parsed,
          rawContent: content
        };
      }
    } catch (err) {
      if (err.name === 'AbortError') {
        return { success: false, error: 'user_cancelled' };
      }
      console.log('File System Access API failed, falling back:', err.message);
    }
    
    // 回退到传统 input file 方式
    return this.readHTMLFileFallback();
  },

  // 传统文件读取方式
  readHTMLFileFallback() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.html,.htm';
      
      input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) {
          resolve({ success: false, error: 'user_cancelled' });
          return;
        }
        
        try {
          const content = await file.text();
          const parsed = this.parseHTMLBookmarks(content);
          
          resolve({
            success: true,
            filename: file.name,
            content: parsed,
            rawContent: content
          });
        } catch (err) {
          resolve({ success: false, error: err.message });
        }
      });
      
      input.click();
    });
  },

  /**
   * 对比快照与已保存的HTML书签是否相同
   * @param {Object} snapshot - 当前书签快照
   * @param {Object} savedHTMLParsed - 已解析的HTML书签数据
   * @returns {boolean} - 是否相同
   */
  compareSnapshotWithHTML(snapshot, savedHTMLParsed) {
    // 标准化快照数据
    const normalizeSnapshot = (items) => {
      if (!items) return [];
      return items.map(item => {
        if (item.url) {
          return { type: 'bookmark', title: item.title || '', url: item.url };
        } else {
          return {
            type: 'folder',
            title: item.title || '',
            children: normalizeSnapshot(item.children)
          };
        }
      }).sort((a, b) => {
        // 按类型和标题排序，确保顺序无关
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return (a.title || '').localeCompare(b.title || '');
      });
    };

    // 标准化HTML数据（递归提取）
    const normalizeHTML = (items) => {
      if (!items) return [];
      const result = [];
      for (const item of items) {
        if (item.type === 'bookmark') {
          result.push({ type: 'bookmark', title: item.title || '', url: item.url || '' });
        } else if (item.type === 'folder') {
          result.push({
            type: 'folder',
            title: item.title || '',
            children: normalizeHTML(item.children)
          });
        }
      }
      return result.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return (a.title || '').localeCompare(b.title || '');
      });
    };

    // 深度比较两个标准化后的数组
    const deepEqual = (arr1, arr2) => {
      if (arr1.length !== arr2.length) return false;
      for (let i = 0; i < arr1.length; i++) {
        const a = arr1[i];
        const b = arr2[i];
        if (a.type !== b.type) return false;
        if (a.title !== b.title) return false;
        if (a.type === 'bookmark' && a.url !== b.url) return false;
        if (a.type === 'folder') {
          if (!deepEqual(a.children, b.children)) return false;
        }
      }
      return true;
    };

    const snapItems = normalizeSnapshot(snapshot.children || [snapshot]);
    const htmlItems = normalizeHTML(savedHTMLParsed.items || []);

    // 如果HTML有根文件夹包装，取其子内容
    const htmlChildren = htmlItems.length === 1 && htmlItems[0].type === 'folder'
      ? htmlItems[0].children
      : htmlItems;

    return deepEqual(snapItems, htmlChildren);
  },

  /**
   * 锁定前智能导出：自动保存到存储，对比无变化则跳过
   * @param {Object} snapshot - 当前书签快照
   * @param {string} vaultId - 保险箱ID
   * @param {string} vaultName - 保险箱名称
   * @returns {Promise<Object>} - { success, skipped, method?, error? }
   */
  async exportSnapshotSmart(snapshot, vaultId, vaultName) {
    // 1. 先对比存储中的备份
    const compareResult = await this.compareWithStoredBackup(snapshot, vaultId);
    
    if (compareResult.hasBackup && compareResult.isSame) {
      // 内容未变更，跳过保存
      return {
        success: true,
        skipped: true,
        message: '书签内容未变更，跳过备份',
        method: 'storage',
        filename: compareResult.backupInfo.filename
      };
    }
    
    // 2. 内容有变更或首次备份，自动保存到存储和下载文件夹
    const saveResult = await this.autoSaveToStorage(snapshot, vaultId, vaultName);

    if (saveResult.success) {
      return {
        success: true,
        skipped: false,
        method: 'storage',
        filename: saveResult.filename,
        folderPath: saveResult.folderPath,
        command: saveResult.command,
        message: compareResult.hasBackup ? '书签已更新，自动保存备份' : '首次备份已创建'
      };
    }

    return { success: false, error: saveResult.error };
  },

  /**
   * 用户手动导出备份（自选位置）
   * @param {string} vaultId - 保险箱ID
   * @param {Object} vaultData - 保险箱数据（可选，用于当前状态导出）
   * @returns {Promise<Object>} - { success, method?, error? }
   */
  async manualExport(vaultId, vaultData) {
    // 优先尝试从存储导出已有的备份
    const storedExport = await this.exportStoredBackup(vaultId);
    if (storedExport.success) {
      return storedExport;
    }

    // 存储中没有，尝试实时导出当前状态
    return this.exportVaultToHTML(vaultId, vaultData);
  },

  /**
   * 保存备份设置
   * @param {string} vaultId - 保险箱ID
   * @param {Object} settings - { mode: 'auto'|'manual', fileHandle? }
   */
  async saveBackupSettings(vaultId, settings) {
    const storageKey = `backup_settings_${vaultId}`;
    await chrome.storage.local.set({
      [storageKey]: {
        mode: settings.mode || 'auto',
        savedAt: Date.now()
      }
    });
  },

  /**
   * 读取备份设置
   * @param {string} vaultId - 保险箱ID
   * @returns {Promise<Object>} - { mode, savedAt }
   */
  async getBackupSettings(vaultId) {
    const storageKey = `backup_settings_${vaultId}`;
    const result = await chrome.storage.local.get(storageKey);
    return result[storageKey] || { mode: 'auto', savedAt: null };
  },

  /**
   * 手动模式：保存到用户选择的位置 + 本地存储
   * @param {Object} snapshot - 书签快照
   * @param {string} vaultId - 保险箱ID
   * @param {string} vaultName - 保险箱名称
   * @returns {Promise<Object>} - { success, method?, error? }
   */
  async exportSnapshotManual(snapshot, vaultId, vaultName) {
    const html = this.snapshotToHTML(snapshot, vaultName);
    const filename = this._generateBackupFilename(vaultName);

    // 1. 先保存到扩展存储（本地副本）
    await this.autoSaveToStorage(snapshot, vaultId, vaultName);

    // 2. 让用户选择保存位置
    try {
      const result = await this.downloadHTML(html, filename);
      if (result.success) {
        return {
          success: true,
          method: 'manual',
          filename,
          message: '已保存到自选位置并保留本地副本'
        };
      }
      if (result.error === 'user_cancelled') {
        // 用户取消了选择，但本地副本已保存
        return {
          success: true,
          method: 'storage',
          filename,
          message: '已保存本地副本（用户取消自选位置）'
        };
      }
      return result;
    } catch (err) {
      // 自选位置失败，但本地副本已保存
      return {
        success: true,
        method: 'storage',
        filename,
        message: '已保存本地副本（自选位置失败）'
      };
    }
  },

  /**
   * 智能导出（根据设置选择模式）
   * @param {Object} snapshot - 书签快照
   * @param {string} vaultId - 保险箱ID
   * @param {string} vaultName - 保险箱名称
   * @returns {Promise<Object>} - { success, skipped, method?, error? }
   */
  async exportSnapshotByMode(snapshot, vaultId, vaultName) {
    const settings = await this.getBackupSettings(vaultId);

    if (settings.mode === 'manual') {
      // 手动模式：保存到自选位置 + 本地副本
      return this.exportSnapshotManual(snapshot, vaultId, vaultName);
    } else {
      // 自动模式：仅保存到扩展存储
      return this.exportSnapshotSmart(snapshot, vaultId, vaultName);
    }
  },

  /**
   * 恢复时读取备份（自动模式从存储读取，手动模式优先从存储读取）
   * @param {string} vaultId - 保险箱ID
   * @returns {Promise<Object>} - { success, html?, filename?, error? }
   */
  async readBackupForRestore(vaultId) {
    // 优先从扩展存储读取（两种模式都支持）
    const stored = await this.readFromStorage(vaultId);
    if (stored.success) {
      return stored;
    }

    return { success: false, error: 'no_backup_found' };
  },

  /**
   * 获取上次备份信息
   * @param {string} vaultId - 保险箱ID
   * @returns {Promise<Object>} - { hasBackup, filename?, savedAt?, mode? }
   */
  async getLastBackupInfo(vaultId) {
    const settings = await this.getBackupSettings(vaultId);
    const stored = await this.readFromStorage(vaultId);

    return {
      hasBackup: stored.success,
      filename: stored.success ? stored.filename : null,
      savedAt: stored.success ? stored.savedAt : null,
      mode: settings.mode
    };
  }
};
