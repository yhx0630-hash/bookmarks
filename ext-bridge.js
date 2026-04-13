/**
 * 扩展 API 兜底：Safari Web Extension 通常提供 chrome.*，个别环境仅有 browser.*
 * 需在 bookmarks.js / storage.js 等之前加载。
 */
(function () {
  try {
    if (typeof globalThis.chrome === 'undefined' && typeof globalThis.browser !== 'undefined') {
      globalThis.chrome = globalThis.browser;
    }
  } catch (e) {
    /* ignore */
  }
})();
