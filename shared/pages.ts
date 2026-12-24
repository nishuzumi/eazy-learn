/** PDF 一页的文字：把 pdf.js 给的零碎文字接成行。 */
export function pageText(items: readonly object[]): string {
  let out = '';
  for (const item of items as { str?: string; hasEOL?: boolean }[]) out += (item.str ?? '') + (item.hasEOL ? '\n' : '');
  return out
    .replace(/\0/g, '')
    // 行末断开的英文单词接回去
    .replace(/(\p{Ll})[-\u00ad]\n(?=\p{Ll})/gu, '$1')
    .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 这一页取不出能读的文字：扫描页，或字体没带编码、取出来是乱码。这样的页要当图片来认。 */
export function unreadable(text: string): boolean {
  const seen = text.replace(/\s/g, '');
  const broken = seen.match(/[\ufffd\ue000-\uf8ff\u0001-\u001f]/g)?.length ?? 0;
  return seen.length < 20 || broken / seen.length > 0.2;
}
