import katex from 'katex';

/**
 * 公式。两种来源：
 * - 新课程用 $…$ 包住的 LaTeX；
 * - 旧课程直接写在正文里的 (1/√2)|0⟩ + (1/√2)|1⟩，靠 findMath 认出来再转成 LaTeX。
 */
const KET = String.raw`\|[^|⟩\s\u4e00-\u9fff]{1,8}⟩`;
const BRA = String.raw`⟨[^|⟩\s\u4e00-\u9fff]{1,8}\|`;
const ABS = String.raw`\|[^|⟩⟨\s\u4e00-\u9fff]{1,12}\|`;
const ROOT = String.raw`√(?:\([^()\u4e00-\u9fff]+\)|[0-9.]+|[A-Za-zα-ω])`;
const WORD = String.raw`\d+(?:\.\d+)?|(?<![A-Za-z])[A-Za-z](?![A-Za-z])|[α-ωΑ-Ω]`;
const MARK = String.raw`[²³⁰¹⁴-⁹⁺⁻₀-₉†^+\-−±=≈≠≤≥×·⊗/(),[\]]`;
const ATOM = `(?:${KET}|${BRA}|${ROOT}|${ABS}|${WORD}|${MARK})`;
const RUN = new RegExp(`${ATOM}(?: ?${ATOM})*`, 'g');

/** 只认带根号或狄拉克符号的片段：别的写法当普通文字显示也没问题，认错反而难看。 */
export function findMath(text: string): { text: string; tex?: string }[] {
  const out: { text: string; tex?: string }[] = [];
  let at = 0;
  for (const m of text.matchAll(RUN)) {
    if (!/[√⟩⟨]/.test(m[0])) continue;
    let run = m[0];
    let start = m.index;
    // 句子里的括号和逗号可能只有半边在公式里，去掉它们
    for (let again = true; again;) {
      const before = run;
      if (/^[\s,)\]]/.test(run) || (/^[([]/.test(run) && !closes(run))) { run = run.slice(1); start++; }
      if (/[\s,([]$/.test(run) || (/[)\]]$/.test(run) && !opens(run))) run = run.slice(0, -1);
      again = run !== before;
    }
    if (start > at) out.push({ text: text.slice(at, start) });
    out.push({ text: run, tex: toTex(run) });
    at = start + run.length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
const PAIR: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
/** 从右括号往回找它的左括号，找不到是 -1。 */
function opener(s: string, end: number) {
  const [close, open] = [s[end], PAIR[s[end]]];
  let depth = 0;
  for (let i = end; i >= 0; i--) {
    if (s[i] === close) depth++;
    else if (s[i] === open && --depth === 0) return i;
  }
  return -1;
}
const opens = (s: string) => opener(s, s.length - 1) >= 0;
const closes = (s: string) => [...s].some((c, i) => (c === ')' || c === ']') && opener(s, i) === 0);

function toTex(run: string): string {
  let s = run
    .replace(/√\(([^()]+)\)|√([0-9.]+|.)/g, (_, a, b) => `\\sqrt{${a ?? b}}`)
    .replace(/\^([A-Za-z0-9]+(?:\([^()]*\))?)/g, '^{$1}')
    .replaceAll('−', '-');
  // 分数：从左到右，把 / 两边各取一个整体
  for (let i = s.indexOf('/'); i > 0; i = s.indexOf('/', i + 1)) {
    const [left, right] = [s.slice(0, i), s.slice(i + 1)];
    let from = /[A-Za-z0-9.α-ω]+$/.exec(left)?.index ?? -1;
    if (/[)\]}]$/.test(left)) {
      from = opener(left, i - 1);
      while (from > 0 && s[from - 1] === '}') from = opener(left, from - 1);
      if (left.endsWith('}')) from = left.lastIndexOf('\\', from);
    }
    const down = /^(\\sqrt\{[^{}]*\}|\([^()]*\)|[A-Za-z0-9.α-ω]+)/.exec(right)?.[0];
    if (from < 0 || !down) continue;
    const bare = (t: string) => (t.startsWith('(') && t.endsWith(')') && opener(t, t.length - 1) === 0 ? t.slice(1, -1) : t);
    const frac = `\\frac{${bare(s.slice(from, i))}}{${bare(down)}}`;
    let [head, tail] = [s.slice(0, from), right.slice(down.length)];
    // (1/√2)|0⟩ 写成分数后，外面的括号就多余了；(1/√2)² 的括号要留着
    if (head.endsWith('(') && /^\)\s*[|⟨]/.test(tail)) [head, tail] = [head.slice(0, -1), tail.slice(1)];
    s = head + frac + tail;
    i = head.length + frac.length - 1;
  }
  return s.replaceAll('⟩', '\\rangle ').replaceAll('⟨', '\\langle ').replaceAll('·', '\\cdot ');
}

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
