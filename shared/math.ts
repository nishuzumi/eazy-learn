import katex from 'katex';

const MAX_CACHE = 2000;
const cache = new Map<string, string | null>();

/** LaTeX → HTML。写错的公式返回 null，由调用方显示原文。 */
export function renderTex(tex: string): string | null {
  if (!cache.has(tex)) {
    let html: string | null = null;
    // 空串或 $ 之间夹着中文（多半是两个货币符号），不是公式
    if (tex.trim() && !/[\u4e00-\u9fff]/.test(tex.replace(/\\text\{[^{}]*\}/g, ''))) {
      try { html = katex.renderToString(tex, { throwOnError: true, strict: false, trust: false }); } catch { /* 显示原文 */ }
    }
    if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
    cache.set(tex, html);
  }
  return cache.get(tex)!;
}

/** 已知以 n 开头的常见 LaTeX 命令后缀，避免把多行公式里的普通换行（如 \nu + v）误改成命令。 */
const N_CMD = /\n(?=(?:eq|abla|eg|ot(?:in)?|ewline|exists|leq|geq|less|gtr|mid|parallel|subseteq|supseteq|leftarrow|rightarrow|Leftarrow|Rightarrow)\b)/g;

/** 还原模型写 JSON 时漏转义反斜杠导致的控制字符（如 \frac 被读成换页符加 rac）。 */
const mendControls = (s: string, restoreNewline = true) => {
  const base = s.replace(/\f/g, '\\f').replace(/\t/g, '\\t').replace(/\x08/g, '\\b').replace(/\r/g, '\\r');
  return restoreNewline ? base.replace(N_CMD, '\\n') : base;
};

/** 允许把填空位 ___ 暂代为 x，用来判断含空公式是不是 LaTeX。 */
const canRender = (tex: string, allowBlank = false): boolean => {
  const s = tex.trim();
  if (!s) return false;
  if (renderTex(s) !== null) return true;
  return allowBlank && s.includes('___') && renderTex(s.replaceAll('___', 'x')) !== null;
};

/** 首尾误带空格的 $ ... $，排除货币和英文短语（如 $5 to $x、$50, $x、$2. If $n$）。 */
const looksLikeSpacedMath = (inner: string): boolean => {
  if (/^\d+(?:\.\d+)?[.,;:\s]+[A-Za-z]/.test(inner) || /[,;:]$/.test(inner)) return false;
  const plain = inner.replace(/\\text\{[^{}]*\}/g, '').replace(/\\[a-zA-Z]+/g, '');
  return !/\b[a-zA-Z]{2,}\s+[a-zA-Z]{2,}\b/.test(plain);
};

const MAX_TEX = 600;
const HAS_TEX_CMD = /\\[a-zA-Z]{2,}/;
const HAS_MATH_SUP = /[A-Za-z0-9)}]\^(?:[0-9+-]|\{)/;
/** 公式后面紧跟的标点。公式和文字之间允许换行，不粘住的话句号会掉到下一行开头。 */
const TAIL = /^[。，、；：？！）」”,.;:?!)]+/;

function isEscaped(s: string, idx: number): boolean {
  let n = 0;
  while (idx - 1 - n >= 0 && s[idx - 1 - n] === '\\') n++;
  return n % 2 === 1;
}

function findUnescaped(s: string, token: string, from: number, maxLen = s.length): number {
  const limit = Math.min(s.length - token.length, from + maxLen);
  for (let i = from; i <= limit; i++) {
    if (s.startsWith(token, i) && !isEscaped(s, i)) return i;
  }
  return -1;
}

/** 线性扫描纯文本里残留的未闭合公式（如 $\frac{1}{2} 或 \(\frac{1}{2}），排除转义 \$ 和 Windows 路径。 */
function hasUnclosedTex(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    let from = -1;
    let close = '';
    if (s[i] === '$' && !isEscaped(s, i)) {
      from = i + 1;
      close = '$';
    } else if ((s.startsWith('\\(', i) || s.startsWith('\\[', i)) && !isEscaped(s, i)) {
      from = i + 2;
      close = s[i + 1] === '(' ? '\\)' : '\\]';
    }
    if (from < 0) continue;
    let j = from;
    let closed = false;
    while (j < s.length && s[j] !== '\n') {
      if (close === '$' && s[j] === '$' && !isEscaped(s, j)) { closed = true; break; }
      if (close !== '$' && s.startsWith(close, j) && !isEscaped(s, j)) { closed = true; break; }
      if ((s.startsWith('\\(', j) || s.startsWith('\\[', j)) && !isEscaped(s, j)) break;
      j++;
    }
    // \(...\) 或 \[...\] 已闭合时多半是正则或普通文本，不按未闭合公式报
    if (close === '$' || !closed) {
      const seg = s.slice(from, j).replace(/[A-Za-z]:(?:\\[\w.-]+)+/g, '');
      if (HAS_TEX_CMD.test(seg)) return true;
    }
    i = j - 1;
  }
  return false;
}

