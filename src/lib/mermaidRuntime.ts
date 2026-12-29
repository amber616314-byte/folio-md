import type { ThemeId } from '../types';

let mermaidModulePromise: Promise<typeof import('mermaid')> | null = null;

export function loadMermaid() {
  if (!mermaidModulePromise) {
    mermaidModulePromise = import('mermaid');
  }
  return mermaidModulePromise;
}

export function getMermaidConfig(theme: ThemeId) {
  const isBuiltIn =
    theme === 'claude-light' || theme === 'claude-dark' || theme === 'sepia' || theme === 'midnight';
  const isDark = isBuiltIn
    ? theme === 'claude-dark' || theme === 'midnight'
    : typeof document !== 'undefined' &&
      document.documentElement.getAttribute('data-theme') === 'claude-dark';
  return {
    startOnLoad: false,
    suppressErrorRendering: true,
    securityLevel: 'strict' as const,
    theme: 'base' as const,
    fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Microsoft YaHei UI", sans-serif',
    themeVariables: isDark
      ? {
          darkMode: true,
          background: theme === 'midnight' ? '#171716' : '#262624',
          primaryColor: '#32312D',
          primaryTextColor: '#EAE7DF',
          primaryBorderColor: '#E08666',
          secondaryColor: '#2A2926',
          secondaryTextColor: '#EAE7DF',
          tertiaryColor: '#1F1E1C',
          lineColor: '#9E998E',
          textColor: '#EAE7DF',
          nodeBorder: '#E08666',
          clusterBkg: '#242320',
          clusterBorder: '#4A4842',
          edgeLabelBackground: '#262624',
        }
      : {
          darkMode: false,
          background: theme === 'sepia' ? '#F5EFE2' : '#FAF9F5',
          primaryColor: theme === 'sepia' ? '#EFE7D6' : '#F4F1EA',
          primaryTextColor: '#292622',
          primaryBorderColor: '#D97757',
          secondaryColor: '#EAE6DC',
          secondaryTextColor: '#292622',
          tertiaryColor: '#FFFFFF',
          lineColor: '#7D776C',
          textColor: '#292622',
          nodeBorder: '#D97757',
          clusterBkg: '#F7F5EE',
          clusterBorder: '#DCD6C8',
          edgeLabelBackground: '#FAF9F5',
        },
  };
}

/**
 * Renders a Mermaid diagram safely inside an isolated off-screen sandbox container with
 * `suppressErrorRendering: true` and guaranteed cleanup of any temporary/error DOM nodes
 * so syntax errors can NEVER leak onto `document.body` or distort the application layout.
 */
export async function renderMermaidSafe(
  renderId: string,
  code: string,
  theme: ThemeId,
  svgLabels = false
): Promise<string> {
  const { default: mermaid } = await loadMermaid();
  // HTML in SVG foreignObject is intentionally removed by the export sanitizer.
  // Ask Mermaid for real SVG text so labels survive offline printing.
  mermaid.initialize({ ...getMermaidConfig(theme), ...(svgLabels && { htmlLabels: false }) });

  const sandbox = document.createElement('div');
  sandbox.style.cssText =
    'position:fixed;left:-99999px;top:-99999px;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none;';
  document.body.appendChild(sandbox);

  try {
    const { svg } = await mermaid.render(renderId, code, sandbox);
    return svg;
  } finally {
    sandbox.remove();
    // Belt-and-suspenders cleanup in case any Mermaid sub-renderer appended a node directly to body
    const leaked = document.getElementById(renderId);
    if (leaked && leaked.parentNode === document.body) leaked.remove();
    const leakedWrapper = document.getElementById(`d${renderId}`);
    if (leakedWrapper && leakedWrapper.parentNode === document.body) leakedWrapper.remove();
  }
}
