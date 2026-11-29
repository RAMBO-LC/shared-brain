import matter from 'gray-matter';

// Pass a normalized delimiter to the parser so a note cannot select an executable engine.
export function readFrontmatter(text) {
  const match = text.match(/^\uFEFF?---[ \t]*(yaml|yml|json)?[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m);
  if (match?.index !== 0) return { data: {}, body: text };
  const parsed = matter('---\n' + match[2] + '---\n', {
    language: match[1] === 'json' ? 'json' : 'yaml',
  });
  const data = parsed.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Frontmatter must contain named fields.');
  }
  return { data, body: text.slice(match[0].length) };
}