type MathHit = { end: number; tex: string; raw: string };

/** 从 s[i] 开始扫描一段公式（$$...$$、\(...\)、\[...\]、$...$）。不是公式返回 null。 */
function scanMathAt(s: string, i: number, allowBlank = true): MathHit | null {
  if (s.startsWith('$$', i) && !isEscaped(s, i) && s[i - 1] !== '$') {
    const end = findUnescaped(s, '$$', i + 2, MAX_TEX);
    if (end > i + 2) {
      const inner = s.slice(i + 2, end);
      if (findUnescaped(inner, '$', 0) < 0) {
        const tex = mendControls(inner, false).replace(/\s*\n\s*/g, ' ').trim();
        if (canRender(tex, allowBlank)) return { end: end + 2, tex, raw: s.slice(i, end + 2) };
      }
    }
    return null;
  }
  if ((s.startsWith('\\(', i) || s.startsWith('\\[', i)) && !isEscaped(s, i)) {
    const close = s[i + 1] === '(' ? '\\)' : '\\]';
    const end = findUnescaped(s, close, i + 2, MAX_TEX);
    if (end > i + 2) {
      const tex = mendControls(s.slice(i + 2, end), false).replace(/\s*\n\s*/g, ' ').trim();
      if (canRender(tex, allowBlank)) return { end: end + 2, tex, raw: s.slice(i, end + 2) };
    }
    return null;
  }
  if (s[i] === '$' && !isEscaped(s, i)) {
    if (s[i - 1] === '$' || s[i + 1] === '$') return null;
    const end = findUnescaped(s, '$', i + 1, MAX_TEX);
    if (end <= i + 1) return null;
    if (s[end + 1] === '$' || /^[A-Za-z0-9_{\\]/.test(s[end + 1] ?? '')) return null;
    const mended = mendControls(s.slice(i + 1, end), true);
    if (mended.includes('\n')) return null;
    const trimmed = mended.trim();
    if (!trimmed) return null;
    if (/[\u4e00-\u9fff]/.test(trimmed.replace(/\\text\{[^{}]*\}/g, ''))) return null;
    if (mended === trimmed) return { end: end + 1, tex: trimmed, raw: s.slice(i, end + 1) };
    if (looksLikeSpacedMath(trimmed) && canRender(trimmed, allowBlank)) return { end: end + 1, tex: trimmed, raw: s.slice(i, end + 1) };
  }
  return null;
}

function normalizeOutsideCode(s: string): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const hit = scanMathAt(s, i, true);
    if (hit) {
      out += `$${hit.tex}$`;
      i = hit.end;
      continue;
    }
    out += s[i++];
  }
  return out;
}

