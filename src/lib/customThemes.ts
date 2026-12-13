import type { BuiltInThemeId, InstalledCustomTheme, Language, ThemeId } from '../types';
import { toFolioFileUrl } from './mediaUrl';

export const BUILT_IN_THEME_IDS: readonly BuiltInThemeId[] = [
  'claude-light',
  'claude-dark',
  'sepia',
  'midnight',
];

export function isBuiltInTheme(id: string): id is BuiltInThemeId {
  return (BUILT_IN_THEME_IDS as readonly string[]).includes(id);
}

export function isThemePackageFileName(name: string): boolean {
  const lower = String(name || '').toLowerCase();
  return (
    lower.endsWith('.folio-theme') ||
    lower.endsWith('.folio-theme.json') ||
    lower.endsWith('.folio-theme.zip') ||
    lower.endsWith('.ftheme')
  );
}

export function getCustomThemeDisplayName(theme: InstalledCustomTheme, language: Language): string {
  if (language === 'zh-CN' && theme.nameZh) return theme.nameZh;
  return theme.name;
}

export function getCustomThemeAssetUrl(theme: InstalledCustomTheme | null | undefined): string | null {
  if (!theme?.background) return null;
  if (theme.resolvedAssetPath) {
    return toFolioFileUrl(theme.resolvedAssetPath);
  }
  if (theme.background.asset && theme.background.asset.startsWith('data:image/')) {
    return theme.background.asset;
  }
  return null;
}

const CUSTOM_CSS_VAR_KEYS = [
  '--bg-canvas',
  '--bg-sidebar',
  '--bg-elevated',
  '--bg-code',
  '--bg-code-block',
  '--bg-hover',
  '--bg-active',
  '--bg-pill-track',
  '--bg-inline-code',
  '--bg-code-inline',
  '--bg-selection',
  '--code-inline-text',
  '--text-heading',
  '--text-primary',
  '--text-secondary',
  '--text-muted',
  '--border-subtle',
  '--border-default',
  '--border-strong',
  '--accent',
  '--accent-hover',
  '--accent-soft',
  '--accent-border',
  '--check-fill',
  '--check-mark',
  '--radius-sm',
  '--radius-md',
  '--radius-lg',
  '--theme-veil-opacity',
  '--hljs-keyword',
  '--hljs-string',
  '--hljs-comment',
  '--hljs-number',
  '--hljs-function',
  '--hljs-type',
] as const;

