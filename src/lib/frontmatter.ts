/**
 * Shared by the visual editor and slides. Keep the frontmatter bytes intact on save.
 */
export function splitYamlFrontmatter(source: string): { frontmatter: string; body: string } {
  const match = source.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?=\r?\n|$)(?:\r?\n)*/);
  if (!match) return { frontmatter: '', body: source };
  const inner = match[1];
  // Support ASCII, Unicode (e.g. Chinese 标题/标签), and quoted YAML keys while rejecting plain prose HRs
  const yamlKeyLine = /^[ \t]*(?:"[^"\r\n]+"|'[^'\r\n]+'|[^:\s#][^:\r\n]*?)[ \t]*:(?:[ \t]+.*|[ \t]*)$/m;
  if (!yamlKeyLine.test(inner)) {
    return { frontmatter: '', body: source };
  }
  return {
    frontmatter: match[0],
    body: source.slice(match[0].length),
  };
}
