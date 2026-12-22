import { Fragment } from 'react';
import { findMath, renderTex } from './math.ts';

// [[术语]] 里不允许方括号和逗号，这样 [[0,1],[1,0]] 这种矩阵不会被误认成术语。
// $…$ 里外都不能贴着空格，后面也不能是数字，免得把 $5 和 $10 当成公式。
const TOKEN = /`([^`]+)`|\$(?!\s)([^$]{1,600}?)(?<!\s)\$(?!\d)|\[\[([^\[\],，]+)\]\]|\*\*([^*]+)\*\*/g;

/** 渲染课程正文的轻量标记。除了 KaTeX 排出的公式，只产出文本节点，课程文件里的 HTML 不会被执行。 */
export function Rich({ text, onTerm }: { text: string; onTerm?: (term: string) => void }) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    out.push(<Plain text={text.slice(at, m.index)} />);
    const [raw, code, tex, term, strong] = m;
    if (term) out.push(onTerm ? <button className="term" onClick={() => onTerm(term)}><Plain text={term} /></button> : <b><Plain text={term} /></b>);
    else if (code) out.push(<code>{code}</code>);
    else if (strong) out.push(<strong><Rich text={strong} /></strong>);
    at = m.index + raw.length;
    if (tex) {
      const tail = TAIL.exec(text.slice(at))?.[0] ?? '';
      out.push(<Tex tex={tex} raw={raw} tail={tail} />);
      at += tail.length;
    }
  }
  out.push(<Plain text={text.slice(at)} />);
  return <>{out.map((n, i) => <Fragment key={i}>{n}</Fragment>)}</>;
}

/** 公式后面紧跟的标点。公式和文字之间允许换行，不粘住的话句号会掉到下一行开头。 */
const TAIL = /^[。，、；：？！）」”,.;:?!)]+/;

const Plain = ({ text }: { text: string }) => {
  const parts = findMath(text);
  return <>{parts.map((p, i) => {
    if (p.tex) return <Tex key={i} tex={p.tex} raw={p.text} tail={TAIL.exec(parts[i + 1]?.text ?? '')?.[0]} />;
    return <Fragment key={i}>{parts[i - 1]?.tex ? p.text.replace(TAIL, '') : p.text}</Fragment>;
  })}</>;
};

function Tex({ tex, raw, tail = '' }: { tex: string; raw: string; tail?: string }) {
  const html = renderTex(tex);
  if (!html) return <>{raw}{tail}</>;
  // 标点放进公式的最后一块里。tail 只可能是 TAIL 里的标点，不会带进 HTML
  return <span dangerouslySetInnerHTML={{ __html: html.replace(/(?=(?:<\/span>){3}$)/, tail && `<span class="tail">${tail}</span>`) }} />;
}
