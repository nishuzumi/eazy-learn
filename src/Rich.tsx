import { Fragment } from 'react';

// [[术语]] 里不允许方括号和逗号，这样 [[0,1],[1,0]] 这种矩阵不会被误认成术语。
const TOKEN = /\[\[([^\[\],，]+)\]\]|`([^`]+)`|\*\*([^*]+)\*\*/g;

/** 渲染课程正文的轻量标记。只产出文本节点，课程文件里的 HTML 不会被执行。 */
export function Rich({ text, onTerm }: { text: string; onTerm?: (term: string) => void }) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    out.push(text.slice(at, m.index));
    const [, term, code, strong] = m;
    if (term) out.push(onTerm ? <button className="term" onClick={() => onTerm(term)}>{term}</button> : <b>{term}</b>);
    else if (code) out.push(<code>{code}</code>);
    else out.push(<strong>{strong}</strong>);
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return <>{out.map((n, i) => <Fragment key={i}>{n}</Fragment>)}</>;
}
