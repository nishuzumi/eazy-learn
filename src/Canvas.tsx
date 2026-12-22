import '@xyflow/react/dist/style.css';
import { Background, Controls, Panel, ReactFlow, ReactFlowProvider, useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import { allConcepts, type Course } from '../shared/course.ts';
import { draw, homes, laneX, place, STYLES, type Box, type Drawing, type Style } from './layout.ts';
import { fruitState, gradeOf, STATE_NAME, useProgress, type FruitState } from './progress.ts';

type Look = 'on' | 'near' | 'away' | '';
type ConceptData = { style: Style; label: string; state: FruitState; grade: string; look: Look; color: number; keywords: string; size: number; sign?: string; onSign: () => void };
type InkData = { drawing: Drawing; hot: ReadonlySet<string> | null; learnt: ReadonlySet<string> };

/** 章节颜色循环使用，定义在 styles.css 的 .k0 到 .k6。 */
const hue = (i: number) => `k${i % 7}`;

export const Mark = ({ state }: { state: FruitState }) => (
  <i className={`mark ${state}`} role="img" aria-label={STATE_NAME[state]}>{state === 'done' && <svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" /></svg>}</i>
);

function ConceptNode({ data: d }: NodeProps<Node<ConceptData>>) {
  const git = d.style === 'git';
  return (
    <div className={`dot ${hue(d.color)} ${d.state} ${d.look}`}>
      <span className="pin" style={git ? { left: laneX(d.color) } : d.style === 'stars' ? { width: d.size, height: d.size } : undefined}><Mark state={d.state} /></span>
      <span className="name"><b>{d.label}</b>{d.grade && <em>{d.grade}</em>}{d.keywords && <small>{d.keywords}</small>}</span>
      {git && d.sign && <button className="sign nodrag" onClick={e => { e.stopPropagation(); d.onSign(); }}>{d.sign}</button>}
    </div>
  );
}

const SignNode = ({ data: d }: NodeProps<Node<{ label: string; color: number }>>) => <div className={`sign ${hue(d.color)}`}>{d.label}</div>;

/** 所有的线和章节底色画在一张底图上，压在节点下面。 */
function InkNode({ data: { drawing, hot, learnt }, positionAbsoluteX: x, positionAbsoluteY: y }: NodeProps<Node<InkData>>) {
  return (
    <svg className="ink" style={{ transform: `translate(${-x}px, ${-y}px)` }}>
      <defs>
        <marker id="tip" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4.5" markerHeight="4.5" orient="auto"><path d="M1 1.5L8 5 1 8.5" /></marker>
        {drawing.lines.map(l => {
          const [x1, y1, x2, y2] = ends(l.path);
          return <linearGradient key={l.id} id={`g-${l.id}`} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2 + 0.01} y2={y2 + 0.01}><stop className={hue(l.from)} /><stop offset="1" className={hue(l.to)} /></linearGradient>;
        })}
      </defs>
      {drawing.shapes.map((s, i) => <path key={i} className={`shape ${hue(s.color)}`} d={s.path} strokeWidth={s.width} />)}
      {drawing.lines.map(l => (
        <g key={l.id} className={`line ${hot ? (hot.has(l.id) ? 'hot' : 'away') : ''} ${learnt.has(l.source) ? 'learnt' : ''}`}>
          <path className="body" d={l.path} stroke={`url(#g-${l.id})`} />
          <path className="flow" d={l.path} />
        </g>
      ))}
    </svg>
  );
}
const ends = (path: string) => {
  const n = path.match(/-?\d+(\.\d+)?(e-?\d+)?/g)!.map(Number);
  return / V[^ ]+$/.test(path) ? [n[0], n[1], n[0], n[2]] : [n[0], n[1], n[n.length - 2], n[n.length - 1]];
};

const nodeTypes = { concept: ConceptNode, sign: SignNode, ink: InkNode };
// 四边给浮动按钮留出位置。
const FIT = { padding: { top: '66px', bottom: '88px', left: '24px', right: '24px' }, maxZoom: 1.15 } as const;

/** 记在这台设备上的偏好：选了哪种画法、自己拖过的位置。读写失败就当没有。 */
const recall = <T,>(key: string, or: T): T => { try { return JSON.parse(localStorage.getItem(key)!) ?? or; } catch { return or; } };
const keep = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 隐私模式 */ } };

