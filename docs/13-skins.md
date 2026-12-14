# 角色皮肤与配色

简体中文 · [English](13-skins.en.md)

角色皮肤由 **Waifu** 提供。部分角色形象来自 [ZipZipPipe](https://space.bilibili.com/4168597)，感谢其创作。

## 选择与设置

点击衣服图标打开“界面风格”（英文 Appearance），可选择 ChatGPT、Claude、GLM、Gemini、DeepSeek、Kimi、Qwen、Grok 八款角色，或使用简洁模式。

选择器用实际场景的截图并排预览浅色和深色。Qwen 的丝绸光泽沿布面移动，GLM 的织带、针脚和流动灯线顺着粗织布的褶皱起伏。在「分享图片」中开启「显示角色」后，竖卡显示正面立绘，横卡显示侧面立绘。皮肤和开关设置保存在本机浏览器，切换到简洁模式时会保留开关设置。

![角色选择器](images/skin-picker.png)

[English preview](images/skin-picker-en.png)。Lite 使用固定深色界面，不显示角色或工作室；已有 Waifu 偏好保留供切回使用。

## 配色工作室

在 Waifu 服务中打开 `/skin-palette-studio.html` 可独立预览配色。源码维护使用下列资源：

- [public/skin-palettes.js](../public/skin-palettes.js)：手写配色来源。
- [public/skins.js](../public/skins.js)：角色注册、分享资源和立绘参数。
- [public/skin-palette-studio.html](../public/skin-palette-studio.html)：配色工作室。
- [public/assets/skins/](../public/assets/skins/)：普通用量分享卡使用的 32 张立绘 WebP。
- [scripts/prepare-skin-assets.mjs](../scripts/prepare-skin-assets.mjs)：生成与检查资源。

`public/skin-bootstrap.js` 和 `public/skin-assets.json` 由脚本生成。作者 PNG 放在本机 `authoring/skins/light/` 与 `authoring/skins/dark/`。从旧检出迁移时，将整个 `lineart assets/` 移到 `authoring/skins/`，保留文件名和层级。公开仓库和运行包使用已生成的 WebP。

## 修改与检查

Windows 使用 PowerShell 7，在仓库根目录运行只读检查：

```powershell
npm.cmd run skins:palette
npm.cmd run skins:check
npm.cmd run skins:check:sources
```

`skins:check` 验证发布资源；`skins:check:sources` 额外检查作者 PNG，缺少时报告跳过。

修改配色或有意重生成资源后，按以下顺序执行；重生成所需的作者源图须事先准备好：

```powershell
npm.cmd run skins:palette
npm.cmd run skins:prepare
npm.cmd run skins:check:sources
```

检查深浅配色、首屏与重载、场景切换、键盘焦点及减少动态效果。通过普通横竖分享卡验证角色开关和 PNG 导出。角色背景、徽章和成就分享卡的本地预览见[视觉开发说明](../public/dev/waifu-visuals/README.md)。开发环境和浏览器配置见[开发指南](03-development.md)。
