import { isProbablyReaderable, Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { t } from '../shared/i18n/index.ts';
import type { Doc } from '../shared/source.ts';

/** 从网页里取正文，按小标题切段。只解析，不运行网页里的脚本，也不下载别的文件。 */

type Parts = Doc['parts'];
const tidy = (s: string) => s.replace(/\[(edit|编辑|編輯)\]/g, '').replace(/[\t\u00a0 ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const BLOCK = /^(P|DIV|LI|TR|UL|OL|DL|DT|DD|TABLE|SECTION|ARTICLE|BLOCKQUOTE|PRE|FIGURE|FIGCAPTION|MAIN|HEADER|FOOTER|ASIDE|DETAILS|SUMMARY)$/;
const DROP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|IFRAME|SVG|BUTTON|FORM|SELECT|TEXTAREA|NAV)$/;
const MIN = 200;

/** 没带 LaTeX 原文的 MathML：照结构写出上下标、分数和根号，免得 N² 变成 N2。 */
function linear(el: Element): string {
  const kids = [...el.children].map(linear);
  const all = () => (kids.length ? kids.join('') : (el.textContent ?? '').trim());
  const [a = '', b = '', c = ''] = kids;
  switch (el.tagName.toLowerCase()) {
    case 'annotation': case 'annotation-xml': return '';
    case 'mfrac': return `\\frac{${a}}{${b}}`;
    case 'msqrt': return `\\sqrt{${all()}}`;
    case 'mroot': return `\\sqrt[${b}]{${a}}`;
    case 'msup': case 'mover': return `${a}^{${b}}`;
    case 'msub': case 'munder': return `${a}_{${b}}`;
    case 'msubsup': case 'munderover': return `${a}_{${b}}^{${c}}`;
    case 'mtd': return `${all()} & `;
    case 'mtr': return `${all().replace(/ & $/, '')} \\\\ `;
    case 'mtext': return ` ${all()} `;
    default: return all();
  }
}

/** 公式的 LaTeX 原文：MathML 的注解或 alttext，KaTeX 和 MathJax 也带着。 */
function tex(el: Element): string {
  const raw = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? el.getAttribute('alttext') ?? '';
  // 有的网站在外面包一层只管字号的 {\displaystyle …}
  const bare = raw.trim().replace(/^\{\\(?:display|text)style\s*([^]*)\}$/, '$1').trim();
  const math = el.tagName.toUpperCase() === 'MATH' ? el : el.querySelector('math');
  const text = bare || (math ? linear(math) : '');
  return text ? ` $${text}$ ` : el.textContent ?? '';
}

function sections(root: Element, title: string): Parts {
  const out: Parts = [{ at: title, text: '' }];
  const add = (t: string) => { out.at(-1)!.text += t; };
  const walk = (node: Node, pre: boolean) => {
    if (node.nodeType === 3) return add(pre ? node.textContent ?? '' : (node.textContent ?? '').replace(/\s+/g, ' '));
    if (node.nodeType !== 1) return;
    const el = node as Element, tag = el.tagName.toUpperCase();
    if (DROP.test(tag) || el.getAttribute('aria-hidden') === 'true' && tag !== 'MATH') return;
    if (tag === 'MATH') return add(tex(el));
    // KaTeX 的排版结果和 MathML 是同一个式子，只取一份
    if (el.classList.contains('katex')) return add(tex(el));
    if (/^H[1-6]$/.test(tag)) {
      const at = tidy(el.textContent ?? '').replace(/\n/g, ' ').replace(/\s*[#¶§]$/, '').slice(0, 60);
      if (at) out.push({ at, text: '' });
      return;
    }
    if (tag === 'BR') return add('\n');
    if (tag === 'IMG') { const alt = el.getAttribute('alt')?.trim(); return alt && alt.length > 3 ? add(`（图：${alt.slice(0, 300)}）`) : undefined; }
    if (tag === 'TD' || tag === 'TH') add(' | ');
    if (tag === 'LI') add('\n- ');
    const block = BLOCK.test(tag) && tag !== 'LI';
    if (block) add('\n');
    for (const child of el.childNodes) walk(child as unknown as Node, pre || tag === 'PRE');
    if (block) add('\n');
  };
  walk(root, false);
  return merge(out.map(p => ({ at: p.at, text: tidy(p.text) })));
}

/** 太短的小节并进后面一节，标题写进正文，免得片段太碎。 */
function merge(parts: Parts): Parts {
  const out: Parts = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last && !last.text) Object.assign(last, p);
    else if (last && last.text.length < MIN) last.text = [last.text, p.at, p.text].filter(Boolean).join('\n');
    else out.push({ ...p });
  }
  return out.filter(p => p.text);
}

export function readHtml(html: string, host: string): Pick<Doc, 'name' | 'parts'> {
  // 省略 <html> 的网页也合法，但 linkedom 不会自己补
  const { document } = parseHTML(/<html[\s>]/i.test(html) ? html : `<html>${html}</html>`);
  const title = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() || document.querySelector('title')?.textContent?.trim() || host;
  const whole = sections((document.querySelector('body') ?? document.documentElement).cloneNode(true) as Element, title.slice(0, 60));
  // 标题常常单独包在一层 div 里，Readability 会当成没内容的块删掉，先拆出来
  for (const h of document.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const box = h.parentElement;
    if (box?.tagName === 'DIV' && (box.textContent ?? '').trim().length - (h.textContent ?? '').trim().length < 20) box.replaceWith(h);
  }
  // Readability 会改动文档，所以在取完整页之后再用
  const main = isProbablyReaderable(document) ? new Readability(document as unknown as Document, { keepClasses: true, serializer: el => el as Element }).parse() : null;
  const article = main?.content ? sections(main.content, title.slice(0, 60)) : [];
  const length = (p: Parts) => p.reduce((n, x) => n + x.text.length, 0);
  // 正文只认出一小块时，多半是认错了，用整页
  const parts = length(article) >= Math.max(MIN, length(whole) * 0.3) ? article : whole;
  if (length(parts) < MIN) throw new Error(t`网页中没有可读取的正文，可保存为 PDF 后添加`);
  return { name: (main?.title?.trim() || title).slice(0, 200), parts };
}

/** 纯文本和 Markdown：有标题就按标题切，没有就整篇一段（太长时存的时候再切）。 */
export function readText(text: string, name: string): Parts {
  const out: Parts = [{ at: name.slice(0, 60), text: '' }];
  let fenced = false;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const head = !fenced && /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (head) out.push({ at: head[1].slice(0, 60), text: '' });
    else out.at(-1)!.text += `${line}\n`;
  }
  const parts = merge(out.map(p => ({ at: p.at, text: p.text.trim() })));
  if (!parts.length) throw new Error(t`网页中没有可读取的正文`);
  return parts;
}
