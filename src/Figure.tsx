import { createElement, useId, useMemo, type ReactNode } from 'react';
import { parseFigure, type Shape } from '../shared/figure.ts';

const camel = (name: string) => name.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
const paint = (tone: string) => (tone === 'none' ? 'none' : `var(--f-${tone})`);

/** 讲解卡里的示意图。颜色和字体都由 .figure 的样式决定；画不出来就不显示，正文照样能读。 */
export function Figure({ svg }: { svg: string }) {
  const id = useId();
  const figure = useMemo(() => { try { return parseFigure(svg); } catch { return null; } }, [svg]);
  if (!figure) return null;

  const arrows = new Set<string>();
  /** fill、stroke 是从外层继承来的：文字没指定颜色时用正文色，箭头跟着线的颜色。 */
  const draw = (nodes: (Shape | string)[], fill?: string, stroke?: string): ReactNode[] => nodes.map((n, i) => {
    if (typeof n === 'string') return n;
    const f = n.fill ?? fill ?? (n.tag === 'text' ? 'ink' : undefined);
    const s = n.stroke ?? stroke;
    const tip = n.arrow && s && s !== 'none';
    if (tip) arrows.add(s);
    return createElement(n.tag, {
      key: i,
      ...Object.fromEntries(Object.entries(n.attrs).map(([k, v]) => [camel(k), v])),
      // 界面里没有直角的方块
      ...(n.tag === 'rect' && !n.attrs.rx && Math.min(parseFloat(n.attrs.width), parseFloat(n.attrs.height)) >= 20 && { rx: 8 }),
      ...(f && { fill: paint(f) }),
      ...(n.stroke && { stroke: paint(n.stroke) }),
      // 圆头会从箭头尖上露出来
      ...(tip && { markerEnd: `url(#${id}${s})`, strokeLinecap: 'butt' as const }),
    }, ...draw(n.children, f, s));
  });
  const shapes = draw(figure.shapes);

  return (
    <figure className="figure">
      <svg viewBox={figure.viewBox} role="img" aria-label={figure.title} fill="none" strokeWidth={4} style={{ aspectRatio: `${figure.width} / ${figure.height}` }}>
        <defs>
          {[...arrows].map(s => (
            <marker key={s} id={id + s} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="3.6" markerHeight="3.6" orient="auto-start-reverse">
              <path d="M1.5 1.5L8.5 5L1.5 8.5z" fill={paint(s)} stroke={paint(s)} strokeWidth="3" strokeLinejoin="round" />
            </marker>
          ))}
        </defs>
        {shapes}
      </svg>
      <figcaption>{figure.title}</figcaption>
    </figure>
  );
}
