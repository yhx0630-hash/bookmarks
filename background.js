// background.js - Service Worker
// 处理会话管理和下载请求

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'download') {
    // 处理下载请求
    chrome.downloads.download({
      url: message.url,
      filename: message.filename,
      saveAs: message.saveAs !== false // 默认 true，让用户选择位置
    }, (downloadId) => {
      if (chrome.runtime.lastError) {
        sendResponse({ success: false, error: chrome.runtime.lastError.message });
      } else {
        sendResponse({ success: true, downloadId });
      }
      // 清理 blob URL
      if (message.url.startsWith('blob:')) {
        setTimeout(() => {
          try {
            URL.revokeObjectURL(message.url);
          } catch (e) {}
        }, 1000);
      }
    });
    return true; // 保持消息通道开放，等待异步响应
  }
  return false;
});

// 浏览器关闭时清理会话解锁状态已由 session storage 自动处理
