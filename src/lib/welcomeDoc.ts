import type { Language } from '../types';

export const WELCOME_MARKDOWN_ZH = `# Folio

> 安静阅读，专注书写。

Folio 是一款本地优先的 Markdown 桌面阅读与编辑工具。界面克制、留白充分，打开任意 \`.md\` 文档或工作目录即可直接开始。

> [!TIP]
> 将本地 \`.md\` 文件或文件夹直接拖入窗口即可打开；按 <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> 可切换专注阅读模式，隐藏所有侧栏。

## 主要能力

- [x] **阅读、分屏与编辑**：在纯阅读、左右实时分屏与所见即所得「排版 / 源码」编辑之间自由切换，直接保存回本地文件
- [x] **智能自适应表格**：舒适宽度下自动判定简洁表格与复杂宽表，必要时舒展至宽屏并保持全文视觉统一
- [x] **本地目录与热监听**：侧边栏管理文件夹文档树，文件被其他编辑器改动时自动同步
- [x] **无边框大纲标尺**：右侧目录随阅读进度自动追踪当前章节，点击平滑定位
- [x] **完整离线排版**：支持代码高亮、LaTeX 数学公式、Mermaid 图表与本地相对路径图片
- [x] **印刷级排版控制**：内置 \`Source Serif 4\` 与 \`Figtree\` 字体，提供 4 套暖色纸张与深炭主题，支持中英双语切换
- [x] **演示模式**　在顶部点「演示」试用四页示例。用独占一行的 \`---\` 分页，按 \`F5\` 放映，或导出 16∶9 PDF。
- [x] **高保真导出**：导出保留完整排版与公式图表的 PDF 或独立单文件 HTML

## 代码排版

悬停在代码块右上角即可一键复制内容：

\`\`\`typescript
interface ReadingMetrics {
  words: number;
  minutes: number;
}

export function estimateReading(text: string, wpm = 320): ReadingMetrics {
  const cjk = (text.match(/[\\u4e00-\\u9fff]/g) || []).length;
  const latin = (text.replace(/[\\u4e00-\\u9fff]/g, ' ').match(/[a-zA-Z0-9]+/g) || []).length;
  const words = cjk + latin;
  return { words, minutes: Math.max(1, Math.ceil(words / wpm)) };
}
\`\`\`

## 数学公式

行内公式自然贴合基线，如欧拉恒等式 $e^{i\\pi} + 1 = 0$ 或缩放点积因子 $\\frac{1}{\\sqrt{d_k}}$。

$$
\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}\\!\\left(\\frac{Q K^{\\top}}{\\sqrt{d_k}}\\right) V
$$

## 图表渲染

悬停图表右上角可全屏放大检视，切换主题时配色自动适配：

\`\`\`mermaid
flowchart LR
    A[打开本地文档] --> B[阅读与大纲导航]
    A --> C[排版 / 分屏编辑]
    B --> D[导出 PDF / HTML]
    C --> D
\`\`\`

## 常用快捷键

| 快捷键 | 操作 |
| :--- | :--- |
| <kbd>Ctrl</kbd> + <kbd>O</kbd> | 打开 Markdown 文件 |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>O</kbd> | 打开工作文件夹 |
| <kbd>Ctrl</kbd> + <kbd>S</kbd> | 保存当前文档 |
| <kbd>Ctrl</kbd> + <kbd>E</kbd> | 切换阅读 / 分屏 / 编辑模式 |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> | 切换专注模式 |
| <kbd>Ctrl</kbd> + <kbd>\\</kbd> | 展开或收起左侧目录 |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | 文内搜索 |

> [!NOTE]
> 所有文档均保留在你的本地磁盘，Folio 不会向外部发送任何内容[^1]。

[^1]: 你可以切换至「分屏」或「编辑」模式直接修改本页，体验实时渲染与勾选任务清单。
`;

