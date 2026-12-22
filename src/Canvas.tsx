import '@xyflow/react/dist/style.css';
import { Background, BaseEdge, Controls, Handle, MarkerType, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import { allConcepts, type Course, type Keyword } from '../shared/course.ts';
import { layoutGraph } from './layout.ts';
import { fruitState, gradeOf, STATE_NAME, useProgress, type FruitState } from './progress.ts';

type Look = 'on' | 'near' | 'away' | '';
type ConceptData = { label: string; state: FruitState; grade: string; look: Look; keywords: Keyword[]; open: boolean; onToggle: () => void };
type ModuleData = { label: string; done: number; total: number; look: Look };

const Ports = () => (
  <>
    <Handle type="target" position={Position.Top} isConnectable={false} />
    <Handle type="source" position={Position.Bottom} isConnectable={false} />
  </>
);

export const Mark = ({ state }: { state: FruitState }) => (
  <i className={`mark ${state}`} role="img" aria-label={STATE_NAME[state]}>{state === 'done' && <svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" /></svg>}</i>
);

function ConceptBox({ data: d }: NodeProps<Node<ConceptData>>) {
  return (
    <div className={`box concept ${d.state} ${d.look}`}>
      <Ports />
      <div className="face-row"><Mark state={d.state} /><b>{d.label}</b>{d.grade && <em>{d.grade}</em>}</div>
      {d.open && <ul>{d.keywords.map(k => <li key={k.term} title={k.def}>{k.term}</li>)}</ul>}
      {d.keywords.length > 0 && (
        <button className="fold nodrag" aria-expanded={d.open} aria-label={`${d.open ? '收起' : '展开'}${d.label}的关键词`}
          onClick={e => { e.stopPropagation(); d.onToggle(); }}>{d.open ? '−' : '+'}</button>
      )}
    </div>
  );
}
function ModuleBox({ data: d }: NodeProps<Node<ModuleData>>) {
  return <div className={`box module ${d.look}`}><Ports /><span><b>{d.label}</b><small>{d.done} / {d.total}</small></span></div>;
}
const Line = ({ data, markerEnd }: EdgeProps<Edge<{ path: string }>>) => <BaseEdge path={data!.path} markerEnd={markerEnd} />;

const nodeTypes = { concept: ConceptBox, module: ModuleBox, extent: () => null };
const edgeTypes = { line: Line };
// 四边给浮动按钮留出位置。
const FIT = { padding: { top: '64px', bottom: '92px', left: '24px', right: '24px' }, maxZoom: 1.1 } as const;

function Flow({ course, selected, onSelect }: { course: Course; selected: string | null; onSelect: (id: string | null) => void }) {
  const progress = useProgress();
  const flow = useReactFlow();
  const all = allConcepts(course);
  const shape = all.map(c => `${c.id}<${c.prereqs}`).join();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const allOpen = all.every(c => open.has(c.id));
  const [narrow] = useState(() => matchMedia('(max-width: 760px)').matches);
  const graph = useMemo(() => layoutGraph(course, open, narrow ? 2 : 4), [course, open]);

  // agent 改了图，或者整体展开收起：重新适配视野。
  useEffect(() => {
    const t = setTimeout(() => void flow.fitView({ ...FIT, duration: 300 }), 60);
    return () => clearTimeout(t);
  }, [shape, allOpen]);

  // 详情卡会盖住画布一角：把选中的节点挪到没被盖住的地方。
  useEffect(() => {
    const n = graph.nodes.find(n => n.id === selected);
    const card = document.querySelector('.detail')?.getBoundingClientRect();
    const area = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!n || !card || !area) return;
    const v = flow.getViewport();
    const wide = n.kind === 'module' ? 160 : n.width;
    const [left, right] = [n.x * v.zoom + v.x, (n.x + wide) * v.zoom + v.x + 16];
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
    const lines = graph.edges.filter(e => inside.has(e.source) || inside.has(e.target));
    return { inside, lines: new Set(lines.map(e => e.id)), near: new Set(lines.flatMap(e => [e.source, e.target])) };
  }, [graph, selected]);

  const nodes: Node[] = useMemo(() => {
    const concepts = new Map(all.map(c => [c.id, c]));
    const modules = new Map(course.modules.map(m => [m.id, m]));
    // 看不见的一块，撑到绕行线的外沿：适配视野时只认节点，不认线。
    const extent: Node = { id: '_extent', type: 'extent', position: { x: 0, y: 0 }, width: graph.width, height: graph.height, zIndex: -2, data: {}, style: { pointerEvents: 'none' } };
    return [extent, ...graph.nodes.map(({ id, kind, x, y, width, height }) => {
      const base = { id, position: { x, y }, width, height };
      if (kind === 'module') {
        const m = modules.get(id)!;
        const done = m.concepts.filter(c => fruitState(progress, course, c) === 'done').length;
        return { ...base, type: 'module', zIndex: -1, data: { label: m.name, done, total: m.concepts.length, look: id === selected ? 'on' : '' } satisfies ModuleData };
      }
      const c = concepts.get(id)!;
      const look: Look = !focus ? '' : focus.inside.has(id) ? (id === selected ? 'on' : '') : focus.near.has(id) ? 'near' : 'away';
      return {
        ...base,
        type: 'concept',
        data: {
          label: c.name,
          state: fruitState(progress, course, c),
          grade: gradeOf(progress.marks[course.id]?.[id]?.accuracy) ?? '',
          look,
          keywords: c.keywords,
          open: open.has(id),
          onToggle: () => setOpen(o => { const next = new Set(o); if (!next.delete(id)) next.add(id); return next; }),
        } satisfies ConceptData,
      };
    })];
  }, [graph, course, progress, focus, selected]);

  const edges: Edge[] = useMemo(() => graph.edges.map(e => {
    const hot = focus?.lines.has(e.id);
    return {
      ...e,
      type: 'line',
      className: !focus ? '' : hot ? 'hot' : 'away',
      zIndex: hot ? 1 : 0,
      data: { path: e.path },
      markerEnd: { type: MarkerType.ArrowClosed, color: hot ? 'var(--act)' : 'var(--xy-edge-stroke)', width: 13, height: 13 },
    };
  }), [graph, focus]);

  return (
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} nodesDraggable={false} nodesConnectable={false}
      elementsSelectable={false} minZoom={0.2} maxZoom={2} fitView fitViewOptions={FIT}
      onNodeClick={(_, n) => onSelect(n.id)} onPaneClick={() => onSelect(null)}>
      <Background gap={22} size={1.6} />
      <Controls showInteractive={false} position="bottom-left" />
      <Panel position="top-left" className="legend">
        <button className="tool" onClick={() => setOpen(new Set(allOpen ? [] : all.map(c => c.id)))}>{allOpen ? '收起关键词' : '展开关键词'}</button>
        <span>箭头：先学 → 再学</span>
      </Panel>
    </ReactFlow>
  );
}

export const Canvas = (props: Parameters<typeof Flow>[0]) => <ReactFlowProvider><Flow {...props} /></ReactFlowProvider>;
