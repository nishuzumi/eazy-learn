import katex from 'katex';

const cache = new Map<string, string | null>();
/** LaTeX → HTML。写错的公式返回 null，由调用方显示原文。 */
export function renderTex(tex: string): string | null {
  if (!cache.has(tex)) {
    let html: string | null = null;
    // $ 之间夹着中文，多半是两个货币符号，不是公式
    if (!/[\u4e00-\u9fff]/.test(tex.replace(/\\text\{[^{}]*\}/g, ''))) {
      try { html = katex.renderToString(tex, { throwOnError: true, strict: false, trust: false }); } catch { /* 显示原文 */ }
    }
    cache.set(tex, html);
  }
  return cache.get(tex)!;
}

/** 模型写 JSON 时常忘了转义反斜杠，\frac 会被读成换页符加 rac。把公式里的这些字符还原。 */
export function mendTex<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(/\$[^$]+\$/g, m => m.replace(/\f/g, '\\f').replace(/\t/g, '\\t').replace(/\x08/g, '\\b').replace(/\r/g, '\\r').replace(/\n(?=[a-z])/g, '\\n')) as T;
  }
  if (Array.isArray(value)) return value.map(mendTex) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mendTex(v)])) as T;
  return value;
}
