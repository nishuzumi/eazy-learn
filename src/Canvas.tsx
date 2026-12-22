import '@xyflow/react/dist/style.css';
import { Background, Controls, Handle, MarkerType, Panel, Position, ReactFlow, ReactFlowProvider, useReactFlow, BaseEdge, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { useEffect, useMemo, useState } from 'react';
import { allConcepts, type Course } from '../shared/course.ts';
import { keywordId, layoutTree, type TreeNode } from './layout.ts';
import { fruitState, useProgress, type FruitState } from './progress.ts';

type Data = {
  label: string;
  note?: string;
  kind: TreeNode['kind'];
  state?: FruitState;
  on: boolean;
  needed: boolean;
  hidden: number;
  open: boolean;
  onToggle?: () => void;
};
const MARK: Record<FruitState, string> = { done: '已学会', skipped: '已跳过', open: '可以学', far: '先修未学' };

function Box({ data: d }: NodeProps<Node<Data>>) {
  return (
    <div className={`box ${d.kind} ${d.state ?? ''} ${d.on ? 'on' : ''} ${d.needed ? 'needed' : ''}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      {d.state && <i className="mark" role="img" aria-label={MARK[d.state]}>{d.state === 'done' && <svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7" /></svg>}</i>}
      <span><b>{d.label}</b>{d.note && <small>{d.note}</small>}</span>
      {d.onToggle && (
        <button className="fold nodrag" aria-expanded={d.open} aria-label={`${d.open ? '收起' : '展开'}${d.label}`}
          onClick={e => { e.stopPropagation(); d.onToggle!(); }}>{d.open ? '−' : d.hidden}</button>
      )}
      <Handle type="source" position={Position.Right} isConnectable={false} />
      <Handle type="target" id="side" position={Position.Right} isConnectable={false} />
    </div>
  );
}
/** 知识点都在同一列，先修线从右侧绕一个弯，不穿过节点。 */
function Prereq({ sourceX: x, sourceY: a, targetX, targetY: b, markerEnd }: EdgeProps) {
  const bend = x + Math.min(50 + Math.abs(b - a) * 0.12, 110);
  return <BaseEdge path={`M${x + 14},${a} C${bend},${a} ${bend},${b} ${targetX + 16},${b}`} markerEnd={markerEnd} />;
}
const nodeTypes = { box: Box };
const edgeTypes = { prereq: Prereq };
// 四边给浮动按钮留出位置。
const FIT = { padding: { top: '64px', bottom: '92px', left: '24px', right: '36px' }, maxZoom: 1.1 } as const;

function Flow({ course, selected, onSelect }: { course: Course; selected: string | null; onSelect: (id: string | null) => void }) {
  const progress = useProgress();
  const flow = useReactFlow();
  const trunk = useMemo(() => ['root', ...course.modules.map(m => m.id)], [course.modules]);
  const shape = allConcepts(course).map(c => c.id).join();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(trunk));
  const allOpen = allConcepts(course).every(c => open.has(c.id));

  // agent 改了树：新分支默认展开，并重新适配视野。
  useEffect(() => {
    setOpen(o => new Set([...o, ...trunk]));
    const t = setTimeout(() => void flow.fitView({ ...FIT, duration: 300 }), 60);
    return () => clearTimeout(t);
  }, [shape]);

  const tree = useMemo(() => layoutTree(course, open), [course, open]);

  const toggle = (id: string) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    // 让被点的节点停在原地，其余节点围着它展开。
    const y = (t: TreeNode[]) => t.find(n => n.id === id)!.y;
    const v = flow.getViewport();
    void flow.setViewport({ ...v, y: v.y - (y(layoutTree(course, next)) - y(tree)) * v.zoom });
    setOpen(next);
  };

  // 详情卡会盖住画布一角：把选中的节点挪到没被盖住的地方。
  useEffect(() => {
    const n = tree.find(n => n.id === selected);
    const card = document.querySelector('.detail')?.getBoundingClientRect();
    const area = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!n || !card || !area) return;
    const v = flow.getViewport();
    const [left, right] = [n.x * v.zoom + v.x, (n.x + n.width + 90) * v.zoom + v.x]; // 90：先修线绕弯的宽度
    const [top, bottom] = [n.y * v.zoom + v.y, (n.y + n.height) * v.zoom + v.y];
    const sheet = card.width >= area.width - 1; // 窄屏时详情从底部升起
    const maxX = sheet ? area.width : card.left - area.left - 12;
    const maxY = sheet ? card.top - area.top - 12 : area.height;
    const dx = right > maxX ? maxX - right : left < 12 ? 12 - left : 0;
    const dy = bottom > maxY ? maxY - bottom : top < 60 ? 60 - top : 0;
    if (dx || dy) void flow.setViewport({ ...v, x: v.x + dx, y: v.y + dy }, { duration: 250 });
  }, [selected]);

  const chosen = allConcepts(course).find(c => c.id === selected);
  const nodes: Node<Data>[] = useMemo(() => {
    const text = new Map<string, { label: string; note?: string; state?: FruitState }>([['root', { label: course.title }]]);
    for (const m of course.modules) {
      text.set(m.id, { label: m.name });
      for (const c of m.concepts) {
        text.set(c.id, { label: c.name, state: fruitState(progress, course, c) });
        c.keywords.forEach((k, i) => text.set(keywordId(c.id, i), { label: k.term, note: k.def }));
      }
    }
    return tree.map(n => ({
      id: n.id,
      type: 'box',
      position: { x: n.x, y: n.y },
      width: n.width,
      height: n.height,
      data: {
        ...text.get(n.id)!,
        kind: n.kind,
        on: n.id === selected,
        needed: chosen?.prereqs.includes(n.id) ?? false,
        hidden: n.children,
        open: open.has(n.id),
        onToggle: n.children && n.kind !== 'root' ? () => toggle(n.id) : undefined,
      },
    }));
  }, [tree, course, progress, selected]);

  const edges: Edge[] = useMemo(() => {
    const visible = new Set(tree.map(n => n.id));
    return [
      ...tree.filter(n => n.parent).map(n => ({ id: `e-${n.id}`, source: n.parent!, target: n.id, className: n.kind })),
      ...(chosen && visible.has(chosen.id) ? chosen.prereqs.filter(p => visible.has(p)).map(p => ({
        id: `p-${p}`, source: p, target: chosen.id, targetHandle: 'side', type: 'prereq', className: 'prereq', zIndex: 5,
        markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--act)', width: 14, height: 14 },
      })) : []),
    ];
  }, [tree, chosen]);

  return (
    <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} nodesDraggable={false} nodesConnectable={false}
      elementsSelectable={false} minZoom={0.2} maxZoom={2} fitView fitViewOptions={FIT}
      onNodeClick={(_, n) => {
        const kind = (n.data as Data).kind;
        onSelect(kind === 'root' ? null : kind === 'keyword' ? n.id.split('/')[0] : n.id);
      }}
      onPaneClick={() => onSelect(null)}>
      <Background gap={22} size={1.6} />
      <Controls showInteractive={false} position="bottom-left" />
      <Panel position="top-left">
        <button className="tool" onClick={() => setOpen(new Set(allOpen ? trunk : [...trunk, ...allConcepts(course).map(c => c.id)]))}>{allOpen ? '收起关键词' : '展开全部关键词'}</button>
      </Panel>
    </ReactFlow>
  );
}

export const Canvas = (props: Parameters<typeof Flow>[0]) => <ReactFlowProvider><Flow {...props} /></ReactFlowProvider>;
