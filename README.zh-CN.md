https://github.com/user-attachments/assets/2d5e17c1-1f58-48d8-9c45-6d31a0ffe6d8

# Folio

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

> 安静阅读，专注书写。

**Folio** 是一款本地优先的 Markdown 桌面阅读、编辑和演示工具，支持 Windows 和 macOS。无需账号，离线时也能阅读、编辑和放映本地文稿。检查更新和加载网络内容需要联网。

[**下载最新版**](https://github.com/amber616314-byte/folio-md/releases/latest) · [选择安装包](#下载与安装) · [v1.6.1 更新日志](./docs/releases/v1.6.1.md)

<p align="center">
  <img src="./docs/screenshots/zh/hero-light.png" alt="Folio 暖白纸张阅读模式" width="100%" />
</p>

## 界面预览

以下截图拍摄于 v1.4.0 之前。当前版本请点击右上角的齿轮打开设置。

| 深炭夜色与排版设置 | 表格自适应展开，最宽 `1340px` |
| :---: | :---: |
| ![深色主题与外观排版菜单](./docs/screenshots/zh/dark-appearance.png) | ![智能表格宽屏展开](./docs/screenshots/zh/smart-table.png) |
| **所见即所得「排版 \| 源码」编辑** | **左右实时分屏同步预览** |
| ![所见即所得排版编辑](./docs/screenshots/zh/visual-editor.png) | ![左右实时分屏预览](./docs/screenshots/zh/split-preview.png) |

<p align="center">
  <img src="./docs/screenshots/zh/math-mermaid.png" alt="全离线 KaTeX 数学公式与 Mermaid 图表渲染" width="88%" />
  <br />
  <sub>全离线 KaTeX 数学公式、代码语法高亮，以及支持全屏放大检视的 Mermaid 流程图。</sub>
</p>

## 阅读与编辑

- **阅读模式**支持暖白纸张、深炭夜色、羊皮古纸、石墨墨黑四套主题，可调节字号与版心宽度。
- **分屏模式**左侧编辑 Markdown 源码，右侧实时预览，支持同步滚动。
- **编辑模式**可以直接修改表格、勾选任务清单，也可以在工具栏切换「排版」与「源码」。通过 **设置 → 通用 → 默认编辑方式** 选择进入编辑模式时使用的方式。
- **表格自适应**在「舒适」版心下按实际排版判断。表格横向溢出或单元格超过三行时，Folio 会尝试扩宽表格。整篇文档的表格都需要扩宽且窗口有足够空间时，才会自动展开，最大宽度为 `1340px`。悬停在表格上也可单独调整宽度。
- **离线排版**支持代码高亮、KaTeX 数学公式、可放大查看的 Mermaid 图表、GitHub 提示块、脚注和本地图片。内置 Source Serif 4、Figtree 和 JetBrains Mono 字体。

### 用 Markdown 做幻灯片

点击顶部的 **演示**。在未修改的欢迎页试用时，会打开一份四页示例。打开自己的文件后，切换模式只影响当前标签页，原文保持不变。

![Folio 演示模式，左侧是缩略图，中间是 Markdown 源码，右侧是当前页预览](./docs/screenshots/zh/slides.png)

- **智能分页**　普通文稿按一级、二级标题分节。内容过长时，Folio 根据实际排版在段落或列表项之间续页。自动分页只影响演示和幻灯片 PDF，原文不加标记。点击缩略图可以回到原文对应位置。
- **手动分页**　用独占一行的 `---` 指定边界。已有手动分页时，能放下的页面会保留原有标题组合，超长页仍可续页。YAML 文件头、代码、公式和引用块内的分隔线不会分页。
- **排版**　选择浅色、深色、商务或学术主题。版式可以自动判断，也可指定封面、正文、双栏或图文。在双栏内容之间单独写一行 `<!-- folio:column -->` 可指定分栏位置。主题和版式修改以 HTML 注释保存在原来的 `.md` 中。
- **放映**　点 **放映** 从当前页开始，或按 `F5` 从头开始。方向键、空格或 Page Up / Page Down 翻页，`Esc` 返回编辑。
- **导出**　点 **导出 PDF**，每张幻灯片占一页 16∶9 横版 PDF。支持本地图片、表格、代码高亮、KaTeX 和 Mermaid。页面装不下时会缩小字号，仍然溢出或图片、图表无法载入时会指出页码。请先修正再导出。网络图片需先保存到本地。切回阅读模式即可导出普通文档 PDF。

### 设置

点击窗口右上角的**齿轮**或按 `Ctrl+,` 打开设置。

- 在 **排版 → 排版字体** 中可以选择内置方案、跟随系统字体，或选用 Windows 已安装的字体。重新打开 Folio 时会沿用上次的选择。
- 在 **通用 → 界面语言** 中切换「简体中文」与「English」。首次启动时跟随系统语言。
- 在 **外观** 中可选用四套示例主题，或导入 `.folio-theme` JSON 文件和 `.folio-theme.zip` 主题包，也可以直接拖入窗口。自定义配色、纸纹、动画或本地图片和视频壁纸的方法见[主题包规范](./docs/THEME-SPEC.md)和 [JSON Schema](./docs/folio-theme.schema.json)。

### 工作区与导出

- 将文档或文件夹拖入窗口即可打开。Folio 会监听当前文档在磁盘上的变化。重启后可恢复最多 15 个已保存的文档标签页、阅读位置和演示进度，自动跳过缺失文件。若外部修改与草稿冲突，可选 **另存草稿**，把两份内容分别保存。
- 在侧边栏浏览目录、跳转到标题或全文搜索文件夹中的 Markdown 和 TXT 文档。搜索支持 UTF-8 和 GBK/GB18030 编码，点击结果可跳到对应段落或源码行。
- 在大目录中，点击**搜索整个文件夹的文件名**，就能查找尚未展开的子目录中的文档。结果会显示相对路径。
- 按 `Ctrl+Shift+P` 打开**命令面板**，切换文档、选择主题或执行命令。
- 将代码块、表格、公式、图表、提示块或选中的文字放到**桌面参考窗**，可在其他窗口旁查看只读摘录、调整透明度或收起成窄栏。若来源文档已保存，点击「回到原文」即可跳转。
- 编辑时可以粘贴、拖入或选择本地图片。Folio 会把图片保存到文档所在目录的 `assets/<文档名>/` 下，并插入相对路径。移动文档时请一并移动 `assets` 文件夹，以免图片链接失效。
- 在**导出**菜单中可选择 PDF、独立 HTML 或 PNG 长图。PNG 保留当前排版、配色和静态壁纸，最高支持 2 倍分辨率（宽 1,520 像素）。在 Windows 上导出时请保持窗口在前台。PNG 会截断超出 16,000 个 CSS 像素高度的内容，长文档建议导出为 PDF。

## 下载与安装

从 v1.5.0 起，[GitHub Releases](https://github.com/amber616314-byte/folio-md/releases) 提供两种 Windows 版本，共用 React 界面。需要应用内更新时请选择 Electron 安装版。Tauri 2 版的更新提示会引导你去发布页下载新版本。

| 平台与版本 | 安装方式 |
| --- | --- |
| Windows x64 · Electron 安装版 | 运行 `Folio-Setup-<version>.exe`。安装向导支持简体中文和英语，可选择安装目录，并按需关联 Markdown 和纯文本文件。 |
| Windows x64 · Electron 便携版 | 直接运行 `Folio-Portable-<version>.exe`，或解压 `Folio-<version>-win-x64.zip` 后打开 `Folio.exe`。 |
| Windows x64 · Tauri 安装版 | 运行 `Folio-Tauri-Setup-<version>-x64.exe`。 |
| Windows x64 · Tauri 便携版 | 完整解压 `Folio-Tauri-<version>-x64.zip` 后运行 `folio-tauri.exe`。 |
| macOS，Apple 芯片 · Electron | 打开 `Folio-<version>-arm64.dmg`，将 Folio 拖入「应用程序」。 |
| macOS，Intel 处理器 · Electron | 使用 `Folio-<version>-x64.dmg`。 |

Tauri 安装版和便携版都需要 Microsoft Edge WebView2 运行时。Electron 和 Tauri 可以打开同一份 Markdown 文件，各自保存偏好设置、主题和桌面摘录。两者同时运行时，只有一个版本能注册全局快捷键 `Alt+Shift+P`。

请按上表选择软件包，避免误下载源码压缩包或 `.blockmap` 更新辅助文件。发行包未签名，Windows SmartScreen 或 macOS Gatekeeper 可能会提示风险。请确认文件来自本仓库，并在发布页提供 SHA-256 时核对校验值。Electron 安装版的升级检查步骤见 [Windows 升级验证清单](./docs/UPGRADE-TEST.md)。

## 常用快捷键

macOS 上将 `Ctrl` 换为 `Command`，将 `Alt` 换为 `Option`。

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl+O` / `Ctrl+Shift+O` | 打开文件 / 文件夹 |
| `Ctrl+S` / `Ctrl+Shift+S` | 保存 / 另存为 |
| `Ctrl+N` / `Ctrl+W` | 新建标签页 / 关闭当前标签页 |
| `Ctrl+E` | 循环切换阅读、分屏、编辑模式。在演示模式中返回阅读 |
| `Ctrl+Enter` | 在演示模式的当前页后插入一页 |
| `F5` / `Shift+F5` | 从头放映 / 从当前页放映 |
| `Home` / `End` / `Esc` | 放映时跳至首页 / 末页 / 退出放映 |
| `Ctrl+Shift+F` | 切换专注阅读模式 |
| `Ctrl+\` | 展开或收起侧边栏，演示模式下切换源码面板 |
| `Ctrl+F` | 文内查找 |
| `Ctrl+Shift+P` | 打开命令面板 |
| `Ctrl+K` | 焦点在编辑器和输入框以外时打开命令面板 |
| `Ctrl+,` | 打开设置 |
| `Alt+Shift+P` | 显示或隐藏桌面参考窗 |
| `Ctrl++` / `Ctrl+-` | 增大 / 减小正文字号 |

## 本地开发与打包

使用 **Node.js 22.12+**。在仓库根目录运行 `npm ci` 安装锁定版本的依赖。运行 `npm test` 会依次执行[主题 Schema 测试](./scripts/test-theme-schema.cjs)（`npm run test:theme-schema`）、TypeScript 类型检查（`npm run typecheck`）、Vite 前端构建（`npm run build:web`）和 [Electron 回归测试](./scripts/test-regression.mjs)。

### Electron

运行 `npm start` 构建前端并启动 Folio。需要热更新时，在一个终端运行 `npm run dev:web`，再开一个终端启动 Electron。Windows 使用 `npm run dev:electron`，macOS 使用 `FOLIO_DEV=1 npx electron .`。

| 命令 | `release/` 下的产物 |
| --- | --- |
| `npm run pack:win` | Windows 免安装目录，入口为 `win-unpacked/Folio.exe` |
| `npm run dist:setup` | Windows NSIS 安装包 |
| `npm run dist:win` | 便携 EXE 和 ZIP 压缩包 |
| `npm run dist:win-all` | 全部三种 Windows 发行包 |
| `npm run dist:mac` | 在 macOS 上生成 Apple 芯片和 Intel 两种 DMG |

### Tauri 2（Windows x64）

先安装 Rust 稳定版（MSVC 工具链）、Visual Studio 生成工具中的「使用 C++ 的桌面开发」工作负载，以及 Microsoft Edge WebView2 运行时。在仓库根目录运行 `npm ci` 安装依赖后，即可使用以下命令。

| 命令 | 用途 |
| --- | --- |
| `npm run dev:tauri` | 同时启动 Vite 和 Tauri 桌面窗口 |
| `npm run build:tauri` | 在 `src-tauri/target/release/` 下生成可执行文件，并在该目录的 `bundle/nsis/` 下生成 NSIS 安装包 |

便携运行时，若构建目录中有 `WebView2Loader.dll`，请将它和 `folio-tauri.exe` 放在同一目录。安装包会自动包含所需文件。

运行 `cargo test --manifest-path src-tauri/Cargo.toml` 可单独检查 Rust 模块。

### 发布

推送与 `package.json` 版本一致的 `v<version>` 标签，或在 `main` 分支手动运行 [GitHub Actions 发布工作流](./.github/workflows/release.yml)并勾选 `publish`。Windows、macOS 上的 `npm test`、Rust 测试和全部构建通过后，工作流会一起发布两个平台的 Electron 发行包、Windows x64 的 Tauri 安装包和便携 ZIP，以及 SHA-256 校验值。[Windows 升级冒烟测试](./.github/workflows/windows-upgrade-smoke.yml)单独验证 Electron 安装版的升级流程。

## 技术栈

- **桌面与界面**使用 Electron 或 Tauri 2（Rust），前端共用 React 19、TypeScript 和 Vite。
- **Markdown 渲染**使用 `markdown-it`、`highlight.js`、KaTeX、Mermaid 和 DOMPurify。
- **所见即所得编辑**使用 Tiptap、ProseMirror 和 Turndown。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
