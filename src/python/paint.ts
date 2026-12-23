/** Python 语法高亮，够课程里的短代码用。只分颜色，不改内容。 */
export type Ink = 'com' | 'str' | 'num' | 'key' | 'fn' | '';
const TOKEN = new RegExp([
  /(?<com>#[^\n]*)/,
  /(?<str>\b[rbfuRBFU]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))/,
  /(?<num>\b(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d*)?(?:[eE][+-]?\d+)?[jJ]?))/,
  /(?<key>\b(?:False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b)/,
  /(?<fn>[^\W\d]\w*(?=\s*\())/,
  /[^\W\d]\w*/,
].map(r => r.source).join('|'), 'gu');

/** 每行一组 [文字, 颜色]，拼起来就是原文。 */
export function paint(code: string): [string, Ink][][] {
  const lines: [string, Ink][][] = [[]];
  const put = (text: string, ink: Ink) => text.split('\n').forEach((part, i) => {
    if (i) lines.push([]);
    if (part) lines.at(-1)!.push([part, ink]);
  });
  let at = 0;
  for (const m of code.matchAll(TOKEN)) {
    const ink = (Object.entries(m.groups!).find(([, v]) => v !== undefined)?.[0] ?? '') as Ink;
    if (!ink) continue;
    put(code.slice(at, m.index), '');
    put(m[0], ink);
    at = m.index + m[0].length;
  }
  put(code.slice(at), '');
  return lines;
}

/** 看起来是一步的开头。Python 还没载入时用它决定在哪些行放运行按钮，载入后以真正的拆分为准。 */
export const looksLikeStart = (line: string) => /^[^\s#)\]}]/.test(line) && !/^(elif|else|except|finally)\b/.test(line);

/** 要运行到第 line 行，总共得跑完几步。 */
export const stepsTo = (units: [start: number, end: number][], line: number) => units.filter(([start]) => start <= line).length;
