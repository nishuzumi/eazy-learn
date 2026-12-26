import { Fragment, type ReactNode } from 'react';
import { renderTex, tokenizeRich } from '../shared/math.ts';

/** 渲染课程正文的轻量标记。除了 KaTeX 排出的公式，只产出文本节点，课程文件里的 HTML 不会被执行。 */
export function Rich({ text, onTerm }: { text: string; /** 怎么显示 [[关键词]]；不给就只加粗。 */ onTerm?: (term: string) => ReactNode }) {
  const tokens = tokenizeRich(text);
  return (
    <>
      {tokens.map((tok, i) => (
        <Fragment key={i}>
          {tok.kind === 'text' ? tok.value
            : tok.kind === 'code' ? <code>{tok.value}</code>
            : tok.kind === 'term' ? (onTerm ? onTerm(tok.value) : <b><Rich text={tok.value} /></b>)
            : tok.kind === 'strong' ? <strong><Rich text={tok.value} /></strong>
            : <Tex tex={tok.tex} raw={tok.raw} tail={tok.tail} />}
        </Fragment>
      ))}
    </>
  );
}

function Tex({ tex, raw, tail = '' }: { tex: string; raw: string; tail?: string }) {
  const html = renderTex(tex);
  if (!html) return <>{raw}{tail}</>;
  // 标点放进公式的最后一块里。tail 只可能是 TAIL 里的标点，不会带进 HTML
  return <span dangerouslySetInnerHTML={{ __html: html.replace(/(?=(?:<\/span>){3}$)/, tail && `<span class="tail">${tail}</span>`) }} />;
}
