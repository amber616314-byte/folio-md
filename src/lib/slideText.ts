import type { Language } from '../types';

export const slideText = {
  'zh-CN': {
    deck: '演示文稿', newDeck: '新建演示文稿', untitled: '未命名演示', title: '演示标题', pageTitle: '新的一页',
    newPage: '新建页', newPageHint: '在当前页后插入一页', pages: '幻灯片', source: 'Markdown 源码',
    theme: '主题', layout: '版式', preview: '当前页预览', hideSource: '收起源码', showSource: '显示源码',
    themes: { light: '浅色', dark: '深色', business: '商务', academic: '学术' },
    layouts: { auto: '自动', cover: '封面', body: '正文', columns: '双栏', image: '图文' },
    present: '放映', play: '从当前页放映 (Shift+F5)，按 F5 从头放映',
    exit: '退出放映 (Esc)', prev: '上一页', next: '下一页',
    pdf: '导出 PDF', exporting: '正在导出…', pdfHint: '将每张幻灯片导出为一页 16∶9 PDF',
    smartPages: '按标题和内容自动分页，不改动原文',
    manualPages: '按 --- 分页，内容过长时自动续页', continuation: '自动续页',
    columnsHint: '用 <!-- folio:column --> 指定右栏起点',
    addImage: '插入图片后会自动放在右侧',
    page: (n: number) => `第 ${n} 页`,
    overflow: '内容超出页面，请精简或拆页',
    image: '图片无法读取，请检查本地路径',
    remote: '请把网络图片保存到本地后再导出',
    diagram: '图表渲染失败，请检查 Mermaid 语法',
    error: '页面渲染失败，请检查源码',
    loading: '正在排版…', retry: '重试', fallback: '无法进入系统全屏，已在窗口内放映',
  },
  en: {
    deck: 'Presentation', newDeck: 'New presentation', untitled: 'Untitled deck', title: 'Presentation title', pageTitle: 'New slide',
    newPage: 'Add slide', newPageHint: 'Insert a slide after this one', pages: 'Slides', source: 'Markdown source',
    theme: 'Theme', layout: 'Layout', preview: 'Current slide', hideSource: 'Hide source', showSource: 'Show source',
    themes: { light: 'Light', dark: 'Dark', business: 'Business', academic: 'Academic' },
    layouts: { auto: 'Auto', cover: 'Cover', body: 'Body', columns: 'Columns', image: 'Image and text' },
    present: 'Present', play: 'Present from here (Shift+F5) or press F5 to start from the beginning',
    exit: 'End show (Esc)', prev: 'Previous slide', next: 'Next slide',
    pdf: 'Export PDF', exporting: 'Exporting…', pdfHint: 'Export one 16∶9 PDF page per slide',
    smartPages: 'Slides follow headings and content without changing the source',
    manualPages: 'Slides follow --- with extra pages for overflow', continuation: 'Continued',
    columnsHint: 'Start the right column with <!-- folio:column -->',
    addImage: 'Insert an image to place it on the right',
    page: (n: number) => `Slide ${n}`,
    overflow: 'Content exceeds the slide. Shorten it or split the slide.',
    image: 'Image unavailable. Check its local path.',
    remote: 'Save online images locally before exporting.',
    diagram: 'Could not draw the diagram. Check the Mermaid syntax.',
    error: 'Could not render this slide. Check its source.',
    loading: 'Preparing slides…', retry: 'Retry', fallback: 'Full screen is unavailable. Presenting in this window.',
  },
};

export function sampleSlides(language: Language) {
  return language === 'zh-CN' ? `# 把想法讲清楚

用 Markdown 写好第一份演示文稿

---

## 从一句话开始

- 每一页先写出最想让听众记住的一句话。
- 把理由写成要点，用 **粗体** 标出关键词。
- 需要换页时，单独一行写 \`---\`，或点左侧的「新建页」。

> 试着改一下标题，右边会同步更新。

---

<!-- folio:layout columns -->
## 让两个观点并排出现

### 左栏

先讲问题，再给出上下文。

用几句话讲清楚，读者就能跟上你的思路。

<!-- folio:column -->

### 右栏

写出你的解法和理由。

想调整分栏位置？移动源码里的分栏标记，看看左边会留下哪些内容。

---

## 用图表串起思路

\`\`\`mermaid
flowchart LR
  A[写下提纲] --> B[组织页面] --> C[全屏放映] --> D[导出 PDF]
\`\`\`

按 **F5** 从头放映，按 **Esc** 返回编辑。导出 PDF 时，每张幻灯片恰好占一页。
` : `# Make your point

Your first presentation in Markdown

---

## Start with one sentence

- What should the audience remember from this slide?
- List the reasons and use **bold** for key words.
- Type \`---\` on a line of its own or choose **Add slide**.

> Try changing the title and watch the preview update.

---

<!-- folio:layout columns -->
## Compare two ideas

### On the left

Start with the problem.

Give just enough context for the audience to follow along.

<!-- folio:column -->

### On the right

Explain your solution.

Move the column marker in the source to decide where this column starts.

---

## Show how the steps connect

\`\`\`mermaid
flowchart LR
  A[Outline] --> B[Arrange slides] --> C[Present] --> D[Export PDF]
\`\`\`

Press **F5** to present from the start and **Esc** to return. Each slide fills one PDF page.
`;
}