function Flow({ course, selected, onSelect }: { course: Course; selected: string | null; onSelect: (id: string | null) => void }) {
  const progress = useProgress();
  const flow = useReactFlow();
  const all = allConcepts(course);
  const shape = all.map(c => `${c.id}<${c.prereqs}`).join();
  const [style, setStyle] = useState<Style>(() => { const s = recall('shixue:canvas', 'git'); return STYLES.some(x => x.id === s) ? (s as Style) : 'git'; });
  const [keywords, setKeywords] = useState(false);
  const spot = `shixue:spots:${course.id}`;
  const [moved, setMoved] = useState<Record<string, [number, number]>>(() => recall(spot, {}));

  const boxes: Box[] = useMemo(() => {
    const at = place(course, style, keywords);
    return style === 'free' ? at.map(b => (moved[b.id] ? { ...b, x: moved[b.id][0], y: moved[b.id][1] } : b)) : at;
  }, [shape, style, keywords, moved]);
  const drawing = useMemo(() => draw(course, style, boxes, keywords), [boxes]);

  // 换画法、agent 改了图：重新适配视野。
  useEffect(() => {
    const t = setTimeout(() => void flow.fitView({ ...FIT, duration: 350 }), 60);
    return () => clearTimeout(t);
  }, [shape, style, keywords]);

  // 详情卡会盖住画布一角：把选中的节点挪到没被盖住的地方。
  useEffect(() => {
    const n = boxes.find(n => n.id === selected);
    const card = document.querySelector('.detail')?.getBoundingClientRect();
    const area = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!n || !card || !area) return;
    const v = flow.getViewport();
    const [left, right] = [n.x * v.zoom + v.x, (n.x + n.width - (style === 'git' ? 130 : 0)) * v.zoom + v.x + 16];
    const [top, bottom] = [n.y * v.zoom + v.y, (n.y + n.height) * v.zoom + v.y];
    const sheet = card.width >= area.width - 1; // 窄屏时详情从底部升起
    const maxX = sheet ? area.width : card.left - area.left - 12;
    const maxY = sheet ? card.top - area.top - 12 : area.height;
    const dx = right > maxX ? maxX - right : left < 12 ? 12 - left : 0;
    const dy = bottom > maxY ? maxY - bottom : top < 60 ? 60 - top : 0;
    if (dx || dy) void flow.setViewport({ ...v, x: v.x + dx, y: v.y + dy }, { duration: 250 });
  }, [selected]);

  // 选中一个知识点时，只突出它的前置和它能解锁的；选中章节时，突出连到本章的线。
  const focus = useMemo(() => {
    if (!selected) return null;
    const inside = new Set(course.modules.find(m => m.id === selected)?.concepts.map(c => c.id) ?? [selected]);
    const lines = drawing.lines.filter(e => inside.has(e.source) || inside.has(e.target));
    return { inside, lines: new Set(lines.map(e => e.id)), near: new Set(lines.flatMap(e => [e.source, e.target])) };
  }, [drawing, selected]);

  const nodes: Node[] = useMemo(() => {
    const home = homes(course);
    const at = new Map(boxes.map(b => [b.id, b]));
    const learnt = new Set(all.filter(c => ['done', 'skipped'].includes(fruitState(progress, course, c))).map(c => c.id));
    // 分支画法里，章节名挂在本章第一个知识点那一行
    const first = new Map(course.modules.map(m => [m.concepts.reduce((a, b) => (at.get(b.id)!.y < at.get(a.id)!.y ? b : a)).id, m]));
    const ink: Node = {
      id: '_ink', type: 'ink', position: { x: boxes[0].x, y: boxes[0].y }, zIndex: -1, draggable: false, width: 1, height: 1,
      style: { pointerEvents: 'none' }, data: { drawing, hot: focus?.lines ?? null, learnt } satisfies InkData,
    };
    const top: Node[] = drawing.signs.map(s => ({
      id: s.id, type: 'sign', position: { x: s.x, y: s.y }, width: 150, height: 24, draggable: false,
      data: { label: course.modules[s.color].name, color: s.color },
    }));
    return [ink, ...top, ...all.map(c => {
      const b = at.get(c.id)!;
      const look: Look = !focus ? '' : focus.inside.has(c.id) ? (c.id === selected ? 'on' : '') : focus.near.has(c.id) ? 'near' : 'away';
      const unlocks = all.filter(o => o.prereqs.includes(c.id)).length;
      return {
        id: c.id, type: 'concept', position: { x: b.x, y: b.y }, width: b.width, height: b.height, draggable: style === 'free',
        data: {
          style, label: c.name, state: fruitState(progress, course, c), grade: gradeOf(progress.marks[course.id]?.[c.id]?.accuracy) ?? '', look,
          color: home.get(c.id)!, keywords: keywords ? c.keywords.map(k => k.term).join('、') : '', size: 24 + Math.min(unlocks, 4) * 5,
          sign: first.get(c.id)?.name, onSign: () => onSelect(first.get(c.id)!.id),
        } satisfies ConceptData,
      };
    })];
  }, [boxes, drawing, course, progress, focus, selected, keywords, style]);

  const pick = (s: Style) => { setStyle(s); keep('shixue:canvas', s); };
  return (
    <ReactFlow className={`style-${style}`} nodes={nodes} edges={[]} nodeTypes={nodeTypes} nodesConnectable={false} elementsSelectable={false}
      nodesDraggable={style === 'free'} minZoom={0.2} maxZoom={2} fitView fitViewOptions={FIT}
      onNodeDrag={(_, n) => setMoved(m => ({ ...m, [n.id]: [n.position.x, n.position.y] }))}
      onNodeDragStop={(_, n) => keep(spot, { ...moved, [n.id]: [n.position.x, n.position.y] })}
      onNodeClick={(_, n) => onSelect(n.id)} onPaneClick={() => onSelect(null)}>
      {style === 'free' && <Background gap={22} size={1.6} />}
      <Controls showInteractive={false} position="bottom-left" />
      <Panel position="top-left" className="legend">
        <div className="styles" role="radiogroup" aria-label="画布样式">
          {STYLES.map(s => <button key={s.id} role="radio" aria-checked={s.id === style} onClick={() => pick(s.id)}>{s.name}</button>)}
        </div>
        <button className="tool" aria-pressed={keywords} onClick={() => setKeywords(!keywords)}>关键词</button>
        {style === 'free' && Object.keys(moved).length > 0 && <button className="tool" onClick={() => { setMoved({}); keep(spot, {}); }}>恢复排列</button>}
        <span>{STYLES.find(s => s.id === style)!.hint}</span>
      </Panel>
    </ReactFlow>
  );
}

export const Canvas = (props: Parameters<typeof Flow>[0]) => <ReactFlowProvider><Flow {...props} /></ReactFlowProvider>;
