# BookmarkVault 📦

> Chrome / Safari 书签加密保险箱扩展（Safari 需用 Xcode 转换后安装）

## 功能特性

| 功能 | 说明 |
|------|------|
| 🔐 AES-256 加密 | 使用 Web Crypto API，AES-GCM 256位加密 |
| 📁 自选文件夹 | 可为不同的书签文件夹分别设置密码保险箱 |
| 🗝️ 独立密码 | 每个保险箱有独立密码和独立恢复密钥 |
| 👆 指纹识别 | 支持 WebAuthn 生物识别（指纹/面容ID）解锁 |
| 🔑 忘记密码 | 密码提示 + 恢复密钥重置双重保障 |
| ⏱️ 宽松惩罚 | 1-3次无惩罚，4-5次30秒，6-8次5分钟，9+次更长 |
| 🔄 密钥换密码 | 用恢复密钥可重置密码并生成新密钥 |

## 安装方法

1. 打开 Chrome，进入 `chrome://extensions/`
2. 打开右上角「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择 `BookmarkVault` 文件夹
5. 扩展图标出现在工具栏中

### 在 Safari（macOS）中使用

Safari 不接受与 Chrome 相同的「加载已解压扩展」方式，需要把本工程打成 **Safari Web Extension 应用**：

1. 安装 **Xcode**（App Store），并在终端执行：`sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`
2. 在项目根目录执行：`chmod +x scripts/convert-for-safari.sh && ./scripts/convert-for-safari.sh`
3. 在上级目录中会生成 Xcode 工程（名称含 `BookmarkVault`），用 Xcode 打开 `.xcodeproj`
4. 在 Signing 中选择你的 Apple ID 团队，**运行**一次宿主应用（▶︎）
5. 打开 **Safari → 设置 → 扩展**，勾选 BookmarkVault，并在工具栏中固定扩展图标

**说明：** 较新的 Safari / WebKit 已逐步支持扩展用的 `bookmarks` API；若弹窗提示「无法使用书签功能」，请将 **macOS 与 Safari 升级到最新正式版** 后重试。清单中已声明 `browser_specific_settings.safari`（建议 Safari 16.4+，含 `storage.session`）。

## 使用流程

### 创建保险箱
1. 点击扩展图标 → 「+」按钮
2. 选择要保护的书签文件夹
3. 设置密码和密码提示
4. **保存显示的恢复密钥**（只显示一次！）

### 解锁保险箱
- 输入密码解锁
- 或点击「指纹/面容ID解锁」（需先启用）

### 忘记密码
1. 解锁页面点击「忘记密码？」
2. 查看创建时的提示
3. 使用恢复密钥重置新密码

## 文件结构

```
BookmarkVault/
├── manifest.json       # 扩展清单
├── popup.html          # 主弹窗 UI
├── popup.js            # 弹窗逻辑
├── options.html        # 设置页面
├── background.js       # Service Worker
├── crypto.js           # AES-256 加密引擎
├── storage.js          # 数据存储模块
├── vault.js            # 保险箱核心逻辑
├── bookmarks.js        # 书签读取模块
├── webauthn.js         # 指纹识别模块
└── icons/              # 扩展图标
```

## 数据安全保护 (v1.1+)

### 锁定前自动备份
- 每次锁定前会弹出文件保存对话框
- 导出未加密的 HTML 书签备份（Chrome 原生格式）
- 用户自主选择保存位置

### 双重写入验证
1. 先加密书签并写入扩展存储
2. 验证数据已成功写入并可解密
3. **确认无误后**才删除书签栏内容

### 手动备份
- 管理页面可随时导出当前书签备份
- 支持锁定状态（需密码）和解锁状态导出

## 安全说明

- 密码从不明文存储，只保存 PBKDF2 哈希
- 加密数据使用随机 Salt + IV，每次不同
- 会话解锁状态用 `session storage`，浏览器关闭自动清除
- 恢复密钥由随机字节生成，与密码独立