export function buildCustomThemeCssVars(theme: InstalledCustomTheme): Record<string, string> {
  const { colors, mode, syntax, radius, background } = theme;
  const bg = colors.bgCanvas;
  const ink = colors.textPrimary;
  const accent = colors.accent;
  const isDark = mode === 'dark';

  const radii =
    radius === 'sharp'
      ? { sm: '3px', md: '5px', lg: '7px' }
      : radius === 'rounded'
        ? { sm: '7px', md: '11px', lg: '16px' }
        : { sm: '5px', md: '8px', lg: '12px' };

  const codeBlockBg =
    colors.bgCodeBlock || `color-mix(in srgb, ${bg} ${isDark ? 92 : 95}%, ${ink} ${isDark ? 8 : 5}%)`;
  const inlineCodeBg =
    colors.codeInlineBg || `color-mix(in srgb, ${ink} ${isDark ? 12 : 7}%, transparent)`;

  const vars: Record<string, string> = {
    '--bg-canvas': bg,
    '--bg-sidebar': colors.bgSidebar || `color-mix(in srgb, ${bg} ${isDark ? 93 : 95}%, ${ink} ${isDark ? 7 : 5}%)`,
    '--bg-elevated':
      colors.bgElevated ||
      (isDark ? `color-mix(in srgb, ${bg} 90%, #ffffff 10%)` : `color-mix(in srgb, ${bg} 96%, #ffffff 4%)`),
    '--bg-code': codeBlockBg,
    '--bg-code-block': codeBlockBg,
    '--bg-hover': `color-mix(in srgb, ${ink} ${isDark ? 8 : 5}%, transparent)`,
    '--bg-active': `color-mix(in srgb, ${ink} ${isDark ? 13 : 9}%, transparent)`,
    '--bg-pill-track': `color-mix(in srgb, ${ink} ${isDark ? 8 : 5}%, transparent)`,
    '--bg-inline-code': inlineCodeBg,
    '--bg-code-inline': inlineCodeBg,
    '--bg-selection': `color-mix(in srgb, ${accent} ${isDark ? 32 : 22}%, transparent)`,
    '--code-inline-text': colors.codeInlineText || accent,
    '--text-heading': colors.textHeading || ink,
    '--text-primary': ink,
    '--text-secondary': colors.textSecondary || `color-mix(in srgb, ${ink} 64%, ${bg} 36%)`,
    '--text-muted': colors.textMuted || `color-mix(in srgb, ${ink} 44%, ${bg} 56%)`,
    '--border-subtle': colors.border
      ? `color-mix(in srgb, ${colors.border} 65%, transparent)`
      : `color-mix(in srgb, ${ink} ${isDark ? 11 : 9}%, transparent)`,
    '--border-default':
      colors.border || `color-mix(in srgb, ${ink} ${isDark ? 17 : 15}%, transparent)`,
    '--border-strong': colors.border
      ? `color-mix(in srgb, ${colors.border} 100%, ${ink} 18%)`
      : `color-mix(in srgb, ${ink} ${isDark ? 26 : 24}%, transparent)`,
    '--accent': accent,
    '--accent-hover': `color-mix(in srgb, ${accent} 86%, ${isDark ? '#ffffff' : '#000000'} 14%)`,
    '--accent-soft': `color-mix(in srgb, ${accent} ${isDark ? 18 : 13}%, transparent)`,
    '--accent-border': `color-mix(in srgb, ${accent} ${isDark ? 36 : 28}%, transparent)`,
    '--check-fill': colors.textHeading || ink,
    '--check-mark': bg,
    '--radius-sm': radii.sm,
    '--radius-md': radii.md,
    '--radius-lg': radii.lg,
  };

  if (background && background.type !== 'none') {
    const veil = typeof background.veilOpacity === 'number' ? background.veilOpacity : 0.88;
    vars['--theme-veil-opacity'] = `${Math.round(veil * 100)}%`;
  }

  if (syntax) {
    if (syntax.keyword) vars['--hljs-keyword'] = syntax.keyword;
    if (syntax.string) vars['--hljs-string'] = syntax.string;
    if (syntax.comment) vars['--hljs-comment'] = syntax.comment;
    if (syntax.number) vars['--hljs-number'] = syntax.number;
    if (syntax.function) vars['--hljs-function'] = syntax.function;
    if (syntax.type) vars['--hljs-type'] = syntax.type;
  }

  return vars;
}

export function applyThemeToDocument(
  root: HTMLElement,
  themeId: ThemeId,
  customTheme: InstalledCustomTheme | null
): void {
  for (const key of CUSTOM_CSS_VAR_KEYS) {
    root.style.removeProperty(key);
  }

  if (customTheme) {
    root.setAttribute('data-theme', customTheme.mode === 'dark' ? 'claude-dark' : 'claude-light');
    root.setAttribute('data-custom-theme', customTheme.id);
    const hasRichBg = Boolean(customTheme.background && customTheme.background.type !== 'none');
    if (hasRichBg) {
      root.setAttribute('data-has-theme-bg', 'true');
    } else {
      root.removeAttribute('data-has-theme-bg');
    }
    const vars = buildCustomThemeCssVars(customTheme);
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }
  } else {
    root.removeAttribute('data-custom-theme');
    root.removeAttribute('data-has-theme-bg');
    root.setAttribute('data-theme', isBuiltInTheme(themeId) ? themeId : 'claude-light');
  }
}