export const WELCOME_MARKDOWN_EN = `# Folio

> Quiet reading, focused writing.

Folio is a local-first desktop Markdown reader and editor designed with editorial restraint and generous whitespace. Open any \`.md\` file or workspace folder to begin immediately.

> [!TIP]
> Drag and drop any local \`.md\` file or folder into the window to open it. Press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> to toggle Focus Mode and hide all panels.

## Key Capabilities

- [x] **Read, Split & Edit**: Switch seamlessly between pure reading, live side-by-side split preview, and WYSIWYG Visual / raw Source editing
- [x] **Smart Adaptive Tables**: Keeps compact tables aligned with prose while automatically expanding dense wide tables with document-wide visual consistency
- [x] **Local Workspace & Live Sync**: Browse nested folder trees in the sidebar with automatic reload when files change on disk
- [x] **Borderless Outline Rail**: Scroll-synced right-hand outline tracks your active section for instant navigation
- [x] **Complete Offline Rendering**: Bundled syntax highlighting, KaTeX math, Mermaid diagrams with lightbox zoom, and relative local images
- [x] **Editorial Typography**: Bundled \`Source Serif 4\` and \`Figtree\` fonts, 4 paper-inspired light & dark themes, and instant English / Chinese UI switching
- [x] **Slides** opens a four-slide example from this guide. Type \`---\` on its own line to separate slides. Press \`F5\` to present or export a 16∶9 PDF.
- [x] **Publication-Grade Export**: Export high-fidelity PDF or self-contained single-file HTML preserving equations and diagrams

## Code Typography

Hover the top-right corner of any code block to copy in one click:

\`\`\`typescript
interface ReadingMetrics {
  words: number;
  minutes: number;
}

export function estimateReading(text: string, wpm = 260): ReadingMetrics {
  const cjk = (text.match(/[\\u4e00-\\u9fff]/g) || []).length;
  const latin = (text.replace(/[\\u4e00-\\u9fff]/g, ' ').match(/[a-zA-Z0-9]+/g) || []).length;
  const words = cjk + latin;
  return { words, minutes: Math.max(1, Math.ceil(words / wpm)) };
}
\`\`\`

## Mathematical Formulas

Inline math aligns cleanly with prose — such as Euler's identity $e^{i\\pi} + 1 = 0$ or the scaling factor $\\frac{1}{\\sqrt{d_k}}$.

$$
\\operatorname{Attention}(Q, K, V) = \\operatorname{softmax}\\!\\left(\\frac{Q K^{\\top}}{\\sqrt{d_k}}\\right) V
$$

## Diagram Rendering

Hover any Mermaid diagram to zoom full-screen. Colors adapt automatically to your active theme:

\`\`\`mermaid
flowchart LR
    A[Open Local Files] --> B[Read & Outline]
    A --> C[Visual / Split Edit]
    B --> D[Export PDF / HTML]
    C --> D
\`\`\`

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| <kbd>Ctrl</kbd> + <kbd>O</kbd> | Open Markdown file |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>O</kbd> | Open workspace folder |
| <kbd>Ctrl</kbd> + <kbd>S</kbd> | Save current document |
| <kbd>Ctrl</kbd> + <kbd>E</kbd> | Cycle Read / Split / Edit mode |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>F</kbd> | Toggle Focus Mode |
| <kbd>Ctrl</kbd> + <kbd>\\</kbd> | Toggle left sidebar |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | Find in document |

> [!NOTE]
> Every document stays strictly on your local disk. Folio never sends your files to any server[^1].

[^1]: Switch to Split or Edit mode to modify this guide live and try interactive checkboxes and visual table editing.
`;

export const WELCOME_MARKDOWN = WELCOME_MARKDOWN_ZH;

export function getWelcomeMarkdown(language: Language): string {
  return language === 'en' ? WELCOME_MARKDOWN_EN : WELCOME_MARKDOWN_ZH;
}