/** 识别被模型误包进反引号里的公式（整段公式或混着文字/填空的公式），真实代码原样保留。 */
function unwrapBacktick(code: string): string | null {
  const s = code.trim();
  if (!s) return null;
  const whole = scanMathAt(s, 0, true);
  if (whole && whole.end === s.length && canRender(whole.tex, true)) {
    if (s.startsWith('$$') && !/[A-Za-z0-9\\]/.test(whole.tex)) return null;
    if (s.startsWith('\\(') || s.startsWith('\\[')) {
      if (!HAS_TEX_CMD.test(whole.tex) && !HAS_MATH_SUP.test(whole.tex)) return null;
    }
    return `$${whole.tex}$`;
  }
  const hasCjk = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(code);
  const hasBlank = code.includes('___');
  let hasEmbeddedTex = false;
  for (let i = 0; i < code.length; ) {
    const hit = scanMathAt(code, i, true);
    if (hit) {
      const next = code[hit.end] ?? '';
      const codeBoundary = hit.raw.startsWith('$') && !hit.raw.startsWith('$$') && /[A-Za-z0-9_{\\]/.test(next);
      if (!codeBoundary && canRender(hit.tex, true) && (HAS_TEX_CMD.test(hit.tex) || hasCjk || hasBlank)) {
        hasEmbeddedTex = true;
        break;
      }
      i = hit.end;
      continue;
    }
    i++;
  }
  return hasEmbeddedTex ? normalizeOutsideCode(code) : null;
}

/** 规整正文里的公式：还原漏转义的控制字符，剥离误包在公式外的反引号，统一 $$...$$、\(...\)、\[...\] 和带空格的 $ ... $。 */
export function normalizeRich(text: string): string {
  if (!/[`$\\]/.test(text)) return text;
  let out = '';
  let at = 0;
  for (const m of text.matchAll(/(`+)([^`]+)\1/g)) {
    const idx = m.index!;
    if (idx > at) out += normalizeOutsideCode(text.slice(at, idx));
    out += m[1].length >= 3 ? m[0] : (unwrapBacktick(m[2]) ?? m[0]);
    at = idx + m[0].length;
  }
  if (at < text.length) out += normalizeOutsideCode(text.slice(at));
  return out;
}

export type RichToken =
  | { kind: 'text'; value: string }
  | { kind: 'code'; value: string }
  | { kind: 'tex'; tex: string; raw: string; tail: string }
  | { kind: 'term'; value: string }
  | { kind: 'strong'; value: string };

/** 将正文切分成渲染与校验共用的行内标记，保证前后端对代码、公式、术语、强调的理解完全一致。 */
export function tokenizeRich(input: string): RichToken[] {
  const text = normalizeRich(input);
  const out: RichToken[] = [];
  let plain = '';
  const flush = () => { if (plain) { out.push({ kind: 'text', value: plain }); plain = ''; } };
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ kind: 'code', value: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    const math = scanMathAt(text, i, true);
    if (math) {
      flush();
      const tail = TAIL.exec(text.slice(math.end))?.[0] ?? '';
      out.push({ kind: 'tex', tex: math.tex, raw: math.raw, tail });
      i = math.end + tail.length;
      continue;
    }
    if (text.startsWith('[[', i)) {
      const m = /^\[\[([^\[\],，]+)\]\]/.exec(text.slice(i));
      if (m) {
        flush();
        out.push({ kind: 'term', value: m[1] });
        i += m[0].length;
        continue;
      }
    }
    if (text.startsWith('**', i)) {
      const m = /^\*\*([^*]+)\*\*/.exec(text.slice(i));
      if (m) {
        flush();
        out.push({ kind: 'strong', value: m[1] });
        i += m[0].length;
        continue;
      }
    }
    plain += text[i++];
  }
  flush();
  return out;
}

/** 检查填空位 ___ 是否落在了公式内部（包含强调和术语中的公式），不误判代码里的 $。 */
export function hasBlankInMath(text: string): boolean {
  for (const tok of tokenizeRich(text)) {
    if (tok.kind === 'tex' && tok.tex.includes('___')) return true;
    if ((tok.kind === 'strong' || tok.kind === 'term') && hasBlankInMath(tok.value)) return true;
  }
  return false;
}

/** 检查正文里有没有 KaTeX 渲染失败或未闭合的 LaTeX 公式。 */
export function hasBadMath(text: string): boolean {
  for (const tok of tokenizeRich(text)) {
    if (tok.kind === 'tex' && renderTex(tok.tex) === null) return true;
    if (tok.kind === 'text' && hasUnclosedTex(tok.value)) return true;
    if ((tok.kind === 'strong' || tok.kind === 'term') && hasBadMath(tok.value)) return true;
  }
  return false;
}

const RAW_KEYS = new Set(['code', 'figure', 'svg', 'lang', 'id', 'url']);

/** 模型写 JSON 时常忘了转义反斜杠，或顺手把公式包进反引号。跳过 code/figure 等原始字段，其余正文统一规整。 */
export function mendTex<T>(value: T): T {
  if (typeof value === 'string') return normalizeRich(value) as T;
  if (Array.isArray(value)) return value.map(mendTex) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, RAW_KEYS.has(k) ? v : mendTex(v)]),
    ) as T;
  }
  return value;
}