export function buildCustomThemeExportCss(customTheme: InstalledCustomTheme | null): string {
  if (!customTheme) return '';
  const vars = buildCustomThemeCssVars(customTheme);
  const decls = Object.entries(vars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');
  return `:root {\n${decls}\n}`;
}

export function getAiThemePrompt(language: Language): string {
  if (language === 'zh-CN') {
    return `请按 Folio 的 folio-theme/v1 主题包标准，为我制作一个自定义主题文件（保存为 xxx.folio-theme 的纯 JSON，或包含 theme.json + assets/ 的 .folio-theme.zip 压缩包），我直接拖进 Folio 窗口即可安装。

【我的主题风格需求】
（在这里写下你想要的风格，例如：京都暖白和纸配朱砂印章、护眼森系豆沙绿、极夜极光深色、或带星空/细雨动态背景）

【folio-theme/v1 规范要求】
1. 必须输出合法 JSON，包含：
   - "$schema": "folio-theme/v1"
   - "id": 英文短横线唯一标识（如 "kyoto-washi"）
   - "name": 英文名称，"nameZh": 中文名称
   - "mode": "light" 或 "dark"
   - "colors": 至少提供 "bgCanvas"、"textPrimary"、"accent"（均使用标准 #RRGGBB 十六进制色），可选补充 "bgSidebar"、"bgElevated"、"bgCodeBlock"、"textHeading"、"textSecondary"、"textMuted"、"border"、"codeInlineBg"、"codeInlineText"
2. 可选 "radius": "sharp" | "soft" | "rounded"
3. 可选 "syntax": { "keyword", "string", "comment", "number", "function", "type" }（均为 #RRGGBB）
4. 可选内置背景 "background":
   - "type": "none" | "grain" | "dots" | "grid" | "aurora" | "gradient-mesh" | "rain" | "snow" | "fireflies" | "stars" | "leaves" | "image" | "video"
   - 若为 "aurora" / "gradient-mesh" / 粒子动态背景（含 "leaves" 落叶），可传 "colors": ["#...", "#..."], "opacity": 0.25, "veilOpacity": 0.86, "speed": 1.0，还可叠加静态图片 "asset" 与 "position": "top-right" | "center" | ...
   - 若打包为 .folio-theme.zip 并带背景图/动图/视频，将图片(.png/.jpg/.webp/.gif/.svg)或循环视频(.mp4/.webm)放进 assets/，并设置 "type": "image"|"video", "asset": "assets/bg.webp", "blur": 4, "opacity": 0.32, "veilOpacity": 0.86
5. 严禁包含任何脚本代码，确保正文与背景对比度舒适易读。请直接输出完整可用的 .folio-theme JSON 内容。`;
  }

  return `Create a custom theme package for Folio following the folio-theme/v1 specification (either a single JSON file named xxx.folio-theme, or a .folio-theme.zip containing theme.json + assets/) so I can drag and drop it directly into Folio to install.

[My Desired Vibe]
(Describe your style here, e.g. Kyoto handmade washi paper, Matcha eye-care green, Midnight Aurora, Cozy Rainy Cafe, etc.)

[folio-theme/v1 Rules]
1. Output valid JSON with:
   - "$schema": "folio-theme/v1"
   - "id": kebab-case slug (e.g. "kyoto-washi")
   - "name": English display name (optional "nameZh")
   - "mode": "light" | "dark"
   - "colors": required "bgCanvas", "textPrimary", "accent" (valid #RRGGBB hex); optional "bgSidebar", "bgElevated", "bgCodeBlock", "textHeading", "textSecondary", "textMuted", "border", "codeInlineBg", "codeInlineText"
2. Optional "radius": "sharp" | "soft" | "rounded"
3. Optional "syntax": { "keyword", "string", "comment", "number", "function", "type" }
4. Optional "background":
   - "type": "none" | "grain" | "dots" | "grid" | "aurora" | "gradient-mesh" | "rain" | "snow" | "fireflies" | "stars" | "leaves" | "image" | "video"
   - For ambient/particle types (including "leaves"): optional "colors" (up to 4 hex colors), "opacity" (0.04..1.0), "veilOpacity" (0.2..0.98), "speed" (0.3..2.0), plus optional static image "asset" & "position" ("top-right", "center", etc.)
   - For .folio-theme.zip bundles: place image (.png/.jpg/.webp/.gif/.svg) or muted loop video (.mp4/.webm) under assets/ and set "asset": "assets/bg.webp"
5. No scripts, high prose readability. Output the complete .folio-theme JSON directly.`;
}
