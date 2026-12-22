import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { allConcepts, type Course } from '../shared/course.ts';
import { Fruit } from './Fruit.tsx';
import { layoutTree } from './layout.ts';
import { fruitState, useProgress, type FruitState } from './progress.ts';

const LABEL: Record<FruitState, string> = { done: '已学会', skipped: '已跳过', open: '可以学', far: '建议先学先修' };

const Clouds = ({ w, h }: { w: number; h: number }) => (
  <g className="clouds">
    {[[0.12, 0.1, 1], [0.86, 0.27, 0.8], [0.1, 0.52, 0.7], [0.9, 0.7, 0.9]].map(([x, y, s], i) => (
      <path key={i} transform={`translate(${x * w} ${y * h}) scale(${s})`}
        d="M-70 18c-16 0-16-22 2-23 3-20 32-24 40-7 12-13 36-6 35 11 18-4 27 19 9 19Z" />
    ))}
  </g>
);

export function Tree(props: {
  course: Course;
  selected?: string;
  onSelect: (id: string) => void;
}) {
  const { course, selected, onSelect } = props;
  const progress = useProgress();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const w = Math.min(width, 820);
  const tree = useMemo(() => layoutTree(course.modules, w), [course.modules, w]);
  const cx = w / 2;
  const { height, groundY, topY } = tree;
  const chosen = allConcepts(course).find(c => c.id === selected);
  const target = chosen && tree.fruits.get(chosen.id);

  // 打开时把当前要学的果子滚到视野里（树从下往上长，起点在最底部）。
  const scrolled = useRef(false);
  useLayoutEffect(() => {
    if (scrolled.current || !target || !w) return;
    scrolled.current = true;
    box.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' });
  }, [target, w]);

  return (
    <div className="tree" ref={box}>
      <div className="tree-in" style={{ width: w, height }}>
        {w > 0 && (
          <svg width={w} height={height} aria-hidden="true">
            <Clouds w={w} h={height} />
            <path className="hill" d={`M${-w} ${height}V${groundY + 30}Q${cx} ${groundY - 34} ${w * 2} ${groundY + 30}V${height}Z`} />
            <path className="bark" d={`M${cx - 34} ${groundY + 16}C${cx - 12} ${groundY - 30} ${cx - 15} ${groundY - 200} ${cx - 4} ${topY}
              h8C${cx + 15} ${groundY - 200} ${cx + 12} ${groundY - 30} ${cx + 36} ${groundY + 16}Z`} />
            <path className="twig" d={`M${cx} ${topY + 30}q-8 -34 -34 -48M${cx} ${topY + 12}q8 -30 26 -40`} />
            {tree.rows.map((row, i) =>
              row.ends.map((end, j) => {
                const dir = Math.sign(end.x - cx);
                const tip = end.x + dir * w * 0.045;
                return (
                  <g key={`${i}-${j}`}>
                    <path className="branch" style={{ strokeWidth: 13 - i * 1.2 }}
                      d={`M${cx} ${row.y + 40}Q${cx + dir * w * 0.1} ${row.y - 26} ${tip} ${end.y - 34}`} />
                    <path className="twig" d={`M${end.x} ${end.y - 30}q${dir * 10} -20 ${dir * 30} -26`} />
                  </g>
                );
              }),
            )}
            {[...tree.fruits.values()].map((p, i) => <path key={i} className="twig" d={`M${p.x} ${p.y - 36}V${p.y - 16}`} />)}
            {target && chosen!.prereqs.map(id => {
              const from = tree.fruits.get(id);
              if (!from) return null;
              const bend = (from.x + target.x) / 2 + (from.x < cx ? -1 : 1) * 36;
              return <path key={id} className="link" d={`M${from.x} ${from.y}Q${bend} ${(from.y + target.y) / 2} ${target.x} ${target.y}`} />;
            })}
          </svg>
        )}
        {w > 0 && course.modules.map((m, i) => (
          <div key={m.id}>
            <button className="sign" style={{ left: cx, top: tree.rows[i].y + 76 }}
              aria-pressed={selected === m.id} onClick={() => onSelect(m.id)}>{m.name}</button>
            {m.concepts.map(c => {
              const p = tree.fruits.get(c.id)!;
              const state = fruitState(progress, course, c);
              return (
                <button key={c.id} className={`node ${state} ${chosen?.prereqs.includes(c.id) ? 'needed' : ''}`}
                  style={{ left: p.x, top: p.y, maxWidth: Math.max(84, w * 0.2) }}
                  aria-pressed={selected === c.id} aria-label={`${c.name}，${LABEL[state]}`} onClick={() => onSelect(c.id)}>
                  <Fruit state={state} size={52} />
                  <span>{c.name}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 课程卡片上的小树，用同一套布局，进度一眼可见。 */
export function MiniTree({ course }: { course: Course }) {
  const progress = useProgress();
  const w = 640;
  const tree = layoutTree(course.modules, w, 128);
  const cx = w / 2;
  return (
    <svg className="mini" viewBox={`0 0 ${w} ${tree.height}`} preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <path className="hill" d={`M-900 ${tree.height}V${tree.groundY + 30}Q${cx} ${tree.groundY - 40} 1300 ${tree.groundY + 30}V${tree.height}Z`} />
      <path className="bark" d={`M${cx - 34} ${tree.groundY + 16}L${cx - 5} ${tree.topY}h10L${cx + 34} ${tree.groundY + 16}Z`} />
      {tree.rows.flatMap((r, i) => r.ends.map((e, j) => (
        <path key={`${i}${j}`} className="branch" style={{ strokeWidth: 15 }} d={`M${cx} ${r.y + 40}Q${cx + (e.x - cx) * 0.3} ${r.y - 26} ${e.x} ${e.y - 30}`} />
      )))}
      {allConcepts(course).map(c => {
        const p = tree.fruits.get(c.id)!;
        return <circle key={c.id} className={`dot ${fruitState(progress, course, c)}`} cx={p.x} cy={p.y} r="24" />;
      })}
    </svg>
  );
}
