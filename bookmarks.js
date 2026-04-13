/**
 * BookmarkVault 书签管理模块
 */

const BookmarkManager = {

  // 获取所有书签树
  async getBookmarkTree() {
    return new Promise(resolve => {
      chrome.bookmarks.getTree(resolve);
    });
  },

  // 递归获取所有文件夹
  extractFolders(nodes, depth = 0) {
    const folders = [];
    for (const node of nodes) {
      if (node.children) {
        if (node.id !== '0') { // 排除根节点
          folders.push({
            id: node.id,
            title: node.title || '(未命名文件夹)',
            depth: depth,
            parentId: node.parentId
          });
        }
        folders.push(...this.extractFolders(node.children, depth + 1));
      }
    }
    return folders;
  },

  // 获取文件夹内所有书签（含子文件夹）
  async getFolderBookmarks(folderId) {
    return new Promise(resolve => {
      chrome.bookmarks.getSubTree(folderId, nodes => {
        const bookmarks = [];
        const traverse = (items) => {
          for (const item of items) {
            if (item.url) {
              bookmarks.push({
                id: item.id,
                title: item.title,
                url: item.url,
                parentId: item.parentId,
                dateAdded: item.dateAdded
              });
            } else if (item.children) {
              traverse(item.children);
            }
          }
        };
        traverse(nodes);
        resolve(bookmarks);
      });
    });
  },

  // 获取文件夹信息
  async getFolder(folderId) {
    return new Promise(resolve => {
      chrome.bookmarks.get(folderId, results => {
        resolve(results ? results[0] : null);
      });
    });
  },

  // 获取子树信息
  async getSubTree(folderId) {
    return new Promise(resolve => {
      chrome.bookmarks.getSubTree(folderId, results => {
        resolve(results ? results[0] : null);
      });
    });
  },

  // 搜索书签
  async searchBookmarks(query) {
    return new Promise(resolve => {
      chrome.bookmarks.search(query, resolve);
    });
  },

  // 递归快照整个子树（含文件夹结构）
  snapshotSubTree(node) {
    const snap = {
      id: node.id,
      title: node.title || '',
      parentId: node.parentId,
      index: node.index
    };
    if (node.url) {
      snap.url = node.url;
    } else {
      snap.children = (node.children || []).map(c => this.snapshotSubTree(c));
    }
    return snap;
  },

  // 快照文件夹的位置信息（用于锁定时删除文件夹，解锁时重建）
  async snapshotFolderLocation(folderId) {
    return new Promise((resolve) => {
      chrome.bookmarks.get(folderId, (results) => {
        if (results && results[0]) {
          resolve({
            parentId: results[0].parentId,
            index: results[0].index,
            title: results[0].title
          });
        } else {
          resolve(null);
        }
      });
    });
  },

  // 递归删除文件夹下所有书签和子文件夹，但保留根文件夹节点本身
  async deleteSubTreeContents(folderId) {
    return new Promise((resolve, reject) => {
      chrome.bookmarks.getSubTree(folderId, async (results) => {
        if (chrome.runtime.lastError) return reject(chrome.runtime.lastError);
        const folder = results[0];
        if (!folder || !folder.children) return resolve();
        // 删除所有直接子项（Chrome会递归删除子文件夹）
        for (const child of folder.children) {
          await new Promise((res, rej) => {
            if (child.url) {
              chrome.bookmarks.remove(child.id, () => {
                if (chrome.runtime.lastError) rej(chrome.runtime.lastError);
                else res();
              });
            } else {
              chrome.bookmarks.removeTree(child.id, () => {
                if (chrome.runtime.lastError) rej(chrome.runtime.lastError);
                else res();
              });
            }
          });
        }
        resolve();
      });
    });
  },

  // 递归重建子树到指定父文件夹下
  async restoreSubTree(parentId, children) {
    for (const item of children) {
      if (item.url) {
        // 创建书签
        await new Promise((resolve, reject) => {
          chrome.bookmarks.create({
            parentId,
            title: item.title,
            url: item.url
          }, result => {
            if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
            else resolve(result);
          });
        });
      } else {
        // 创建子文件夹，再递归
        const newFolder = await new Promise((resolve, reject) => {
          chrome.bookmarks.create({
            parentId,
            title: item.title
          }, result => {
            if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
            else resolve(result);
          });
        });
        if (item.children && item.children.length > 0) {
          await this.restoreSubTree(newFolder.id, item.children);
        }
      }
    }
  },

  // 从导入的 HTML 数据创建书签
  async importFromParsedData(parentId, items) {
    let createdCount = 0;
    let folderCount = 0;

    const createItems = async (parent, itemList) => {
      for (const item of itemList) {
        if (item.type === 'bookmark' || item.url) {
          // 创建书签
          await new Promise((resolve, reject) => {
            chrome.bookmarks.create({
              parentId: parent,
              title: item.title,
              url: item.url
            }, result => {
              if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
              else {
                createdCount++;
                resolve(result);
              }
            });
          });
        } else if (item.type === 'folder' || !item.url) {
          // 创建文件夹
          const newFolder = await new Promise((resolve, reject) => {
            chrome.bookmarks.create({
              parentId: parent,
              title: item.title
            }, result => {
              if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
              else {
                folderCount++;
                resolve(result);
              }
            });
          });
          // 递归创建子项
          if (item.children && item.children.length > 0) {
            await createItems(newFolder.id, item.children);
          }
        }
      }
    };

    await createItems(parentId, items);
    return { createdCount, folderCount };
  }
};
